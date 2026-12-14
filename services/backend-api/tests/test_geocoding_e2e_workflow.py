from __future__ import annotations

import asyncio
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.config import get_settings
from app.database import get_connection, init_database
from app.modules.gis.geocoding_service import GeocodingAddress
from app.modules.reports.service import geocode_report_background


class GeocodingWorkflowE2ETests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.temp_dir.name) / "test_geocoding_e2e.db"
        self.upload_dir = Path(self.temp_dir.name) / "uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        os.environ["BACKEND_DATABASE_PATH"] = str(self.db_path)
        os.environ["BACKEND_UPLOAD_DIR"] = str(self.upload_dir)
        get_settings.cache_clear()
        init_database()

    def tearDown(self) -> None:
        get_settings.cache_clear()
        self.temp_dir.cleanup()

    def test_background_geocoding_normalizes_and_persists_address(self) -> None:
        with get_connection() as conn:
            conn.execute(
                """
                INSERT INTO reports (
                    id, user_id, image_path, latitude, longitude, gps_accuracy,
                    ai_status, status, detections_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
                """,
                (
                    "rep-geo-e2e-1",
                    None,
                    "reports/test.jpg",
                    10.7769,
                    106.7009,
                    8.0,
                    "success",
                    "pending",
                    '{"detections": [], "detections_count": 0}',
                ),
            )
            conn.commit()

        mocked_address = GeocodingAddress(
            road_name="Đường Lê Duẩn",
            ward="Phường Bến Nghé",
            district="Quận 1",
            province="Thành phố Hồ Chí Minh",
            formatted_address="Đường Lê Duẩn, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh",
            source="nominatim_fallback",
        )

        with patch(
            "app.modules.gis.geocoding_service.ReverseGeocodingService.reverse_geocode",
            new=AsyncMock(return_value=mocked_address),
        ):
            asyncio.run(
                geocode_report_background(
                    report_id="rep-geo-e2e-1",
                    latitude=10.7769,
                    longitude=106.7009,
                    settings=get_settings(),
                )
            )

        with get_connection() as conn:
            row = conn.execute(
                "SELECT road_name, ward, district, province, formatted_address FROM reports WHERE id = ?",
                ("rep-geo-e2e-1",),
            ).fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row["road_name"], "Đường Lê Duẩn")
            self.assertEqual(row["ward"], "Phường Bến Nghé")
            self.assertEqual(row["district"], "Quận 1")
            self.assertEqual(row["province"], "TP. Hồ Chí Minh")


if __name__ == "__main__":
    unittest.main()
