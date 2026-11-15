from __future__ import annotations

import io
import json
import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from PIL import Image

from app.config import get_settings
from app.database import init_database
from app.main import app
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.schemas import AuthUser
from app.modules.reports.exif_service import inject_gis_exif
from app.modules.reports.schemas import AiDetectionResult


def _make_jpeg_bytes(*, exif_lat: float | None = None, exif_lng: float | None = None) -> bytes:
    img = Image.new("RGB", (64, 64), color=(120, 130, 140))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    raw = buf.getvalue()
    if exif_lat is not None and exif_lng is not None:
        return inject_gis_exif(raw, latitude=exif_lat, longitude=exif_lng, gps_accuracy=5.0)
    return raw


class ReporterRestrictedZoneTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.temp_dir.name) / "test_reporter_restricted.db"
        self.upload_dir = Path(self.temp_dir.name) / "uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)

        os.environ["BACKEND_GIS_BACKEND"] = "sqlite"
        os.environ["BACKEND_DATABASE_PATH"] = str(self.db_path)
        os.environ["BACKEND_UPLOAD_DIR"] = str(self.upload_dir)
        get_settings.cache_clear()
        init_database()

        self.connection = sqlite3.connect(self.db_path)
        self.connection.row_factory = sqlite3.Row

        self.reporter_user = AuthUser(
            id="usr-reporter-1",
            fullName="Người dân Phản ánh",
            email="reporter@roadgis.local",
            role="reporter",
            phone="0901000001",
        )
        self.engineer_user = AuthUser(
            id="usr-engineer-1",
            fullName="Kỹ sư Hiện trường",
            email="engineer@roadgis.local",
            role="field_engineer",
            phone="0901000002",
        )
        self.admin_user = AuthUser(
            id="usr-admin-1",
            fullName="Quản trị Hệ thống",
            email="admin@roadgis.local",
            role="admin",
            phone="0901000003",
        )

        for usr in (self.reporter_user, self.engineer_user, self.admin_user):
            self.connection.execute(
                """
                INSERT INTO users (id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'hash', ?, 1, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')
                """,
                (usr.id, usr.fullName, usr.email, usr.phone, usr.role),
            )
        self.connection.commit()

        self._ai_patcher = patch(
            "app.modules.reports.ai_client.AiServiceClient.detect_road_damage",
            new=AsyncMock(
                return_value=AiDetectionResult(
                    success=True,
                    status="no_damage_detected",
                    message="Mocked OK",
                    model_version="test-mock",
                    detections_count=0,
                    detections=[],
                )
            ),
        )
        self._geo_patcher = patch(
            "app.modules.reports.service.geocode_report_background",
            return_value=None,
        )
        self._ai_patcher.start()
        self._geo_patcher.start()

    def tearDown(self) -> None:
        self._geo_patcher.stop()
        self._ai_patcher.stop()
        app.dependency_overrides.clear()
        self.connection.close()
        self.temp_dir.cleanup()

    def _client_as(self, user: AuthUser) -> TestClient:
        app.dependency_overrides[get_current_user] = lambda: user
        return TestClient(app)

    def _seed_restriction(
        self,
        *,
        restriction_id: str = "res-test-1",
        road_name: str = "Đại lộ Bình Dương",
        coords: list[list[float]] | None = None,
        is_active: int = 1,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> None:
        now = datetime.now(timezone.utc)
        s_date = start_date or (now - timedelta(days=1)).isoformat()
        e_date = end_date if end_date is not None else (now + timedelta(days=7)).isoformat()
        polyline = coords or [
            [106.6600, 10.7700],
            [106.6650, 10.7700],
            [106.6650, 10.7750],
        ]
        self.connection.execute(
            """
            INSERT INTO road_restrictions (
                id, road_name, province, district, ward,
                start_latitude, start_longitude, end_latitude, end_longitude,
                route_coordinates_json, route_distance_meters,
                restriction_type, severity, reason,
                start_date, end_date, is_active, created_by_user_id,
                created_at, updated_at
            ) VALUES (?, ?, 'TP. Hồ Chí Minh', 'Thủ Dầu Một', NULL, ?, ?, ?, ?, ?, 950.0,
                'full_closure', 'danger', 'Thi công mở rộng nút giao',
                ?, ?, ?, 'usr-admin-1', ?, ?)
            """,
            (
                restriction_id,
                road_name,
                polyline[0][1],
                polyline[0][0],
                polyline[-1][1],
                polyline[-1][0],
                json.dumps(polyline),
                s_date,
                e_date,
                is_active,
                now.isoformat(),
                now.isoformat(),
            ),
        )
        self.connection.commit()

    def test_01_corridor_check_endpoint_and_deduplicated_notification(self) -> None:
        self._seed_restriction()
        client = self._client_as(self.reporter_user)

        # Midpoint along first segment (10.7700, 106.6625) - far from endpoints
        res1 = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": 10.7700, "longitude": 106.6625, "notify_if_restricted": "true"},
        )
        self.assertEqual(res1.status_code, 200)
        body1 = res1.json()
        self.assertTrue(body1["is_restricted"])
        self.assertEqual(body1["matched_restriction"]["road_name"], "Đại lộ Bình Dương")
        self.assertLessEqual(body1["matched_restriction"]["distance_meters"], 5.0)
        self.assertIsNotNone(body1["notification_id"])

        # Immediate repeat check stays deduplicated
        res2 = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": 10.7700, "longitude": 106.6630, "notify_if_restricted": "true"},
        )
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()["notification_id"], body1["notification_id"])

        notifs = client.get("/api/notifications").json()
        self.assertEqual(notifs["total_count"], 1)
        self.assertEqual(notifs["unread_count"], 1)

        # ~220m away from corridor -> not restricted
        res3 = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": 10.7720, "longitude": 106.6625, "notify_if_restricted": "true"},
        )
        self.assertEqual(res3.status_code, 200)
        self.assertFalse(res3.json()["is_restricted"])

    def test_02_reporter_submit_inside_corridor_blocked_403_and_notified(self) -> None:
        self._seed_restriction()
        client = self._client_as(self.reporter_user)

        jpg = _make_jpeg_bytes()
        resp = client.post(
            "/api/reports",
            data={
                "latitude": "10.7700",
                "longitude": "106.6625",
                "gps_accuracy": "8.0",
                "note": "Ổ gà trong vùng cấm",
            },
            files={"image": ("damage.jpg", jpg, "image/jpeg")},
        )
        self.assertEqual(resp.status_code, 403)
        payload = resp.json()
        self.assertEqual(payload["error_code"], "RESTRICTED_AREA_REPORT_BLOCKED")
        self.assertIn("Không thể gửi báo cáo", payload["message"])
        self.assertIn("Đại lộ Bình Dương", payload["message"])
        self.assertEqual(payload["details"]["restriction_id"], "res-test-1")

        # Verify no report row or uploaded file was created
        report_count = self.connection.execute("SELECT COUNT(*) FROM reports").fetchone()[0]
        self.assertEqual(report_count, 0)

        # Verify persistent notification & mark read flow
        notif_list = client.get("/api/notifications")
        self.assertEqual(notif_list.status_code, 200)
        notif_data = notif_list.json()
        self.assertEqual(notif_data["unread_count"], 1)
        item = notif_data["items"][0]
        self.assertEqual(item["notification_type"], "restricted_area_report_blocked")
        self.assertIn("Đại lộ Bình Dương", item["message"])

        mark_resp = client.patch(f"/api/notifications/{item['id']}/read")
        self.assertEqual(mark_resp.status_code, 200)
        self.assertTrue(mark_resp.json()["is_read"])

        notif_after = client.get("/api/notifications").json()
        self.assertEqual(notif_after["unread_count"], 0)

    def test_03_reporter_photo_exif_inside_corridor_blocks_even_with_outside_form_gps(self) -> None:
        self._seed_restriction()
        client = self._client_as(self.reporter_user)

        # Photo captured inside corridor (10.7700, 106.6625), form submitted from outside
        jpg_with_exif = _make_jpeg_bytes(exif_lat=10.7700, exif_lng=106.6625)
        resp = client.post(
            "/api/reports",
            data={
                "latitude": "10.8000",
                "longitude": "106.7000",
                "gps_accuracy": "6.0",
            },
            files={"image": ("exif_restricted.jpg", jpg_with_exif, "image/jpeg")},
        )
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.json()["error_code"], "RESTRICTED_AREA_REPORT_BLOCKED")
        report_count = self.connection.execute("SELECT COUNT(*) FROM reports").fetchone()[0]
        self.assertEqual(report_count, 0)

        notifs = client.get("/api/notifications").json()
        self.assertEqual(notifs["total_count"], 1)

    def test_04_non_reporter_roles_not_blocked(self) -> None:
        self._seed_restriction()
        jpg = _make_jpeg_bytes()

        for user in (self.engineer_user, self.admin_user):
            client = self._client_as(user)
            resp = client.post(
                "/api/reports",
                data={
                    "latitude": "10.7700",
                    "longitude": "10.6625",
                    "gps_accuracy": "5.0",
                },
                files={"image": ("work.jpg", jpg, "image/jpeg")},
            )
            self.assertEqual(resp.status_code, 201)
            notifs = client.get("/api/notifications").json()
            self.assertEqual(notifs["total_count"], 0)

    def test_05_inactive_or_expired_restriction_does_not_block_reporter(self) -> None:
        past_end = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
        self._seed_restriction(restriction_id="res-paused", is_active=0)
        self._seed_restriction(restriction_id="res-expired", is_active=1, end_date=past_end)

        client = self._client_as(self.reporter_user)
        check_resp = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": 10.7700, "longitude": 106.6625, "notify_if_restricted": "true"},
        )
        self.assertEqual(check_resp.status_code, 200)
        self.assertFalse(check_resp.json()["is_restricted"])

        jpg = _make_jpeg_bytes()
        post_resp = client.post(
            "/api/reports",
            data={
                "latitude": "10.7700",
                "longitude": "106.6625",
                "gps_accuracy": "7.0",
            },
            files={"image": ("ok.jpg", jpg, "image/jpeg")},
        )
        self.assertEqual(post_resp.status_code, 201)

    def test_06_reporter_outside_50m_radius_succeeds(self) -> None:
        self._seed_restriction()
        client = self._client_as(self.reporter_user)
        # ~90m north of segment (1 deg lat ~ 111.32km -> 0.0008 deg ~ 89m)
        jpg = _make_jpeg_bytes(exif_lat=10.77085, exif_lng=106.6625)
        resp = client.post(
            "/api/reports",
            data={
                "latitude": "10.77085",
                "longitude": "106.6625",
                "gps_accuracy": "7.0",
            },
            files={"image": ("outside.jpg", jpg, "image/jpeg")},
        )
        self.assertEqual(resp.status_code, 201)


if __name__ == "__main__":
    unittest.main()
