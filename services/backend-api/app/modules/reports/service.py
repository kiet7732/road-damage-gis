from datetime import datetime, timezone
from dataclasses import dataclass
import hashlib
from io import BytesIO
import json
import logging
import math
from pathlib import Path
import re
from time import perf_counter
from typing import Any
from uuid import uuid4

from fastapi import BackgroundTasks, HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.config import Settings
from app.database import get_connection
from app.modules.auth.schemas import AuthUser
from app.modules.gis.geocoding_service import GeocodingAddress, ReverseGeocodingService
from app.modules.gis.road_routing import haversine_meters
from app.modules.reports.ai_client import AiServiceClient, AiServiceError
from app.modules.reports.exif_service import extract_gis_exif, inject_gis_exif
from app.modules.reports.repository import ReportRepository
from app.modules.reports.schemas import (
    AiDetectionResult,
    AiPreviewDetectionResult,
    ReporterReportResponse,
)
from app.provinces_data import (
    infer_province_from_coordinates,
    is_supported_canonical_province,
    normalize_province_name,
    sync_formatted_address_with_province,
)


async def geocode_report_background(
    report_id: str,
    latitude: float,
    longitude: float,
    settings: Settings,
) -> GeocodingAddress:
    started_at = perf_counter()
    try:
        with get_connection() as connection:
            repository = ReportRepository(connection)
            geocoding_service = ReverseGeocodingService(
                settings=settings,
                repository=repository,
            )
            address = await geocoding_service.reverse_geocode(latitude, longitude)
            norm_prov = normalize_province_name(address.province)
            effective_province = (
                norm_prov
                if is_supported_canonical_province(norm_prov)
                else infer_province_from_coordinates(latitude, longitude) or norm_prov or address.province
            )
            effective_formatted_address = (
                sync_formatted_address_with_province(
                    address.formatted_address,
                    effective_province,
                    previous_province=address.province,
                )
                or address.formatted_address
            )
            repository.update_report_administrative_address(
                report_id,
                road_name=address.road_name,
                ward=address.ward,
                district=address.district,
                province=effective_province,
                formatted_address=effective_formatted_address,
            )
            elapsed_ms = round((perf_counter() - started_at) * 1000, 2)
            logger.info(
                "Background geocoding completed in %.2fms for report %s: %s (source=%s)",
                elapsed_ms,
                report_id,
                effective_formatted_address,
                address.source,
            )
            return address
    except Exception as exc:
        logger.exception("Background geocoding failed for report %s: %s", report_id, exc)
        fallback_province = infer_province_from_coordinates(latitude, longitude)
        return GeocodingAddress(
            road_name=None,
            ward=None,
            district=None,
            province=fallback_province,
            formatted_address=fallback_province or f"{latitude:.5f}, {longitude:.5f}",
            source="fallback",
        )


async def validate_and_read_image_upload(
    image: UploadFile,
    settings: Settings,
    *,
    field_label: str = "Ảnh phản ánh",
) -> tuple[bytes, str]:
    """Validate uploaded image filename, suffix, MIME type, non-empty payload, and size limit."""
    if not image.filename or not image.filename.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Vui lòng gửi {field_label.lower()}.",
        )

    suffix = Path(image.filename).suffix.lower()
    if suffix and suffix not in ALLOWED_IMAGE_SUFFIXES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} chỉ hỗ trợ định dạng JPEG, PNG hoặc WEBP.",
        )

    normalized_ct = (image.content_type or "").lower().split(";")[0].strip()
    if not normalized_ct or normalized_ct not in ALLOWED_IMAGE_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} chỉ hỗ trợ JPEG, PNG hoặc WEBP.",
        )

    chunk_size = 1024 * 1024
    max_bytes = settings.max_upload_size_bytes
    chunks: list[bytes] = []
    total_size = 0
    while True:
        chunk = await image.read(chunk_size)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"{field_label} vượt quá dung lượng tối đa {settings.max_upload_size_mb}MB.",
            )
        chunks.append(chunk)

    image_bytes = b"".join(chunks)
    if not image_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} không được rỗng.",
        )

    try:
        with Image.open(BytesIO(image_bytes)) as img:
            img.verify()
        with Image.open(BytesIO(image_bytes)) as img_dim:
            if img_dim.width * img_dim.height > MAX_BACKEND_IMAGE_PIXELS:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"{field_label} có độ phân giải quá lớn để xử lý an toàn.",
                )
    except HTTPException:
        raise
    except Image.DecompressionBombError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"{field_label} có độ phân giải quá lớn để xử lý an toàn.",
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_label} không phải là tệp hình ảnh hợp lệ hoặc đã bị hỏng.",
        ) from exc

    default_suffix = (
        ".png"
        if normalized_ct == "image/png"
        else ".webp"
        if normalized_ct == "image/webp"
        else ".jpg"
    )
    return image_bytes, (suffix or default_suffix)


MAX_BACKEND_IMAGE_PIXELS = 25_000_000


REPORT_STATUS_PENDING_VERIFICATION = "pending_verification"
AI_STATUS_SUCCESS = "success"
AI_STATUS_NO_DAMAGE_DETECTED = "no_damage_detected"
AI_STATUS_MANUAL_REVIEW_REQUIRED = "manual_review_required"
ALLOWED_IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_IMAGE_CONTENT_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/pjpeg",
}
logger = logging.getLogger(__name__)
PREVIEW_TOKEN_TTL_SECONDS = 10 * 60
LOCATION_SOURCE_CAMERA_GPS = "camera_gps"
LOCATION_SOURCE_MAP_SELECTED = "map_selected"
LOCATION_SOURCE_CAMERA_EXIF = "camera_exif"
ALLOWED_LOCATION_SOURCES = {
    LOCATION_SOURCE_CAMERA_GPS,
    LOCATION_SOURCE_MAP_SELECTED,
    LOCATION_SOURCE_CAMERA_EXIF,
}


@dataclass(slots=True)
class CachedAiPreviewResult:
    image_hash: str
    result: AiDetectionResult
    expires_at_ts: float


class ReportService:
    _preview_cache: dict[str, CachedAiPreviewResult] = {}

    def __init__(
        self,
        *,
        settings: Settings,
        repository: ReportRepository,
        ai_client: AiServiceClient,
    ) -> None:
        self.settings = settings
        self.repository = repository
        self.ai_client = ai_client

    async def create_report(
        self,
        *,
        current_user: AuthUser,
        image: UploadFile,
        latitude: float,
        longitude: float,
        gps_accuracy: float | None,
        location_source: str | None,
        location_recorded_at: str | None,
        altitude: float | None = None,
        heading: float | None = None,
        image_source: str | None = "camera_live",
        note: str | None,
        preview_token: str | None,
        background_tasks: BackgroundTasks | None = None,
    ) -> ReporterReportResponse:
        started_at = perf_counter()
        image_bytes = await self._read_image_bytes(image)

        # -------------------------------------------------------------
        # XÁC THỰC VÀ NHẬN DẠNG VỊ TRÍ THEO EXIF METADATA
        # Ưu tiên lấy tọa độ và thời gian bắt GPS tại thời điểm chụp ảnh
        # -------------------------------------------------------------
        exif_loc = await run_in_threadpool(extract_gis_exif, image_bytes)
        exif_device_distance_meters: float | None = None
        if exif_loc is not None:
            effective_latitude = exif_loc.latitude
            effective_longitude = exif_loc.longitude
            has_usable_exif_accuracy = (
                exif_loc.accuracy is not None
                and math.isfinite(exif_loc.accuracy)
                and 0 < exif_loc.accuracy <= self.settings.max_gps_accuracy_meters
            )
            effective_gps_accuracy = (
                exif_loc.accuracy
                if has_usable_exif_accuracy
                else gps_accuracy
            )
            effective_location_source = LOCATION_SOURCE_CAMERA_EXIF
            effective_location_recorded_at = (
                exif_loc.recorded_at or self._normalize_location_recorded_at(location_recorded_at)
            )
            effective_altitude = exif_loc.altitude if exif_loc.altitude is not None else altitude
            effective_heading = exif_loc.heading if exif_loc.heading is not None else heading
            if math.isfinite(latitude) and math.isfinite(longitude):
                exif_device_distance_meters = round(
                    haversine_meters(effective_latitude, effective_longitude, latitude, longitude),
                    2,
                )
                if exif_device_distance_meters > 100.0:
                    logger.warning(
                        "Tọa độ EXIF ảnh (%.6f, %.6f) lệch %.1fm so với GPS thiết bị (%.6f, %.6f) cho user %s",
                        effective_latitude,
                        effective_longitude,
                        exif_device_distance_meters,
                        latitude,
                        longitude,
                        current_user.id,
                    )
            logger.info(
                "Xác định vị trí báo cáo từ EXIF Metadata lúc chụp: (%f, %f) ±%sm tại %s (heading=%s, alt=%s)",
                effective_latitude,
                effective_longitude,
                effective_gps_accuracy,
                effective_location_recorded_at,
                effective_heading,
                effective_altitude,
            )
        else:
            effective_latitude = latitude
            effective_longitude = longitude
            effective_gps_accuracy = gps_accuracy
            effective_location_source = self._normalize_location_source(location_source)
            effective_location_recorded_at = self._normalize_location_recorded_at(location_recorded_at)
            effective_altitude = altitude
            effective_heading = heading

        self._validate_coordinates(effective_latitude, effective_longitude)
        self._validate_accuracy(effective_gps_accuracy)

        if (current_user.role or "").strip().lower() in {"reporter", "citizen", "user"}:
            self._enforce_reporter_restricted_zone(
                current_user_id=current_user.id,
                coordinates=[
                    (effective_latitude, effective_longitude),
                    (latitude, longitude),
                ],
            )

        optimized_image_bytes = await run_in_threadpool(self._prepare_image_for_ai, image_bytes)
        optimized_image_hash = self._build_image_hash(optimized_image_bytes)
        report_id = str(uuid4())
        existing_exif_meta = (
            dict(exif_loc.raw_metadata)
            if exif_loc is not None and isinstance(exif_loc.raw_metadata, dict)
            else {}
        )
        if exif_device_distance_meters is not None:
            existing_exif_meta["exif_device_distance_meters"] = exif_device_distance_meters

        saved_image_path = await run_in_threadpool(
            self._save_image,
            report_id=report_id,
            image_bytes=image_bytes,
            original_filename=image.filename or "road-damage.jpg",
            latitude=effective_latitude,
            longitude=effective_longitude,
            gps_accuracy=effective_gps_accuracy,
            altitude=effective_altitude,
            heading=effective_heading,
            location_recorded_at=effective_location_recorded_at,
            note=note,
            existing_metadata=existing_exif_meta or None,
        )
        relative_image_path = self._to_upload_relative_path(saved_image_path)

        try:
            ai_status = AI_STATUS_SUCCESS
            admin_approved_for_survey = 0

            try:
                ai_result = self._consume_cached_preview(
                    preview_token=preview_token,
                    image_hash=optimized_image_hash,
                )
                if ai_result is None:
                    ai_result = await self.ai_client.detect_road_damage(
                        image_bytes=optimized_image_bytes,
                        filename=image.filename or f"{report_id}.jpg",
                        content_type=self._resolve_content_type(image.content_type),
                    )
                # Nếu AI không phát hiện được điểm hư hỏng (0 điểm), đánh dấu và tạm ẩn với kỹ sư
                if ai_result.detections_count == 0:
                    ai_status = AI_STATUS_NO_DAMAGE_DETECTED
                    admin_approved_for_survey = 0
            except AiServiceError as exc:
                ai_status = AI_STATUS_MANUAL_REVIEW_REQUIRED
                admin_approved_for_survey = 0
                logger.warning("AI fallback for report %s: %s", report_id, exc)
                ai_result = AiDetectionResult(
                    success=False,
                    image_width=None,
                    image_height=None,
                    detections_count=0,
                    detections=[],
                    processing_time_ms=None,
                    message="AI tạm thời chưa phân tích được ảnh. Báo cáo đã được chuyển sang kiểm tra thủ công.",
                )

            inferred_province = infer_province_from_coordinates(
                effective_latitude,
                effective_longitude,
            )
            now = datetime.now(timezone.utc).isoformat()
            created_report = self.repository.create_report(
                report_id=report_id,
                user_id=current_user.id,
                image_path=relative_image_path,
                latitude=effective_latitude,
                longitude=effective_longitude,
                gps_accuracy=effective_gps_accuracy,
                location_source=effective_location_source,
                location_recorded_at=effective_location_recorded_at,
                note=self._sanitize_note(note),
                ai_status=ai_status,
                status=REPORT_STATUS_PENDING_VERIFICATION,
                ai_result=ai_result,
                admin_approved_for_survey=admin_approved_for_survey,
                province=inferred_province,
                created_at=now,
                updated_at=now,
            )
        except Exception:
            saved_image_path.unlink(missing_ok=True)
            raise

        await run_in_threadpool(
            self._write_thumbnail,
            upload_dir=saved_image_path.parent,
            report_id=report_id,
            image_bytes=saved_image_path.read_bytes(),
        )
        created_report.thumbnail_url = self.settings.build_public_thumbnail_url(relative_image_path)

        if background_tasks is not None:
            background_tasks.add_task(
                geocode_report_background,
                report_id=report_id,
                latitude=effective_latitude,
                longitude=effective_longitude,
                settings=self.settings,
            )

        logger.info(
            "Created report %s for user %s in %.2fms (ai_status=%s, detections=%s)",
            report_id,
            current_user.id,
            round((perf_counter() - started_at) * 1000, 2),
            ai_status,
            ai_result.detections_count,
        )
        return created_report

    async def preview_ai_result(
        self,
        *,
        image: UploadFile,
    ) -> AiPreviewDetectionResult:
        image_bytes = await self._read_image_bytes(image)
        optimized_image_bytes = await run_in_threadpool(self._prepare_image_for_ai, image_bytes)
        preview_token = str(uuid4())

        try:
            ai_result = await self.ai_client.detect_road_damage(
                image_bytes=optimized_image_bytes,
                filename=image.filename or "preview-road-damage.jpg",
                content_type=self._resolve_content_type(image.content_type),
            )
            self._store_cached_preview(
                preview_token=preview_token,
                image_hash=self._build_image_hash(optimized_image_bytes),
                result=ai_result,
            )
            return AiPreviewDetectionResult(
                **ai_result.model_dump(),
                preview_token=preview_token,
            )
        except AiServiceError as exc:
            logger.warning("AI preview fallback: %s", exc)
            return AiPreviewDetectionResult(
                success=False,
                image_width=None,
                image_height=None,
                detections_count=0,
                detections=[],
                processing_time_ms=None,
                message="AI tạm thời chưa phân tích được ảnh preview. Bạn vẫn có thể gửi phản ánh để cán bộ kiểm tra thủ công.",
                preview_token=None,
            )

    async def _read_image_bytes(self, image: UploadFile) -> bytes:
        image_bytes, _ = await validate_and_read_image_upload(image, self.settings)
        return image_bytes

    def _resolve_content_type(self, content_type: str | None) -> str:
        normalized = (content_type or "").lower().strip()
        if normalized in ("image/jpg", "image/pjpeg"):
            return "image/jpeg"
        return normalized if normalized in ALLOWED_IMAGE_CONTENT_TYPES else "image/jpeg"

    def _build_image_hash(self, image_bytes: bytes) -> str:
        return hashlib.sha256(image_bytes).hexdigest()

    def _preview_cache_dir(self) -> Path:
        # Đặt ngoài thư mục gốc StaticFiles (/uploads) để không lộ token cache qua HTTP
        cache_dir = self.settings.resolved_upload_dir.parent.parent / ".ai_preview_cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        return cache_dir

    def _preview_cache_file(self, preview_token: str) -> Path | None:
        token = (preview_token or "").strip()
        if not token or not re.fullmatch(r"[A-Za-z0-9_-]+", token):
            return None
        return self._preview_cache_dir() / f"{token}.json"

    def _store_cached_preview(
        self,
        *,
        preview_token: str,
        image_hash: str,
        result: AiDetectionResult,
    ) -> None:
        self._cleanup_expired_preview_cache()
        expires_at_ts = datetime.now(timezone.utc).timestamp() + PREVIEW_TOKEN_TTL_SECONDS
        self._preview_cache[preview_token] = CachedAiPreviewResult(
            image_hash=image_hash,
            result=result,
            expires_at_ts=expires_at_ts,
        )
        cache_file = self._preview_cache_file(preview_token)
        if cache_file is not None:
            tmp_file = cache_file.with_suffix(".json.tmp")
            try:
                tmp_file.write_text(
                    json.dumps(
                        {
                            "image_hash": image_hash,
                            "expires_at_ts": expires_at_ts,
                            "result": result.model_dump(),
                        }
                    ),
                    encoding="utf-8",
                )
                tmp_file.replace(cache_file)
            except OSError:
                logger.warning("Could not persist AI preview cache token %s to disk.", preview_token)

    def _consume_cached_preview(
        self,
        *,
        preview_token: str | None,
        image_hash: str,
    ) -> AiDetectionResult | None:
        self._cleanup_expired_preview_cache()
        if not preview_token:
            return None

        cache_file = self._preview_cache_file(preview_token)
        cached = self._preview_cache.pop(preview_token, None)
        if cached is not None:
            if cache_file is not None and cache_file.exists():
                cache_file.unlink(missing_ok=True)
            if cached.image_hash != image_hash:
                return None
            return cached.result

        if cache_file is None or not cache_file.exists():
            return None

        try:
            payload = json.loads(cache_file.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError):
            cache_file.unlink(missing_ok=True)
            return None

        cache_file.unlink(missing_ok=True)
        now_ts = datetime.now(timezone.utc).timestamp()
        if (
            not isinstance(payload, dict)
            or float(payload.get("expires_at_ts") or 0) <= now_ts
            or payload.get("image_hash") != image_hash
        ):
            return None

        try:
            return AiDetectionResult.model_validate(payload.get("result"))
        except Exception:
            return None

    def _cleanup_expired_preview_cache(self) -> None:
        now_ts = datetime.now(timezone.utc).timestamp()
        expired_tokens = [
            token
            for token, cached in self._preview_cache.items()
            if cached.expires_at_ts <= now_ts
        ]
        for token in expired_tokens:
            self._preview_cache.pop(token, None)

        cache_dir = self.settings.resolved_upload_dir.parent.parent / ".ai_preview_cache"
        if not cache_dir.exists():
            return
        for entry in cache_dir.glob("*.json"):
            try:
                payload = json.loads(entry.read_text(encoding="utf-8"))
                if float(payload.get("expires_at_ts") or 0) <= now_ts:
                    entry.unlink(missing_ok=True)
            except (OSError, ValueError, json.JSONDecodeError):
                entry.unlink(missing_ok=True)

    def _prepare_image_for_ai(self, image_bytes: bytes) -> bytes:
        try:
            with Image.open(BytesIO(image_bytes)) as image:
                image = ImageOps.exif_transpose(image)
                image = image.convert("RGB")
                image.thumbnail(
                    (
                        self.settings.max_ai_image_dimension,
                        self.settings.max_ai_image_dimension,
                    )
                )
                output_buffer = BytesIO()
                image.save(output_buffer, format="JPEG", quality=88, optimize=True)
                return output_buffer.getvalue()
        except (UnidentifiedImageError, OSError, ValueError):
            logger.warning(
                "Không tối ưu hóa được ảnh trước khi gọi AI, sẽ dùng byte gốc."
            )
            return image_bytes

    def _save_image(
        self,
        *,
        report_id: str,
        image_bytes: bytes,
        original_filename: str,
        latitude: float,
        longitude: float,
        gps_accuracy: float | None = None,
        altitude: float | None = None,
        heading: float | None = None,
        location_recorded_at: str | None = None,
        note: str | None = None,
        existing_metadata: dict[str, Any] | None = None,
    ) -> Path:
        upload_dir = self.settings.resolved_upload_dir
        upload_dir.mkdir(parents=True, exist_ok=True)

        suffix = Path(original_filename).suffix.lower() or ".jpg"
        if suffix not in ALLOWED_IMAGE_SUFFIXES:
            suffix = ".jpg"

        merged_metadata = {
            **(existing_metadata if isinstance(existing_metadata, dict) else {}),
            "report_id": report_id,
            "note": note or "",
            "system": "RoadDamageGIS",
        }

        # Đảm bảo file ảnh lưu trên đĩa luôn mang nhóm thẻ EXIF GPS IFD chuẩn GIS
        gis_tagged_bytes = inject_gis_exif(
            image_bytes=image_bytes,
            latitude=latitude,
            longitude=longitude,
            gps_accuracy=gps_accuracy,
            altitude=altitude,
            heading=heading,
            recorded_at=location_recorded_at,
            custom_metadata=merged_metadata,
        )

        # Đồng bộ đuôi file với định dạng JPEG thực tế sau khi inject_gis_exif chuyển đổi từ PNG/WebP
        if gis_tagged_bytes[:3] == b"\xff\xd8\xff" and suffix not in {".jpg", ".jpeg"}:
            suffix = ".jpg"

        image_path = upload_dir / f"{report_id}{suffix}"
        image_path.write_bytes(gis_tagged_bytes)

        return image_path

    @staticmethod
    def _write_thumbnail(*, upload_dir: Path, report_id: str, image_bytes: bytes) -> None:
        try:
            thumbs_dir = upload_dir / "thumbs"
            thumbs_dir.mkdir(parents=True, exist_ok=True)
            with Image.open(BytesIO(image_bytes)) as img:
                thumb = ImageOps.exif_transpose(img).convert("RGB")
                thumb.thumbnail((360, 360))
                buf = BytesIO()
                thumb.save(buf, format="JPEG", quality=78, optimize=True)
                (thumbs_dir / f"{report_id}.jpg").write_bytes(buf.getvalue())
        except Exception as exc:
            logger.debug("Skipped thumbnail generation for report %s: %s", report_id, exc)

    def _to_upload_relative_path(self, image_path: Path) -> str:
        relative_path = image_path.relative_to(self.settings.resolved_upload_dir.parent)
        return relative_path.as_posix()

    def _validate_coordinates(self, latitude: float, longitude: float) -> None:
        if not math.isfinite(latitude) or latitude < -90 or latitude > 90:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Latitude phải là số hữu hạn trong khoảng -90 đến 90.",
            )

        if not math.isfinite(longitude) or longitude < -180 or longitude > 180:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Longitude phải là số hữu hạn trong khoảng -180 đến 180.",
            )

        if latitude == 0 and longitude == 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Vị trí hiện tại không hợp lệ. Vui lòng thử lấy lại vị trí.",
            )

    def _validate_accuracy(self, gps_accuracy: float | None) -> None:
        if gps_accuracy is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Thiếu thông tin về độ chính xác vị trí.",
            )

        if not math.isfinite(gps_accuracy) or gps_accuracy <= 0 or gps_accuracy > self.settings.max_gps_accuracy_meters:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Độ chính xác vị trí chưa phù hợp. "
                    f"Vui lòng thử lại ở nơi tín hiệu ổn định hơn (tối đa ±{self.settings.max_gps_accuracy_meters}m)."
                ),
            )

    def _sanitize_note(self, note: str | None) -> str | None:
        if note is None:
            return None

        normalized = re.sub(r"\s+", " ", note).strip()
        normalized = re.sub(r"[\u0000-\u001F\u007F]", " ", normalized)
        normalized = re.sub(r"(.)\1{9,}", r"\1\1\1", normalized)
        normalized = normalized.replace("<", "＜").replace(">", "＞")

        if not normalized:
            return None

        return normalized[: self.settings.max_note_length]

    def _normalize_location_source(self, location_source: str | None) -> str:
        normalized = (location_source or LOCATION_SOURCE_CAMERA_GPS).strip().lower()
        if normalized not in ALLOWED_LOCATION_SOURCES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Nguồn vị trí không hợp lệ.",
            )
        return normalized

    def _normalize_location_recorded_at(self, location_recorded_at: str | None) -> str:
        normalized = (location_recorded_at or "").strip()
        if not normalized:
            return datetime.now(timezone.utc).isoformat()

        try:
            parsed = datetime.fromisoformat(normalized.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Thời gian ghi nhận vị trí không hợp lệ.",
            ) from exc

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(timezone.utc).isoformat()

    def _enforce_reporter_restricted_zone(
        self,
        *,
        current_user_id: str,
        coordinates: list[tuple[float, float]],
    ) -> None:
        from app.config import get_settings
        from app.modules.gis.repository import (
            GisRepository,
            build_restricted_report_block_message,
            get_restriction_type_label,
        )
        from app.modules.notifications.repository import NotificationRepository

        settings = getattr(self, "settings", None) or getattr(self.repository, "settings", None) or get_settings()
        gis_repo = GisRepository(self.repository.connection, settings)

        seen: set[tuple[float, float]] = set()
        best_match = None
        best_coords: tuple[float, float] | None = None

        for lat, lng in coordinates:
            rounded = (round(float(lat), 7), round(float(lng), 7))
            if rounded in seen:
                continue
            seen.add(rounded)
            matches = gis_repo.find_active_restrictions_near_point(float(lat), float(lng))
            if matches:
                candidate = matches[0]
                if best_match is None or candidate[1] < best_match[1]:
                    best_match = candidate
                    best_coords = (float(lat), float(lng))

        if best_match is None:
            return

        restriction, dist_m = best_match
        type_label = get_restriction_type_label(restriction.restriction_type)
        message = build_restricted_report_block_message(restriction)

        notif_repo = NotificationRepository(self.repository.connection, settings)
        notification = notif_repo.create_notification(
            user_id=current_user_id,
            notification_type="restricted_area_report_blocked",
            title="Không thể gửi báo cáo tại vùng hạn chế",
            message=message,
            metadata={
                "restriction_id": restriction.id,
                "road_name": restriction.road_name,
                "restriction_type": restriction.restriction_type,
                "restriction_type_label": type_label,
                "severity": restriction.severity,
                "reason": restriction.reason,
                "distance_meters": dist_m,
                "latitude": best_coords[0] if best_coords else None,
                "longitude": best_coords[1] if best_coords else None,
                "source": "submit",
            },
            commit=True,
        )

        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error_code": "RESTRICTED_AREA_REPORT_BLOCKED",
                "message": message,
                "restriction_id": restriction.id,
                "road_name": restriction.road_name,
                "restriction_type": restriction.restriction_type,
                "restriction_type_label": type_label,
                "severity": restriction.severity,
                "reason": restriction.reason,
                "distance_meters": dist_m,
                "notification_id": notification.id,
            },
        )
