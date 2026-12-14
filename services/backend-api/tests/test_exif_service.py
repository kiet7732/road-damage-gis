import io
import tempfile
import unittest
from pathlib import Path
from PIL import Image

from app.config import Settings
from app.modules.gis.road_routing import haversine_meters
from app.modules.reports.exif_service import decimal_to_dms, extract_gis_exif, inject_gis_exif
from app.modules.reports.service import ReportService


class ExifServiceTests(unittest.TestCase):
    def test_01_inject_and_extract_exif_sub_centimeter_precision(self):
        """Kiểm tra ghi/đọc thẻ GPS EXIF DMS độ phân giải 4 chữ số thập phân giây (< 0.01m)."""
        img = Image.new("RGB", (100, 100), color=(73, 109, 137))
        buffer = io.BytesIO()
        img.save(buffer, format="JPEG")
        raw_jpeg = buffer.getvalue()

        test_lat = 10.980471
        test_lng = 106.674223
        test_acc = 4.5

        tagged_jpeg = inject_gis_exif(
            raw_jpeg,
            latitude=test_lat,
            longitude=test_lng,
            gps_accuracy=test_acc,
            recorded_at="2026-12-05T14:00:00",
            custom_metadata={
                "report_id": "rep-vn-1",
                "note": "Ổ gà sâu đường Nguyễn Thị Minh Khai",
            },
        )
        self.assertGreater(len(tagged_jpeg), 0)

        extracted = extract_gis_exif(tagged_jpeg)
        self.assertIsNotNone(extracted)
        drift_meters = haversine_meters(test_lat, test_lng, extracted.latitude, extracted.longitude)
        self.assertLess(drift_meters, 0.01)
        self.assertEqual(extracted.accuracy, test_acc)
        self.assertEqual(extracted.recorded_at, "2026-12-05T14:00:00+00:00")
        self.assertEqual(extracted.raw_metadata["note"], "Ổ gà sâu đường Nguyễn Thị Minh Khai")

    def test_02_extract_from_image_without_exif(self):
        """Ảnh không có thẻ EXIF trả về None một cách an toàn."""
        img = Image.new("RGB", (50, 50), color="white")
        buf = io.BytesIO()
        img.save(buf, format="JPEG")
        self.assertIsNone(extract_gis_exif(buf.getvalue()))

    def test_03_decimal_to_dms_carries_sixty_seconds_and_guards_non_finite(self):
        self.assertEqual(decimal_to_dms(10.9999999), (10.0, 59.0, 59.9996))
        self.assertEqual(decimal_to_dms(10.99999999), (11.0, 0.0, 0.0))

        img = Image.new("RGB", (40, 40), color="black")
        buf = io.BytesIO()
        img.save(buf, format="JPEG")
        raw_jpeg = buf.getvalue()
        self.assertEqual(inject_gis_exif(raw_jpeg, latitude=float("nan"), longitude=106.7), raw_jpeg)
        self.assertEqual(inject_gis_exif(raw_jpeg, latitude=0.0, longitude=0.0), raw_jpeg)

    def test_04_save_image_syncs_png_extension_and_merges_metadata(self):
        import os
        from unittest.mock import patch
        from app.config import get_settings

        with tempfile.TemporaryDirectory() as tmpdir:
            upload_dir = Path(tmpdir) / "reports"
            with patch.dict(os.environ, {"BACKEND_UPLOAD_DIR": str(upload_dir)}):
                get_settings.cache_clear()
                try:
                    settings = get_settings()
                    service = ReportService(settings=settings, repository=None, ai_client=None)  # type: ignore[arg-type]
                    buf = io.BytesIO()
                    Image.new("RGBA", (40, 40), (10, 20, 30, 255)).save(buf, format="PNG")
                    saved_path = service._save_image(
                        report_id="rep-png-1",
                        image_bytes=buf.getvalue(),
                        original_filename="capture.png",
                        latitude=10.841123,
                        longitude=106.809887,
                        gps_accuracy=5.0,
                        note="Đường ngập nhẹ",
                        existing_metadata={"source": "camera_gps", "accuracy_meters": 5},
                    )
                    self.assertEqual(saved_path.parent, upload_dir.resolve())
                    self.assertEqual(saved_path.suffix, ".jpg")
                    extracted = extract_gis_exif(saved_path.read_bytes())
                    self.assertIsNotNone(extracted)
                    self.assertLess(haversine_meters(10.841123, 106.809887, extracted.latitude, extracted.longitude), 0.01)
                    self.assertEqual(extracted.raw_metadata["source"], "camera_gps")
                    self.assertEqual(extracted.raw_metadata["note"], "Đường ngập nhẹ")
                finally:
                    get_settings.cache_clear()

    def test_05_create_report_falls_back_when_exif_accuracy_exceeds_limit_and_records_drift(self):
        import asyncio
        import os
        import sqlite3
        from datetime import datetime, timezone
        from unittest.mock import patch
        from fastapi import UploadFile
        from starlette.datastructures import Headers
        from app.config import get_settings
        from app.database import init_database
        from app.modules.auth.schemas import AuthUser
        from app.modules.reports.repository import ReportRepository
        from app.modules.reports.schemas import AiDetectionResult

        class StubAiClient:
            async def detect_road_damage(self, **_kwargs):
                return AiDetectionResult(
                    success=True,
                    image_width=100,
                    image_height=100,
                    detections_count=0,
                    detections=[],
                    processing_time_ms=1.0,
                    message="ok",
                )

        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "exif_test.db"
            upload_dir = Path(tmpdir) / "reports"
            upload_dir.mkdir(parents=True, exist_ok=True)
            with patch.dict(
                os.environ,
                {
                    "GIS_BACKEND": "sqlite",
                    "BACKEND_GIS_BACKEND": "sqlite",
                    "BACKEND_DATABASE_PATH": str(db_path),
                    "BACKEND_UPLOAD_DIR": str(upload_dir),
                },
            ):
                get_settings.cache_clear()
                try:
                    settings = get_settings()
                    init_database()
                    buf = io.BytesIO()
                    Image.new("RGB", (60, 60), (80, 90, 100)).save(buf, format="JPEG")
                    tagged = inject_gis_exif(
                        buf.getvalue(),
                        latitude=10.775,
                        longitude=106.700,
                        gps_accuracy=150.0,  # > 80m max_gps_accuracy_meters
                    )
                    upload = UploadFile(
                        file=io.BytesIO(tagged),
                        filename="photo.jpg",
                        headers=Headers({"content-type": "image/jpeg"}),
                    )
                    now_iso = datetime.now(timezone.utc).isoformat()
                    user = AuthUser(
                        id="user-exif-test",
                        fullName="Tester",
                        email="tester@roadgis.local",
                        role="reporter",
                    )
                    conn = sqlite3.connect(db_path)
                    conn.row_factory = sqlite3.Row
                    try:
                        conn.execute(
                            """
                            INSERT INTO users (id, full_name, email, password_hash, role, created_at, updated_at, is_active)
                            VALUES (?, ?, ?, 'hash', 'reporter', ?, ?, 1)
                            """,
                            (user.id, user.fullName, user.email, now_iso, now_iso),
                        )
                        conn.commit()
                        svc = ReportService(
                            settings=settings,
                            repository=ReportRepository(conn),
                            ai_client=StubAiClient(),  # type: ignore[arg-type]
                        )
                        created = asyncio.run(
                            svc.create_report(
                                current_user=user,
                                image=upload,
                                latitude=10.777,
                                longitude=106.700,
                                gps_accuracy=6.0,
                                location_source="camera_gps",
                                location_recorded_at=now_iso,
                                note=None,
                                preview_token=None,
                            )
                        )
                    finally:
                        conn.close()
                    self.assertEqual(created.location_source, "camera_exif")
                    self.assertEqual(created.gps_accuracy, 6.0)
                    saved_file = upload_dir / f"{created.id}.jpg"
                    saved_meta = extract_gis_exif(saved_file.read_bytes())
                    self.assertIsNotNone(saved_meta)
                    self.assertGreater(saved_meta.raw_metadata.get("exif_device_distance_meters", 0), 100.0)
                finally:
                    get_settings.cache_clear()

    def test_06_prepare_image_for_ai_applies_exif_orientation_and_rejects_corrupt_upload(self):
        import asyncio
        from fastapi import HTTPException, UploadFile
        from PIL import ExifTags
        from starlette.datastructures import Headers
        from app.modules.reports.service import validate_and_read_image_upload

        # 1. Ảnh 120x60 kèm Orientation=6 phải được xoay thành 60x120 cho AI để khớp trình duyệt
        img = Image.new("RGB", (120, 60), (200, 40, 40))
        ex = img.getexif()
        ex[ExifTags.Base.Orientation] = 6
        buf = io.BytesIO()
        img.save(buf, format="JPEG", exif=ex)

        svc = ReportService(settings=Settings(), repository=None, ai_client=None)  # type: ignore[arg-type]
        ai_bytes = svc._prepare_image_for_ai(buf.getvalue())
        with Image.open(io.BytesIO(ai_bytes)) as out_im:
            self.assertEqual(out_im.size, (60, 120))

        # 2. Tệp giả mạo đuôi .jpg nhưng nội dung không phải ảnh bị từ chối 400
        forged = UploadFile(
            file=io.BytesIO(b"not-a-real-jpeg"),
            filename="forged.jpg",
            headers=Headers({"content-type": "image/jpeg"}),
        )
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(validate_and_read_image_upload(forged, Settings()))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_07_validate_handles_pixel_bomb_chunk_limit_extensionless_png_and_cmyk_mode(self):
        import asyncio
        from unittest.mock import patch
        from fastapi import HTTPException, UploadFile
        from starlette.datastructures import Headers
        from app.modules.reports.service import validate_and_read_image_upload

        # 1. Extensionless image/png -> .png
        png_buf = io.BytesIO()
        Image.new("RGBA", (32, 32), (10, 20, 30, 128)).save(png_buf, format="PNG")
        extless_png = UploadFile(
            file=io.BytesIO(png_buf.getvalue()),
            filename="blob",
            headers=Headers({"content-type": "image/png"}),
        )
        raw, suffix = asyncio.run(validate_and_read_image_upload(extless_png, Settings()))
        self.assertEqual(suffix, ".png")
        self.assertEqual(raw, png_buf.getvalue())

        # 2. Pixel bomb (> MAX_BACKEND_IMAGE_PIXELS) -> 413
        with patch("app.modules.reports.service.MAX_BACKEND_IMAGE_PIXELS", 500):
            bomb_upload = UploadFile(
                file=io.BytesIO(png_buf.getvalue()),
                filename="bomb.png",
                headers=Headers({"content-type": "image/png"}),
            )
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(validate_and_read_image_upload(bomb_upload, Settings()))
            self.assertEqual(ctx.exception.status_code, 413)

        # 3. CMYK JPEG -> inject_gis_exif vẫn nhúng được EXIF mà không crash mode
        cmyk_buf = io.BytesIO()
        Image.new("CMYK", (40, 40), (10, 20, 30, 0)).save(cmyk_buf, format="JPEG")
        cmyk_tagged = inject_gis_exif(cmyk_buf.getvalue(), latitude=10.77, longitude=106.70)
        extracted = extract_gis_exif(cmyk_tagged)
        self.assertIsNotNone(extracted)
        self.assertAlmostEqual(extracted.latitude, 10.77, places=4)


if __name__ == "__main__":
    unittest.main()
