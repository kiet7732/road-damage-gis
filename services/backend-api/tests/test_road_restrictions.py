from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import get_settings
from app.database import init_database
from app.main import app
from app.modules.auth.dependencies import get_admin_user, get_current_user
from app.modules.auth.schemas import AuthUser


class RoadRestrictionsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.temp_dir.name) / "test_road_restrictions.db"
        self.upload_dir = Path(self.temp_dir.name) / "uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)

        os.environ["BACKEND_DATABASE_PATH"] = str(self.db_path)
        os.environ["BACKEND_UPLOAD_DIR"] = str(self.upload_dir)
        get_settings.cache_clear()
        init_database()

        self.connection = sqlite3.connect(self.db_path)
        self.connection.row_factory = sqlite3.Row

        self.general_admin = AuthUser(
            id="usr-admin",
            fullName="Quản trị hệ thống",
            email="admin@roadgis.local",
            role="admin",
            phone="0900000001",
        )
        self.province_hcm = AuthUser(
            id="usr-prov-hcm",
            fullName="Quản lý TP.HCM",
            email="province.tphcm@roadgis.local",
            role="province_officer",
            managedProvince="TP. Hồ Chí Minh",
            phone="0900000002",
        )
        self.province_dn = AuthUser(
            id="usr-prov-dn",
            fullName="Quản lý Đồng Nai",
            email="province.dongnai@roadgis.local",
            role="province_officer",
            managedProvince="Đồng Nai",
            phone="0900000003",
        )

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        self.connection.close()
        self.temp_dir.cleanup()

    def _client_as(self, user: AuthUser) -> TestClient:
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_admin_user] = lambda: user
        return TestClient(app)

    def _seed_legacy_row(
        self,
        item_id: str,
        road_name: str,
        province: str,
        district: str | None = None,
    ) -> None:
        self.connection.execute(
            """
            INSERT INTO road_restrictions (
                id, road_name, province, district, ward,
                start_latitude, start_longitude, end_latitude, end_longitude,
                restriction_type, severity, reason,
                start_date, end_date, is_active, created_by_user_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                road_name,
                province,
                district,
                None,
                10.9804,
                106.6745,
                10.9901,
                106.6812,
                "under_maintenance",
                "warning",
                "Thi công mở rộng mặt đường",
                "2026-11-10T00:00:00",
                None,
                1,
                "usr-admin",
                "2026-11-10T00:00:00",
                "2026-11-10T00:00:00",
            ),
        )
        self.connection.commit()

    def test_get_road_restrictions_filters_and_normalizes_merged_provinces(self) -> None:
        self._seed_legacy_row("restr-bd-1", "Đại lộ Bình Dương", "Bình Dương", "Thành phố Thủ Dầu Một")
        self._seed_legacy_row("restr-hcm-1", "Xa lộ Hà Nội", "TP. Hồ Chí Minh", "Thành phố Thủ Đức")
        self._seed_legacy_row("restr-dn-1", "Quốc lộ 1A", "Đồng Nai", "Biên Hòa")

        client = self._client_as(self.province_hcm)
        res = client.get("/api/gis/road-restrictions")
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["total"], 2)
        returned_ids = {item["id"] for item in body["items"]}
        self.assertEqual(returned_ids, {"restr-bd-1", "restr-hcm-1"})
        for item in body["items"]:
            self.assertEqual(item["province"], "TP. Hồ Chí Minh")
            self.assertEqual(len(item["coordinates"]), 2)
            self.assertGreater(item["route_distance_meters"], 0)

    def test_create_and_update_restriction_persists_snapped_polyline(self) -> None:
        client = self._client_as(self.province_hcm)
        multi_coords = [
            [106.6951, 10.7769],
            [106.6974, 10.7788],
            [106.7009, 10.7815],
        ]
        res = client.post(
            "/api/gis/road-restrictions",
            json={
                "road_name": "Đường Lê Lợi",
                "province": "Bình Dương",  # normalized cleanly into TP. Hồ Chí Minh
                "district": "Quận 1",
                "ward": "Phường Bến Nghé",
                "start_latitude": 10.7769,
                "start_longitude": 106.6951,
                "end_latitude": 10.7815,
                "end_longitude": 106.7009,
                "coordinates": multi_coords,
                "route_distance_meters": 845.5,
                "restriction_type": "lane_closure",
                "severity": "high",
                "reason": "Sửa chữa lớp bê tông nhựa",
                "is_active": True,
            },
        )
        self.assertEqual(res.status_code, 201, res.text)
        created = res.json()
        self.assertEqual(created["province"], "TP. Hồ Chí Minh")
        self.assertEqual(len(created["coordinates"]), 3)
        self.assertAlmostEqual(created["route_distance_meters"], 845.5, places=1)

        updated_coords = [
            [106.6951, 10.7769],
            [106.6968, 10.7781],
            [106.6992, 10.7801],
            [106.7022, 10.7824],
        ]
        update_res = client.put(
            f"/api/gis/road-restrictions/{created['id']}",
            json={
                "road_name": "Đường Lê Lợi (Đoạn mở rộng)",
                "start_latitude": 10.7769,
                "start_longitude": 106.6951,
                "end_latitude": 10.7824,
                "end_longitude": 106.7022,
                "coordinates": updated_coords,
                "route_distance_meters": 1020.0,
            },
        )
        self.assertEqual(update_res.status_code, 200, update_res.text)
        updated = update_res.json()
        self.assertEqual(updated["road_name"], "Đường Lê Lợi (Đoạn mở rộng)")
        self.assertEqual(len(updated["coordinates"]), 4)
        self.assertAlmostEqual(updated["route_distance_meters"], 1020.0, places=1)

    def test_snap_and_preview_route_endpoints_with_mocked_osrm(self) -> None:
        def fake_fetch_json(url: str, timeout: float = 5.0):
            if "/nearest/v1/driving/" in url:
                if "106.670000,10.980000" in url:
                    return {
                        "code": "Ok",
                        "waypoints": [
                            {"location": [106.6711, 10.9804], "name": "Đại lộ Bình Dương", "distance": 128.4}
                        ],
                    }
                return {
                    "code": "Ok",
                    "waypoints": [
                        {"location": [106.6752, 10.9888], "name": "Đại lộ Bình Dương", "distance": 45.2}
                    ],
                }
            if "/route/v1/driving/" in url:
                return {
                    "code": "Ok",
                    "routes": [
                        {
                            "distance": 1180.6,
                            "geometry": {
                                "type": "LineString",
                                "coordinates": [
                                    [106.6711, 10.9804],
                                    [106.6733, 10.9845],
                                    [106.6752, 10.9888],
                                ],
                            },
                            "legs": [
                                {
                                    "steps": [
                                        {"name": "Đại lộ Bình Dương"},
                                    ]
                                }
                            ],
                        }
                    ],
                    "waypoints": [{"name": "Đại lộ Bình Dương"}],
                }
            if "/reverse?" in url:
                return {
                    "address": {
                        "road": "Đại lộ Bình Dương",
                        "suburb": "Phường Phú Hòa",
                        "city": "Thủ Dầu Một",
                        "state": "Tỉnh Bình Dương",
                    }
                }
            return None

        client = self._client_as(self.general_admin)
        with patch("app.modules.gis.road_routing._fetch_json", side_effect=fake_fetch_json):
            snap_res = client.post(
                "/api/gis/road-restrictions/snap",
                json={"latitude": 10.98, "longitude": 106.67},
            )
            self.assertEqual(snap_res.status_code, 200, snap_res.text)
            snap_body = snap_res.json()
            self.assertTrue(snap_body["snapped"])
            self.assertAlmostEqual(snap_body["snapped_latitude"], 10.9804, places=4)
            self.assertEqual(snap_body["road_name"], "Đại lộ Bình Dương")
            self.assertEqual(snap_body["province"], "TP. Hồ Chí Minh")

            route_res = client.post(
                "/api/gis/road-restrictions/preview-route",
                json={
                    "start_latitude": 10.98,
                    "start_longitude": 106.67,
                    "end_latitude": 10.989,
                    "end_longitude": 106.675,
                },
            )
            self.assertEqual(route_res.status_code, 200, route_res.text)
            route_body = route_res.json()
            self.assertTrue(route_body["snapped"])
            self.assertEqual(route_body["snap_source"], "osrm_driving")
            self.assertEqual(len(route_body["coordinates"]), 3)
            self.assertAlmostEqual(route_body["distance_meters"], 1180.6, places=1)
            self.assertEqual(route_body["road_name"], "Đại lộ Bình Dương")
            self.assertEqual(route_body["province"], "TP. Hồ Chí Minh")

    def test_province_officer_isolation_for_mutations(self) -> None:
        self._seed_legacy_row("restr-dn-2", "Đường Võ Thị Sáu", "Đồng Nai", "Biên Hòa")
        client = self._client_as(self.province_hcm)

        create_res = client.post(
            "/api/gis/road-restrictions",
            json={
                "road_name": "QL 51",
                "province": "Đồng Nai",
                "start_latitude": 10.95,
                "start_longitude": 106.85,
                "end_latitude": 10.96,
                "end_longitude": 106.86,
                "coordinates": [[106.85, 10.95], [106.86, 10.96]],
                "reason": "Kiểm tra phân quyền",
            },
        )
        self.assertEqual(create_res.status_code, 403)

        put_res = client.put(
            "/api/gis/road-restrictions/restr-dn-2",
            json={"reason": "Sửa trái phép"},
        )
        self.assertEqual(put_res.status_code, 403)

        del_res = client.delete("/api/gis/road-restrictions/restr-dn-2")
        self.assertEqual(del_res.status_code, 403)

    def test_district_officer_and_provincial_admin_road_restriction_rbac(self) -> None:
        self._seed_legacy_row("restr-dn-3", "Đường Nguyễn Ái Quốc", "Đồng Nai", "Biên Hòa")

        district_user = AuthUser(
            id="usr-dist-01",
            fullName="Cán bộ địa bàn",
            email="district@roadgis.local",
            role="district_officer",
            phone="0900000004",
        )
        dist_client = self._client_as(district_user)
        self.assertEqual(
            dist_client.post(
                "/api/gis/road-restrictions",
                json={
                    "road_name": "QL 51",
                    "province": "Đồng Nai",
                    "start_latitude": 10.95,
                    "start_longitude": 106.85,
                    "end_latitude": 10.96,
                    "end_longitude": 106.86,
                    "coordinates": [[106.85, 10.95], [106.86, 10.96]],
                    "reason": "District officer test",
                },
            ).status_code,
            403,
        )
        self.assertEqual(
            dist_client.put("/api/gis/road-restrictions/restr-dn-3", json={"reason": "Sửa"}).status_code,
            403,
        )
        self.assertEqual(
            dist_client.patch("/api/gis/road-restrictions/restr-dn-3/status", json={"is_active": False}).status_code,
            403,
        )
        self.assertEqual(dist_client.delete("/api/gis/road-restrictions/restr-dn-3").status_code, 403)

        provincial_admin_dn = AuthUser(
            id="usr-prov-admin-dn",
            fullName="Quản lý tỉnh Đồng Nai",
            email="prov.admin.dn@roadgis.local",
            role="provincial_admin",
            managedProvince="Đồng Nai",
            phone="0900000005",
        )
        prov_client = self._client_as(provincial_admin_dn)
        self.assertEqual(
            prov_client.post(
                "/api/gis/road-restrictions",
                json={
                    "road_name": "QL 1A",
                    "province": "TP. Hồ Chí Minh",
                    "start_latitude": 10.77,
                    "start_longitude": 106.70,
                    "end_latitude": 10.78,
                    "end_longitude": 106.71,
                    "coordinates": [[106.70, 10.77], [106.71, 10.78]],
                    "reason": "Cross province block",
                },
            ).status_code,
            403,
        )
        self.assertEqual(
            prov_client.patch("/api/gis/road-restrictions/restr-dn-3/status", json={"is_active": False}).status_code,
            200,
        )

    def test_road_restriction_validation_rejects_invalid_dates_coords_and_blank_fields(self) -> None:
        from pydantic import ValidationError
        from app.modules.gis.schemas import RoadRestrictionCreate, RoadRestrictionUpdate

        client = self._client_as(self.general_admin)
        base_payload = {
            "road_name": "Đường Nguyễn Văn Linh",
            "province": "TP. Hồ Chí Minh",
            "start_latitude": 10.732,
            "start_longitude": 106.712,
            "end_latitude": 10.735,
            "end_longitude": 106.722,
            "coordinates": [[106.712, 10.732], [106.722, 10.735]],
            "reason": "Sửa chữa mặt đường",
            "start_date": "2026-12-01T00:00:00Z",
            "end_date": "2026-12-10T23:59:59Z",
        }

        # 1. start_date > end_date on create
        bad_date_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "start_date": "2026-12-15T00:00:00Z", "end_date": "2026-12-10T00:00:00Z"},
        )
        self.assertEqual(bad_date_res.status_code, 422, bad_date_res.text)

        # 2. Malformed ISO date
        malformed_date_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "end_date": "not-a-valid-date"},
        )
        self.assertEqual(malformed_date_res.status_code, 422, malformed_date_res.text)

        # 3. Coordinates out of bounds or non-finite
        bad_lat_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "start_latitude": 95.0},
        )
        self.assertEqual(bad_lat_res.status_code, 422, bad_lat_res.text)

        bad_lng_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "coordinates": [[185.0, 10.732], [106.722, 10.735]]},
        )
        self.assertEqual(bad_lng_res.status_code, 422, bad_lng_res.text)

        with self.assertRaises(ValidationError):
            RoadRestrictionCreate(**{**base_payload, "start_latitude": float("nan")})
        with self.assertRaises(ValidationError):
            RoadRestrictionUpdate(end_longitude=float("inf"))

        # 4. Whitespace-only road_name / reason
        blank_road_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "road_name": "   "},
        )
        self.assertEqual(blank_road_res.status_code, 422, blank_road_res.text)

        blank_reason_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "reason": " \t\n "},
        )
        self.assertEqual(blank_reason_res.status_code, 422, blank_reason_res.text)

        # 5. Valid creation trims whitespace
        ok_res = client.post(
            "/api/gis/road-restrictions",
            json={**base_payload, "road_name": "  Đường Nguyễn Văn Linh  ", "reason": "  Thi công  "},
        )
        self.assertEqual(ok_res.status_code, 201, ok_res.text)
        created = ok_res.json()
        self.assertEqual(created["road_name"], "Đường Nguyễn Văn Linh")
        self.assertEqual(created["reason"], "Thi công")

        # 6. Partial PUT update setting end_date earlier than existing start_date -> 422
        partial_bad_date = client.put(
            f"/api/gis/road-restrictions/{created['id']}",
            json={"end_date": "2026-11-15T00:00:00Z"},
        )
        self.assertEqual(partial_bad_date.status_code, 422, partial_bad_date.text)

        # 7. Partial PUT update with whitespace-only road_name -> 422
        partial_blank_road = client.put(
            f"/api/gis/road-restrictions/{created['id']}",
            json={"road_name": "   "},
        )
        self.assertEqual(partial_blank_road.status_code, 422, partial_blank_road.text)

    def test_scheduled_expiration_auto_deactivates_and_tracks_lifecycle(self) -> None:
        from datetime import datetime, timedelta, timezone
        from app.main import sync_expired_road_restrictions_once

        now = datetime.now(timezone.utc)
        past_start = (now - timedelta(days=5)).isoformat()
        past_end = (now - timedelta(hours=2)).isoformat()
        future_start = (now + timedelta(hours=2)).isoformat()
        future_end = (now + timedelta(days=3)).isoformat()

        # Seed expired restriction still marked is_active=1 in DB
        self.connection.execute(
            """
            INSERT INTO road_restrictions (
                id, road_name, province, district, ward,
                start_latitude, start_longitude, end_latitude, end_longitude,
                route_coordinates_json, route_distance_meters,
                restriction_type, severity, reason,
                start_date, end_date, is_active, created_by_user_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "restr-expired-1",
                "Đường Quá Hạn",
                "TP. Hồ Chí Minh",
                "Quận 1",
                None,
                10.7769,
                106.6951,
                10.7815,
                106.7009,
                "[[106.6951, 10.7769], [106.7009, 10.7815]]",
                750.0,
                "under_maintenance",
                "warning",
                "Hết hạn thi công",
                past_start,
                past_end,
                1,
                "usr-admin",
                past_start,
                past_start,
            ),
        )
        self.connection.commit()

        # Verify background sync helper flips expired DB flag immediately
        deactivated_count = sync_expired_road_restrictions_once()
        self.assertEqual(deactivated_count, 1)
        row = self.connection.execute(
            "SELECT is_active FROM road_restrictions WHERE id = ?",
            ("restr-expired-1",),
        ).fetchone()
        self.assertEqual(int(row["is_active"]), 0)

        # Seed a second expired row still marked active to test read-time sync too
        self.connection.execute(
            "UPDATE road_restrictions SET is_active = 1 WHERE id = ?",
            ("restr-expired-1",),
        )
        self.connection.commit()

        client = self._client_as(self.general_admin)
        active_list_res = client.get("/api/gis/road-restrictions", params={"is_active": "true"})
        self.assertEqual(active_list_res.status_code, 200, active_list_res.text)
        self.assertEqual(active_list_res.json()["total"], 0)

        all_list_res = client.get("/api/gis/road-restrictions")
        self.assertEqual(all_list_res.status_code, 200, all_list_res.text)
        expired_item = next(
            i for i in all_list_res.json()["items"] if i["id"] == "restr-expired-1"
        )
        self.assertFalse(expired_item["is_active"])
        self.assertFalse(expired_item["is_currently_effective"])
        self.assertEqual(expired_item["schedule_status"], "expired")

        # Cannot re-enable expired restriction without extending end_date
        reactivate_fail = client.patch(
            "/api/gis/road-restrictions/restr-expired-1/status",
            json={"is_active": True},
        )
        self.assertEqual(reactivate_fail.status_code, 422, reactivate_fail.text)

        # Extending end_date into future and enabling works cleanly
        extend_ok = client.put(
            "/api/gis/road-restrictions/restr-expired-1",
            json={"end_date": future_end, "is_active": True},
        )
        self.assertEqual(extend_ok.status_code, 200, extend_ok.text)
        extended = extend_ok.json()
        self.assertTrue(extended["is_active"])
        self.assertTrue(extended["is_currently_effective"])
        self.assertEqual(extended["schedule_status"], "active")

        # Create a future scheduled restriction (starts in +2 hours)
        sched_res = client.post(
            "/api/gis/road-restrictions",
            json={
                "road_name": "Đường Lên Lịch Tương Lai",
                "province": "TP. Hồ Chí Minh",
                "start_latitude": 10.8000,
                "start_longitude": 106.7100,
                "end_latitude": 10.8050,
                "end_longitude": 106.7150,
                "coordinates": [[106.7100, 10.8000], [106.7150, 10.8050]],
                "reason": "Chuẩn bị rào chắn ngày mai",
                "start_date": future_start,
                "end_date": future_end,
                "is_active": True,
            },
        )
        self.assertEqual(sched_res.status_code, 201, sched_res.text)
        sched_item = sched_res.json()
        self.assertTrue(sched_item["is_active"])
        self.assertFalse(sched_item["is_currently_effective"])
        self.assertEqual(sched_item["schedule_status"], "scheduled")

        effective_res = client.get(
            "/api/gis/road-restrictions",
            params={"is_active": "true", "currently_effective": "true"},
        )
        self.assertEqual(effective_res.status_code, 200, effective_res.text)
        effective_ids = {item["id"] for item in effective_res.json()["items"]}
        self.assertIn("restr-expired-1", effective_ids)
        self.assertNotIn(sched_item["id"], effective_ids)

        check_sched = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": 10.8000, "longitude": 106.7100},
        )
        self.assertEqual(check_sched.status_code, 200, check_sched.text)
        self.assertFalse(check_sched.json()["is_restricted"])
