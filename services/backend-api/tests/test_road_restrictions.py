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
