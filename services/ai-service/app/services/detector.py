import asyncio
from io import BytesIO
import logging
import math
from pathlib import Path
import threading
from time import perf_counter
from typing import Any

from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool
from ultralytics import YOLO

from app.config import Settings
from app.schemas.detection import BoundingBox, DamageDetection, DetectRoadDamageResponse


DAMAGE_CLASS_LABELS: dict[str, str] = {
    "D00": "Nứt dọc",
    "D10": "Nứt ngang",
    "D20": "Nứt da cá sấu",
    "D40": "Ổ gà",
}

DAMAGE_CLASS_ALIASES: dict[str, str] = {
    "longitudinal": "D00",
    "longitudinal_crack": "D00",
    "vertical_crack": "D00",
    "transverse": "D10",
    "transverse_crack": "D10",
    "horizontal_crack": "D10",
    "alligator": "D20",
    "alligator_crack": "D20",
    "pothole": "D40",
}
ALLOWED_IMAGE_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
logger = logging.getLogger(__name__)


class RoadDamageDetector:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._model: YOLO | None = None
        self._model_path: Path = settings.resolved_model_path
        self._model_lock = threading.Lock()
        self._predict_lock = threading.Lock()

    def _run_predict_locked(self, source: Image.Image) -> list[Any]:
        assert self._model is not None
        with self._predict_lock:
            return self._model.predict(
                source=source,
                imgsz=self.settings.image_size,
                conf=self.settings.confidence_threshold,
                iou=self.settings.iou_threshold,
                agnostic_nms=self.settings.agnostic_nms,
                max_det=max(self.settings.max_detections * 4, 20),
                device=self.settings.yolo_device,
                verbose=False,
            )

    @property
    def model_loaded(self) -> bool:
        return self._model is not None

    @property
    def model_path(self) -> str:
        return str(self._model_path)

    def load_model(self) -> None:
        if self._model is not None:
            return
        with self._model_lock:
            if self._model is not None:
                return
            if not self._model_path.exists():
                raise FileNotFoundError(f"Không tìm thấy model tại: {self._model_path}")
            if not self._model_path.is_file():
                raise FileNotFoundError(f"Đường dẫn model không phải file: {self._model_path}")
            self._model = YOLO(str(self._model_path))

    def warmup(self) -> None:
        self.load_model()
        assert self._model is not None
        dummy = Image.new("RGB", (64, 64), (0, 0, 0))
        try:
            self._run_predict_locked(dummy)
            logger.info(
                "AI model warmed up (imgsz=%s, conf=%s, iou=%s, agnostic_nms=%s, max_det=%s, device=%s).",
                self.settings.image_size,
                self.settings.confidence_threshold,
                self.settings.iou_threshold,
                self.settings.agnostic_nms,
                self.settings.max_detections,
                self.settings.device,
            )
        finally:
            dummy.close()

    async def detect(self, file: UploadFile) -> DetectRoadDamageResponse:
        started_at = perf_counter()
        image: Image.Image | None = None

        try:
            image = await self._read_image(file)
            if not self.model_loaded:
                await run_in_threadpool(self.load_model)
            assert self._model is not None

            try:
                results = await asyncio.wait_for(
                    run_in_threadpool(self._run_predict_locked, image),
                    timeout=self.settings.inference_timeout_seconds,
                )
            except (asyncio.TimeoutError, TimeoutError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                    detail=(
                        "AI Service xử lý ảnh quá thời gian cho phép "
                        f"({self.settings.inference_timeout_seconds}s)."
                    ),
                ) from exc

            raw_detections = self._parse_results(results)
            detections = self._postprocess_detections(
                raw_detections,
                image_width=image.width,
                image_height=image.height,
            )
            message = (
                "Không phát hiện hư hỏng mặt đường."
                if not detections
                else f"Phát hiện {len(detections)} hư hỏng mặt đường."
            )

            processing_time_ms = round((perf_counter() - started_at) * 1000, 2)
            logger.info(
                "AI detect completed for %s in %.2fms with %s detections",
                file.filename or "unknown",
                processing_time_ms,
                len(detections),
            )
            return DetectRoadDamageResponse(
                success=True,
                image_width=image.width,
                image_height=image.height,
                detections_count=len(detections),
                detections=detections,
                processing_time_ms=processing_time_ms,
                message=message,
            )
        except HTTPException:
            raise
        except FileNotFoundError as exc:
            logger.error("AI model file unavailable: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Mô hình AI hiện chưa sẵn sàng.",
            ) from exc
        except Exception as exc:
            logger.exception("Unexpected error during AI road damage detection")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="AI Service gặp lỗi trong quá trình nhận dạng ảnh.",
            ) from exc
        finally:
            if image is not None:
                try:
                    image.close()
                except Exception:
                    pass

    async def _read_image(self, file: UploadFile) -> Image.Image:
        normalized_ct = (file.content_type or "").lower().split(";")[0].strip()
        if not normalized_ct or normalized_ct not in ALLOWED_IMAGE_CONTENT_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="AI Service chỉ hỗ trợ ảnh JPEG, PNG hoặc WEBP.",
            )

        chunk_size = 1024 * 1024
        max_bytes = self.settings.max_upload_size_bytes
        chunks: list[bytes] = []
        total_size = 0
        while True:
            chunk = await file.read(chunk_size)
            if not chunk:
                break
            total_size += len(chunk)
            if total_size > max_bytes:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"Ảnh vượt quá dung lượng tối đa {self.settings.max_upload_size_mb}MB.",
                )
            chunks.append(chunk)

        image_bytes = b"".join(chunks)
        if not image_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ảnh đầu vào rỗng.",
            )

        def _decode_and_resize(raw_bytes: bytes) -> Image.Image:
            image = Image.open(BytesIO(raw_bytes))
            try:
                if image.width * image.height > self.settings.max_image_pixels:
                    image.close()
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=(
                            "Ảnh có độ phân giải quá lớn để xử lý an toàn. "
                            f"Giới hạn hiện tại là {self.settings.max_image_pixels} pixel."
                        ),
                    )
                image.load()
                transposed = ImageOps.exif_transpose(image)
                if transposed is not image:
                    image.close()
                    image = transposed

                rgb = image.convert("RGB")
                if rgb is not image:
                    image.close()
                    image = rgb

                max_dimension = self.settings.max_image_dimension
                if max(image.width, image.height) > max_dimension:
                    image.thumbnail((max_dimension, max_dimension))

                return image
            except Exception:
                try:
                    image.close()
                except Exception:
                    pass
                raise

        try:
            return await run_in_threadpool(_decode_and_resize, image_bytes)
        except HTTPException:
            raise
        except Image.DecompressionBombError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=(
                    "Ảnh có độ phân giải quá lớn để xử lý an toàn. "
                    f"Giới hạn hiện tại là {self.settings.max_image_pixels} pixel."
                ),
            ) from exc
        except UnidentifiedImageError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không đọc được ảnh đầu vào.",
            ) from exc
        except OSError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ảnh đầu vào bị lỗi hoặc không thể giải mã.",
            ) from exc

    def _parse_results(self, results: list[Any]) -> list[DamageDetection]:
        if not results:
            return []

        result = results[0]
        boxes = result.boxes

        if boxes is None or len(boxes) == 0:
            return []

        detections: list[DamageDetection] = []
        names = result.names or {}

        for box in boxes:
            class_id = int(box.cls[0].item())
            raw_class_name = str(names.get(class_id, f"class_{class_id}"))
            class_code = self._normalize_class_code(raw_class_name)
            x1, y1, x2, y2 = [float(value) for value in box.xyxy[0].tolist()]
            confidence = float(box.conf[0].item())

            detections.append(
                DamageDetection(
                    class_id=class_id,
                    damage_type=class_code,
                    class_name=DAMAGE_CLASS_LABELS.get(class_code, raw_class_name),
                    confidence=round(confidence, 4),
                    bbox=BoundingBox(
                        x1=round(x1, 2),
                        y1=round(y1, 2),
                        x2=round(x2, 2),
                        y2=round(y2, 2),
                    ),
                )
            )

        return detections

    @staticmethod
    def _box_area(bbox: BoundingBox) -> float:
        return max(0.0, bbox.x2 - bbox.x1) * max(0.0, bbox.y2 - bbox.y1)

    @staticmethod
    def _intersection_area(a: BoundingBox, b: BoundingBox) -> float:
        ix1 = max(a.x1, b.x1)
        iy1 = max(a.y1, b.y1)
        ix2 = min(a.x2, b.x2)
        iy2 = min(a.y2, b.y2)
        if ix2 <= ix1 or iy2 <= iy1:
            return 0.0
        return (ix2 - ix1) * (iy2 - iy1)

    def _postprocess_detections(
        self,
        detections: list[DamageDetection],
        *,
        image_width: int,
        image_height: int,
    ) -> list[DamageDetection]:
        if not detections:
            return []

        image_area = float(max(image_width, 0) * max(image_height, 0))
        min_conf = float(self.settings.confidence_threshold)
        min_area_ratio = max(0.0, float(self.settings.min_box_area_ratio))
        iou_thresh = float(self.settings.iou_threshold)
        containment_thresh = float(self.settings.containment_threshold)
        max_det = max(1, int(self.settings.max_detections))

        filtered: list[DamageDetection] = []
        for det in detections:
            coords = (det.bbox.x1, det.bbox.y1, det.bbox.x2, det.bbox.y2, det.confidence)
            if not all(math.isfinite(v) for v in coords):
                continue

            x1, y1, x2, y2 = det.bbox.x1, det.bbox.y1, det.bbox.x2, det.bbox.y2
            if image_width > 0 and image_height > 0:
                x1 = min(max(x1, 0.0), float(image_width))
                x2 = min(max(x2, 0.0), float(image_width))
                y1 = min(max(y1, 0.0), float(image_height))
                y2 = min(max(y2, 0.0), float(image_height))

            clamped_bbox = BoundingBox(
                x1=round(x1, 2),
                y1=round(y1, 2),
                x2=round(x2, 2),
                y2=round(y2, 2),
            )
            area = self._box_area(clamped_bbox)
            if area <= 0.0:
                continue
            if det.confidence < min_conf:
                continue
            if image_area > 0.0 and min_area_ratio > 0.0 and (area / image_area) < min_area_ratio:
                continue
            filtered.append(det.model_copy(update={"bbox": clamped_bbox}))

        if not filtered:
            return []

        # Highest confidence first; tie-break by larger box area
        filtered.sort(key=lambda d: (d.confidence, self._box_area(d.bbox)), reverse=True)

        kept: list[DamageDetection] = []
        for cand in filtered:
            cand_area = self._box_area(cand.bbox)
            suppressed = False
            for existing in kept:
                if not self.settings.agnostic_nms and existing.damage_type != cand.damage_type:
                    continue
                inter = self._intersection_area(existing.bbox, cand.bbox)
                if inter <= 0.0:
                    continue
                existing_area = self._box_area(existing.bbox)
                union = existing_area + cand_area - inter
                iou = (inter / union) if union > 0.0 else 0.0
                min_area = min(existing_area, cand_area)
                containment = (inter / min_area) if min_area > 0.0 else 0.0

                # Preserve clear pothole (D40) located inside a much larger crack zone (D00/D10/D20)
                is_clear_pothole_in_large_crack = (
                    cand.damage_type == "D40"
                    and existing.damage_type != "D40"
                    and cand.confidence >= 0.30
                    and existing_area >= cand_area * 2.0
                    and iou < iou_thresh
                )
                if is_clear_pothole_in_large_crack:
                    continue

                if iou >= iou_thresh or containment >= containment_thresh:
                    suppressed = True
                    break
            if not suppressed:
                kept.append(cand)
                if len(kept) >= max_det:
                    break

        return kept

    def _normalize_class_code(self, class_name: str) -> str:
        normalized_name = class_name.strip().upper()

        if normalized_name in DAMAGE_CLASS_LABELS:
            return normalized_name

        alias_key = class_name.strip().lower().replace(" ", "_").replace("-", "_")
        return DAMAGE_CLASS_ALIASES.get(alias_key, normalized_name)
