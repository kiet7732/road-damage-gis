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

    def _run_predict_locked(
        self,
        source: Image.Image,
        *,
        imgsz: int | None = None,
        conf: float | None = None,
    ) -> list[Any]:
        assert self._model is not None
        effective_imgsz = int(imgsz if imgsz is not None else self.settings.image_size)
        effective_conf = float(conf if conf is not None else self.settings.confidence_threshold)
        with self._predict_lock:
            return self._model.predict(
                source=source,
                imgsz=effective_imgsz,
                conf=effective_conf,
                iou=self.settings.iou_threshold,
                agnostic_nms=self.settings.agnostic_nms,
                max_det=max(self.settings.max_detections * 4, 20),
                device=self.settings.yolo_device,
                verbose=False,
            )

    @staticmethod
    def _mirror_detection_horizontal(det: DamageDetection, image_width: int) -> DamageDetection:
        w = float(image_width)
        new_x1 = round(max(0.0, min(w, w - det.bbox.x2)), 2)
        new_x2 = round(max(0.0, min(w, w - det.bbox.x1)), 2)
        if new_x2 < new_x1:
            new_x1, new_x2 = new_x2, new_x1
        return det.model_copy(
            update={
                "bbox": BoundingBox(
                    x1=new_x1,
                    y1=det.bbox.y1,
                    x2=new_x2,
                    y2=det.bbox.y2,
                )
            }
        )

    def _run_multiview_inference(self, image: Image.Image) -> list[tuple[str, DamageDetection]]:
        """Run multi-scale (and conditional flipped-angle) inference for robust multi-angle detection."""
        primary_size = int(self.settings.image_size)
        secondary_size = int(self.settings.secondary_image_size)
        probe_conf = min(
            float(self.settings.confidence_threshold),
            float(self.settings.consensus_confidence_threshold),
        )

        tagged: list[tuple[str, DamageDetection]] = []

        # Pass 1: Primary scale (960px — sharp for distant/small/oblique cracks & potholes)
        primary_results = self._run_predict_locked(image, imgsz=primary_size, conf=probe_conf)
        primary_dets = self._parse_results(primary_results)
        tagged.extend(("scale_primary", det) for det in primary_dets)

        # Pass 2: Secondary native scale (640px — optimal receptive field for close-up/large potholes)
        if secondary_size > 0 and secondary_size != primary_size:
            secondary_results = self._run_predict_locked(image, imgsz=secondary_size, conf=probe_conf)
            secondary_dets = self._parse_results(secondary_results)
            tagged.extend(("scale_secondary", det) for det in secondary_dets)

        # Pass 3 (conditional): Horizontal-flip angle pass when views are empty or weak
        max_conf_so_far = max((det.confidence for _, det in tagged), default=0.0)
        if (
            self.settings.enable_flip_fallback
            and max_conf_so_far < float(self.settings.flip_fallback_trigger_conf)
        ):
            flip_size = secondary_size if secondary_size > 0 else primary_size
            mirrored = ImageOps.mirror(image)
            try:
                flip_results = self._run_predict_locked(mirrored, imgsz=flip_size, conf=probe_conf)
                flip_dets = self._parse_results(flip_results)
                for det in flip_dets:
                    tagged.append(("flip_secondary", self._mirror_detection_horizontal(det, image.width)))
            finally:
                try:
                    mirrored.close()
                except Exception:
                    pass

        return tagged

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
            self._run_predict_locked(dummy, imgsz=self.settings.image_size)
            if (
                self.settings.secondary_image_size > 0
                and self.settings.secondary_image_size != self.settings.image_size
            ):
                self._run_predict_locked(dummy, imgsz=self.settings.secondary_image_size)
            logger.info(
                "AI model warmed up (imgsz=%s, secondary_imgsz=%s, conf=%s, consensus_conf=%s, flip_fallback=%s, iou=%s, agnostic_nms=%s, max_det=%s, device=%s).",
                self.settings.image_size,
                self.settings.secondary_image_size,
                self.settings.confidence_threshold,
                self.settings.consensus_confidence_threshold,
                self.settings.enable_flip_fallback,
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
                tagged_detections = await asyncio.wait_for(
                    run_in_threadpool(self._run_multiview_inference, image),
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

            detections = self._postprocess_multiview_detections(
                tagged_detections,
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
        return self._postprocess_multiview_detections(
            [("single", det) for det in detections],
            image_width=image_width,
            image_height=image_height,
        )

    def _postprocess_multiview_detections(
        self,
        tagged_detections: list[tuple[str, DamageDetection]],
        *,
        image_width: int,
        image_height: int,
    ) -> list[DamageDetection]:
        if not tagged_detections:
            return []

        image_area = float(max(image_width, 0) * max(image_height, 0))
        min_conf = float(self.settings.confidence_threshold)
        consensus_conf = min(min_conf, float(self.settings.consensus_confidence_threshold))
        consensus_iou = float(self.settings.consensus_iou_threshold)
        min_area_ratio = max(0.0, float(self.settings.min_box_area_ratio))
        iou_thresh = float(self.settings.iou_threshold)
        containment_thresh = float(self.settings.containment_threshold)
        max_det = max(1, int(self.settings.max_detections))

        sanitized: list[tuple[str, DamageDetection]] = []
        for view_name, det in tagged_detections:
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
            if det.confidence < consensus_conf:
                continue
            if image_area > 0.0 and min_area_ratio > 0.0 and (area / image_area) < min_area_ratio:
                continue
            sanitized.append((view_name, det.model_copy(update={"bbox": clamped_bbox})))

        if not sanitized:
            return []

        # Keep strong detections (>= min_conf) directly, and rescue borderline detections
        # (consensus_conf <= conf < min_conf) ONLY when confirmed by at least 2 distinct views/scales.
        filtered: list[DamageDetection] = []
        for idx, (view_a, det_a) in enumerate(sanitized):
            if det_a.confidence >= min_conf:
                filtered.append(det_a)
                continue

            area_a = self._box_area(det_a.bbox)
            confirmed = False
            for jdx, (view_b, det_b) in enumerate(sanitized):
                if idx == jdx or view_a == view_b:
                    continue
                if det_a.damage_type != det_b.damage_type:
                    continue
                inter = self._intersection_area(det_a.bbox, det_b.bbox)
                if inter <= 0.0:
                    continue
                area_b = self._box_area(det_b.bbox)
                union = area_a + area_b - inter
                iou = (inter / union) if union > 0.0 else 0.0
                min_area = min(area_a, area_b)
                containment = (inter / min_area) if min_area > 0.0 else 0.0
                if iou >= consensus_iou or containment >= 0.60:
                    confirmed = True
                    break
            if confirmed:
                filtered.append(det_a)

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
                # Symmetrically preserve clear large alligator crack (D20) surrounding a smaller pothole (D40)
                is_large_alligator_around_pothole = (
                    cand.damage_type == "D20"
                    and existing.damage_type == "D40"
                    and cand.confidence >= 0.30
                    and cand_area >= existing_area * 3.0
                    and iou < iou_thresh
                )
                if is_clear_pothole_in_large_crack or is_large_alligator_around_pothole:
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
