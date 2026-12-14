from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient

from app.config import get_settings
from app.database import init_database
from app.main import app
from app.modules.auth.dependencies import get_admin_user, get_current_user
from app.modules.auth.schemas import AuthUser


class SpatialRbacTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.temp_dir.name) / "test_spatial_rbac.db"
        self.upload_dir = Path(self.temp_dir.name) / "uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)

        os.environ["BACKEND_DATABASE_PATH"] = str(self.db_path)
        os.environ["BACKEND_UPLOAD_DIR"] = str(self.upload_dir)
        get_settings.cache_clear()
        init_database()

        self.connection = sqlite3.connect(self.db_path)
        self.connection.row_factory = sqlite3.Row

        # Mock users
        self.officer_q1 = AuthUser(
            id="usr-officer-q1",
            fullName="Cán bộ Quản lý Quận 1",
            email="officer.q1@roadgis.local",
            role="district_officer",
            managedDistrict="Quận 1",
            phone="0901111111",
        )
        self.super_admin = AuthUser(
            id="usr-super-admin",
            fullName="Lãnh đạo Sở GTVT",
            email="superadmin@roadgis.local",
            role="super_admin",
            managedDistrict=None,
            phone="0909999999",
        )
        self.general_admin = AuthUser(
            id="usr-general-admin",
            fullName="Quản trị viên hệ thống",
            email="admin@roadgis.local",
            role="admin",
            managedDistrict=None,
            phone="0908888888",
        )
        self.province_officer_bd = AuthUser(
            id="usr-province-bd",
            fullName="Quản trị viên cấp tỉnh Bình Dương",
            email="province.bd@roadgis.local",
            role="province_officer",
            managedProvince="Bình Dương",
            managedDistrict=None,
            phone="0907777777",
        )
        self.province_officer_hcm = AuthUser(
            id="usr-province-hcm",
            fullName="Quản trị viên cấp tỉnh TP.HCM",
            email="province.hcm@roadgis.local",
            role="province_officer",
            managedProvince="TP. Hồ Chí Minh",
            managedDistrict=None,
            phone="0906666666",
        )
        self.province_officer_dongnai = AuthUser(
            id="usr-province-dn",
            fullName="Quản trị viên cấp tỉnh Đồng Nai",
            email="province.dongnai@roadgis.local",
            role="province_officer",
            managedProvince="Đồng Nai",
            managedDistrict=None,
            phone="0905555555",
        )

        # Seed reports
        self.q1_rep1_id = self._insert_report(
            district="Quận 1",
            ward="Phường Bến Nghé",
            road_name="Đường Lê Duẩn",
            status="pending",
        )
        self.q1_rep2_id = self._insert_report(
            district="Quận 1",
            ward="Phường Bến Thành",
            road_name="Đường Nguyễn Thị Minh Khai",
            status="processing",
        )
        self.q3_rep1_id = self._insert_report(
            district="Quận 3",
            ward="Phường Võ Thị Sáu",
            road_name="Đường Nam Kỳ Khởi Nghĩa",
            status="pending",
        )
        self.q3_rep2_id = self._insert_report(
            district="Quận 3",
            ward="Phường 1",
            road_name="Đường Cách Mạng Tháng 8",
            status="repaired",
        )
        self.q7_rep1_id = self._insert_report(
            district="Quận 7",
            ward="Phường Tân Phong",
            road_name="Đường Nguyễn Văn Linh",
            status="pending",
        )

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        self.connection.close()
        get_settings.cache_clear()
        try:
            self.temp_dir.cleanup()
        except Exception:
            pass

    def _insert_report(
        self,
        *,
        report_id: str | None = None,
        province: str = "Thành phố Hồ Chí Minh",
        district: str = "Quận 1",
        ward: str = "Phường Bến Nghé",
        road_name: str = "Đường Lê Duẩn",
        status: str = "pending",
        ai_status: str = "ai_verified",
        admin_approved_for_survey: int = 1,
        detections_count: int = 1,
        formatted_address: str | None = None,
        latitude: float = 10.78,
        longitude: float = 106.69,
    ) -> str:
        rep_id = report_id or f"rep-{uuid4().hex[:8]}"
        effective_addr = formatted_address if formatted_address is not None else f"{road_name}, {ward}, {district}, {province}"
        detections_payload = (
            '{"success": true, "image_width": 800, "image_height": 600, "detections_count": 1, '
            '"detections": [{"damage_type": "D40", "confidence": 0.95, '
            '"bbox": {"x1": 0.1, "y1": 0.1, "x2": 0.5, "y2": 0.5}}], '
            '"processing_time_ms": 10.0, "message": "Phát hiện ổ gà"}'
            if detections_count > 0
            else '{"success": true, "image_width": 800, "image_height": 600, "detections_count": 0, '
            '"detections": [], "processing_time_ms": 10.0, "message": "Không phát hiện hư hỏng"}'
        )
        self.connection.execute(
            """
            INSERT INTO reports (
                id,
                user_id,
                image_path,
                latitude,
                longitude,
                gps_accuracy,
                location_source,
                location_recorded_at,
                note,
                ai_status,
                status,
                ai_message,
                detections_json,
                admin_approved_for_survey,
                road_name,
                ward,
                district,
                province,
                formatted_address,
                created_at,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rep_id,
                "usr-citizen-01",
                "uploads/test.jpg",
                latitude,
                longitude,
                5.0,
                "gps",
                "2026-09-14T10:00:00Z",
                f"Sự cố tại {road_name}",
                ai_status,
                status,
                "Phát hiện ổ gà" if detections_count > 0 else "Không phát hiện hư hỏng",
                detections_payload,
                admin_approved_for_survey,
                road_name,
                ward,
                district,
                province,
                effective_addr,
                "2026-09-14T10:00:00Z",
                "2026-09-14T10:00:00Z",
            ),
        )
        self.connection.commit()
        return rep_id

    def test_database_migration_users_managed_district(self) -> None:
        """Kiểm tra cột managed_district và managed_ward đã tồn tại trong bảng users sau migration."""
        columns = {
            row["name"]
            for row in self.connection.execute("PRAGMA table_info(users)").fetchall()
        }
        self.assertIn("managed_district", columns)
        self.assertIn("managed_ward", columns)

    def test_ac01_district_officer_auto_filters_reports_and_gis(self) -> None:
        """AC-01: Cán bộ Quận 1 đăng nhập -> API tự động lọc trả về chỉ các báo cáo thuộc Quận 1."""
        app.dependency_overrides[get_current_user] = lambda: self.officer_q1
        app.dependency_overrides[get_admin_user] = lambda: self.officer_q1
        client = TestClient(app)

        # 1. Danh sách báo cáo (/api/admin/reports)
        resp_reports = client.get("/api/admin/reports")
        self.assertEqual(resp_reports.status_code, 200)
        data_reports = resp_reports.json()
        self.assertEqual(data_reports["total"], 2)
        for item in data_reports["items"]:
            self.assertEqual(item["district"], "Quận 1")

        # 2. Bản đồ GIS (/api/admin/gis/reports)
        resp_gis = client.get("/api/admin/gis/reports")
        self.assertEqual(resp_gis.status_code, 200)
        data_gis = resp_gis.json()
        self.assertEqual(len(data_gis["features"]), 2)
        for feature in data_gis["features"]:
            self.assertEqual(feature["properties"]["district"], "Quận 1")

        # 3. Dashboard thống kê (/api/admin/dashboard)
        resp_dash = client.get("/api/admin/dashboard")
        self.assertEqual(resp_dash.status_code, 200)
        data_dash = resp_dash.json()
        self.assertEqual(data_dash["total_reports"], 2)

        # 4. Cây phân cấp hành chính (/api/gis/administrative-hierarchy)
        resp_tree = client.get("/api/gis/administrative-hierarchy")
        self.assertEqual(resp_tree.status_code, 200)
        data_tree = resp_tree.json()
        districts = [
            d["name"]
            for p in data_tree["provinces"]
            for d in p["districts"]
        ]
        self.assertEqual(districts, ["Quận 1"])

    def test_ac02_district_officer_tampering_prevented_with_403(self) -> None:
        """AC-02: Cán bộ Quận 1 cố tình query hoặc sửa sang Quận 3 sẽ bị chặn mã 403 Forbidden."""
        app.dependency_overrides[get_current_user] = lambda: self.officer_q1
        app.dependency_overrides[get_admin_user] = lambda: self.officer_q1
        client = TestClient(app)

        # 1. Cố tình query sang Quận 3 trên danh sách báo cáo -> 403
        resp_query_other = client.get("/api/admin/reports?district=Quận 3")
        self.assertEqual(resp_query_other.status_code, 403)
        err_msg = resp_query_other.json().get("message") or resp_query_other.json().get("detail") or ""
        self.assertIn("không có quyền truy cập", err_msg.lower())

        # 2. Cố tình query sang Quận 3 trên bản đồ GIS -> 403
        resp_gis_other = client.get("/api/admin/gis/reports?district=Quận 3")
        self.assertEqual(resp_gis_other.status_code, 403)

        # 3. Cố tình query sang Quận 3 trên /gis/points -> 403
        resp_points_other = client.get("/api/gis/points?district=Quận 3")
        self.assertEqual(resp_points_other.status_code, 403)

        # 4. Cố tình truy cập chi tiết ID phản ánh thuộc Quận 3 -> 403
        resp_detail_q3 = client.get(f"/api/admin/reports/{self.q3_rep1_id}")
        self.assertEqual(resp_detail_q3.status_code, 403)

        # 5. Cố tình cập nhật trạng thái phản ánh thuộc Quận 3 -> 403
        resp_patch_status = client.patch(
            f"/api/admin/reports/{self.q3_rep1_id}/status",
            json={"status": "processing", "admin_note": "Can thiệp trái phép"},
        )
        self.assertEqual(resp_patch_status.status_code, 403)

        # 6. Cố tình cập nhật loại hư hỏng phản ánh thuộc Quận 3 -> 403
        resp_patch_damage = client.patch(
            f"/api/admin/reports/{self.q3_rep1_id}/damage-type",
            json={"corrected_damage_type": "D10", "is_ai_overridden": True},
        )
        self.assertEqual(resp_patch_damage.status_code, 403)

        # 7. Truy cập đúng ID phản ánh thuộc Quận 1 -> 200 OK
        resp_detail_q1 = client.get(f"/api/admin/reports/{self.q1_rep1_id}")
        self.assertEqual(resp_detail_q1.status_code, 200)
        self.assertEqual(resp_detail_q1.json()["id"], self.q1_rep1_id)

    def test_ac03_super_admin_unrestricted_access(self) -> None:
        """AC-03: Tài khoản super_admin có quyền xem toàn bộ dữ liệu của tất cả các quận."""
        app.dependency_overrides[get_current_user] = lambda: self.super_admin
        app.dependency_overrides[get_admin_user] = lambda: self.super_admin
        client = TestClient(app)

        # 1. Xem toàn bộ danh sách báo cáo thành phố (5 phản ánh)
        resp_reports = client.get("/api/admin/reports")
        self.assertEqual(resp_reports.status_code, 200)
        self.assertEqual(resp_reports.json()["total"], 5)

        # 2. Lọc tùy ý theo Quận 3 -> 200 OK (2 phản ánh)
        resp_q3 = client.get("/api/admin/reports?district=Quận 3")
        self.assertEqual(resp_q3.status_code, 200)
        self.assertEqual(resp_q3.json()["total"], 2)

        # 3. Xem chi tiết phản ánh thuộc Quận 3 -> 200 OK
        resp_detail_q3 = client.get(f"/api/admin/reports/{self.q3_rep1_id}")
        self.assertEqual(resp_detail_q3.status_code, 200)
        self.assertEqual(resp_detail_q3.json()["district"], "Quận 3")

        # 4. Xem chi tiết phản ánh thuộc Quận 1 -> 200 OK
        resp_detail_q1 = client.get(f"/api/admin/reports/{self.q1_rep1_id}")
        self.assertEqual(resp_detail_q1.status_code, 200)
        self.assertEqual(resp_detail_q1.json()["district"], "Quận 1")

        # 5. Dashboard tổng thể thành phố -> 5 phản ánh
        resp_dash = client.get("/api/admin/dashboard")
        self.assertEqual(resp_dash.status_code, 200)
        self.assertEqual(resp_dash.json()["total_reports"], 5)

        # 6. Cây phân cấp hành chính chứa đủ các quận
        resp_tree = client.get("/api/gis/administrative-hierarchy")
        self.assertEqual(resp_tree.status_code, 200)
        districts = {
            d["name"]
            for p in resp_tree.json()["provinces"]
            for d in p["districts"]
        }
        self.assertIn("Quận 1", districts)
        self.assertIn("Quận 3", districts)
        self.assertIn("Quận 7", districts)

    def test_ac04_province_officer_spatial_isolation_and_boundary_geojson(self) -> None:
        """AC-04: Quản trị viên cấp tỉnh chỉ được xem/thao tác trong tỉnh được phân công (bao gồm sau sáp nhập 2025) và lấy được GeoJSON ranh giới tỉnh."""
        # Thêm 2 phản ánh thuộc khu vực Bình Dương (đã sáp nhập vào TP. Hồ Chí Minh) và 1 phản ánh ở Đồng Nai
        bd_rep1_id = self._insert_report(
            province="Tỉnh Bình Dương",
            district="Thành phố Bến Cát",
            ward="Phường Mỹ Phước",
            road_name="Quốc lộ 13",
            status="pending",
            latitude=11.1352,
            longitude=106.6074,
        )
        bd_rep2_id = self._insert_report(
            province="Bình Dương",
            district="Thành phố Thủ Dầu Một",
            ward="Phường Phú Cường",
            road_name="Đại lộ Bình Dương",
            status="processing",
            latitude=10.9805,
            longitude=106.6719,
        )
        dn_rep_id = self._insert_report(
            province="Đồng Nai",
            district="Thành phố Biên Hòa",
            ward="Phường Trảng Dài",
            road_name="Đường Đồng Khởi",
            status="pending",
            latitude=10.9574,
            longitude=106.8427,
        )

        # Quản trị viên TP. Hồ Chí Minh (và tài khoản legacy Bình Dương sau sáp nhập) nhìn thấy tất cả 7 phản ánh trong TP.HCM mới, không thấy Đồng Nai
        app.dependency_overrides[get_current_user] = lambda: self.province_officer_bd
        app.dependency_overrides[get_admin_user] = lambda: self.province_officer_bd
        client = TestClient(app)

        resp_hcm_reports = client.get("/api/admin/reports?limit=50")
        self.assertEqual(resp_hcm_reports.status_code, 200)
        self.assertEqual(resp_hcm_reports.json()["total"], 7)
        returned_ids = {item["id"] for item in resp_hcm_reports.json()["items"]}
        self.assertIn(bd_rep1_id, returned_ids)
        self.assertIn(bd_rep2_id, returned_ids)
        self.assertIn(self.q1_rep1_id, returned_ids)
        self.assertNotIn(dn_rep_id, returned_ids)

        # Dashboard tự động tính toán trong TP.HCM sau sáp nhập (7 phản ánh)
        resp_hcm_dash = client.get("/api/admin/dashboard")
        self.assertEqual(resp_hcm_dash.status_code, 200)
        self.assertEqual(resp_hcm_dash.json()["total_reports"], 7)

        # Cố tình truy vấn sang tỉnh khác (Đồng Nai) -> 403 Forbidden
        resp_other_prov = client.get("/api/admin/reports?province=Đồng Nai")
        self.assertEqual(resp_other_prov.status_code, 403)

        # Cố tình truy cập hoặc cập nhật báo cáo thuộc Đồng Nai -> 403 Forbidden
        resp_detail_dn = client.get(f"/api/admin/reports/{dn_rep_id}")
        self.assertEqual(resp_detail_dn.status_code, 403)
        resp_patch_dn = client.patch(
            f"/api/admin/reports/{dn_rep_id}/status",
            json={"status": "processing", "admin_note": "Ngoài vùng"},
        )
        self.assertEqual(resp_patch_dn.status_code, 403)

        # Xem và cập nhật báo cáo thuộc TP.HCM mới -> 200 OK
        resp_detail_bd = client.get(f"/api/admin/reports/{bd_rep1_id}")
        self.assertEqual(resp_detail_bd.status_code, 200)
        resp_patch_bd = client.patch(
            f"/api/admin/reports/{bd_rep1_id}/status",
            json={"status": "processing", "admin_note": "Sở GTVT TP.HCM tiếp nhận"},
        )
        self.assertEqual(resp_patch_bd.status_code, 200)

        # Lấy GeoJSON khoanh vùng ranh giới TP. Hồ Chí Minh -> 200 OK, Geometry hợp lệ
        resp_boundary = client.get("/api/gis/boundaries/province")
        self.assertEqual(resp_boundary.status_code, 200)
        b_data = resp_boundary.json()
        self.assertEqual(b_data["province"], "TP. Hồ Chí Minh")
        self.assertEqual(len(b_data["features"]), 1)
        self.assertIn(b_data["features"][0]["geometry"]["type"], ("Polygon", "MultiPolygon"))

        # Cố tình gọi API lịch sử của Mobile Reporter -> 403 Forbidden (Web-only role)
        resp_mobile_hist = client.get("/api/reports/history")
        self.assertEqual(resp_mobile_hist.status_code, 403)

    def test_ac05_province_officer_report_approval_and_coordinate_fallback(self) -> None:
        """AC-05: Quản lý tỉnh chỉ duyệt báo cáo (approve-for-survey) và xem báo cáo đúng vùng được phân công, kể cả khi DB thiếu text province/district."""
        # Báo cáo AI không phát hiện hư hỏng nằm tại Biên Hòa, Đồng Nai nhưng thiếu province & district trong DB (suy luận từ tọa độ GPS)
        dn_unapproved_id = self._insert_report(
            province="",
            district="",
            ward="",
            road_name="Đường Phạm Văn Thuận",
            formatted_address="Đường Phạm Văn Thuận",
            status="pending_verification",
            ai_status="no_damage_detected",
            admin_approved_for_survey=0,
            detections_count=0,
            latitude=10.9574,
            longitude=106.8427,
        )
        # Báo cáo chưa duyệt ở TP. Hồ Chí Minh
        hcm_unapproved_id = self._insert_report(
            province="TP. Hồ Chí Minh",
            district="Quận 1",
            ward="Phường Bến Nghé",
            road_name="Đường Đồng Khởi",
            status="pending_verification",
            ai_status="no_damage_detected",
            admin_approved_for_survey=0,
            detections_count=0,
            latitude=10.7769,
            longitude=106.7009,
        )

        # Đăng nhập Quản lý tỉnh Đồng Nai
        app.dependency_overrides[get_current_user] = lambda: self.province_officer_dongnai
        app.dependency_overrides[get_admin_user] = lambda: self.province_officer_dongnai
        client = TestClient(app)

        # 1. Xem danh sách chưa duyệt với admin_approved_for_survey=false -> không thấy báo cáo TP.HCM
        resp_list_dn = client.get("/api/admin/reports?admin_approved_for_survey=false")
        self.assertEqual(resp_list_dn.status_code, 200)
        listed_ids = {item["id"] for item in resp_list_dn.json()["items"]}
        self.assertNotIn(hcm_unapproved_id, listed_ids)

        # 2. Xem & Duyệt báo cáo thuộc tọa độ Đồng Nai (dù thiếu province/district text) -> 200 OK
        resp_detail_dn = client.get(f"/api/admin/reports/{dn_unapproved_id}")
        self.assertEqual(resp_detail_dn.status_code, 200)
        self.assertEqual(resp_detail_dn.json()["province"], "Đồng Nai")

        resp_approve_dn = client.post(
            f"/api/admin/reports/{dn_unapproved_id}/approve-for-survey",
            json={"admin_note": "Đồng Nai duyệt khảo sát"},
        )
        self.assertEqual(resp_approve_dn.status_code, 200)
        self.assertTrue(resp_approve_dn.json()["admin_approved_for_survey"])

        # 3. Cố tình duyệt báo cáo chưa duyệt thuộc TP.HCM -> 403 Forbidden
        resp_approve_hcm = client.post(
            f"/api/admin/reports/{hcm_unapproved_id}/approve-for-survey",
            json={"admin_note": "Duyệt chéo vùng"},
        )
        self.assertEqual(resp_approve_hcm.status_code, 403)

    def test_ac06_merged_provinces_catalog_and_province_officer_reassignment(self) -> None:
        """AC-06: Danh mục 34 tỉnh sau sáp nhập & phân chia/cập nhật vùng quản lý cho province_officer."""
        app.dependency_overrides[get_current_user] = lambda: self.general_admin
        app.dependency_overrides[get_admin_user] = lambda: self.general_admin
        client = TestClient(app)

        # 1. Endpoint /api/gis/provinces trả đủ 34 đơn vị cấp tỉnh mới kèm merged_from
        resp_prov = client.get("/api/gis/provinces")
        self.assertEqual(resp_prov.status_code, 200)
        prov_data = resp_prov.json()
        self.assertEqual(prov_data["total"], 34)
        prov_by_name = {item["province"]: item for item in prov_data["items"]}
        self.assertIn("TP. Hồ Chí Minh", prov_by_name)
        self.assertIn("Tỉnh Bình Dương", prov_by_name["TP. Hồ Chí Minh"]["merged_from"])
        self.assertIn("Đồng Nai", prov_by_name)
        self.assertIn("Tỉnh Bình Phước", prov_by_name["Đồng Nai"]["merged_from"])

        # 2. Từ chối tỉnh không hợp lệ khi tạo province_officer
        resp_bad = client.post(
            "/api/admin/users",
            json={
                "fullName": "Cán bộ Sai Vùng",
                "email": "bad.prov@roadgis.local",
                "password": "Password123!",
                "role": "province_officer",
                "managedProvince": "Tỉnh Không Tồn Tại",
            },
        )
        self.assertEqual(resp_bad.status_code, 400)

        # 3. Tự động ánh xạ tên tỉnh cũ trước sáp nhập ('Bình Phước' -> 'Đồng Nai') khi tạo mới
        resp_create = client.post(
            "/api/admin/users",
            json={
                "fullName": "Quản lý Cấp Tỉnh - Đồng Nai",
                "email": "province.dn.new@roadgis.local",
                "password": "Password123!",
                "role": "province_officer",
                "managedProvince": "Tỉnh Bình Phước",
            },
        )
        self.assertEqual(resp_create.status_code, 201)
        created = resp_create.json()
        self.assertEqual(created["managed_province"], "Đồng Nai")

        # 4. Phân chia lại vùng quản lý sang tỉnh khác ('Bà Rịa - Vũng Tàu' -> 'TP. Hồ Chí Minh')
        resp_update = client.put(
            f"/api/admin/users/{created['id']}",
            json={
                "role": "province_officer",
                "managedProvince": "Bà Rịa - Vũng Tàu",
            },
        )
        self.assertEqual(resp_update.status_code, 200)
        self.assertEqual(resp_update.json()["managed_province"], "TP. Hồ Chí Minh")

    def test_ac07_two_level_null_district_filter_and_legacy_formatted_address_sync(self) -> None:
        """AC-07: Lọc 'Cấp Phường / Xã (Trực thuộc Tỉnh/TP)' khớp báo cáo district=NULL & đồng bộ formatted_address."""
        two_level_id = self._insert_report(
            province="TP. Hồ Chí Minh",
            district="",
            ward="Phường Phú Lợi",
            road_name="Lê Hồng Phong",
            formatted_address="Lê Hồng Phong, Phường Phú Lợi, TP. Hồ Chí Minh",
            latitude=10.9830,
            longitude=106.6780,
        )
        legacy_bd_id = self._insert_report(
            province="Bình Dương",
            district="Thủ Dầu Một",
            ward="Phường Phú Hòa",
            road_name="Đại lộ Bình Dương",
            formatted_address="230 Đại lộ Bình Dương, Phường Phú Hòa, Thủ Dầu Một, Tỉnh Bình Dương",
            latitude=10.9812,
            longitude=106.6710,
        )

        app.dependency_overrides[get_current_user] = lambda: self.province_officer_hcm
        app.dependency_overrides[get_admin_user] = lambda: self.province_officer_hcm
        client = TestClient(app)

        # 1. Lọc theo nhãn 2 cấp 'Cấp Phường / Xã (Trực thuộc Tỉnh/TP)' trên /admin/reports và /admin/gis/reports
        resp_list = client.get(
            "/api/admin/reports",
            params={"district": "Cấp Phường / Xã (Trực thuộc Tỉnh/TP)"},
        )
        self.assertEqual(resp_list.status_code, 200)
        list_ids = {item["id"] for item in resp_list.json()["items"]}
        self.assertIn(two_level_id, list_ids)
        self.assertNotIn(legacy_bd_id, list_ids)

        resp_gis = client.get(
            "/api/admin/gis/reports",
            params={"district": "Cấp Phường / Xã (Trực thuộc Tỉnh/TP)"},
        )
        self.assertEqual(resp_gis.status_code, 200)
        gis_ids = {feat["id"] for feat in resp_gis.json()["features"]}
        self.assertIn(two_level_id, gis_ids)
        self.assertNotIn(legacy_bd_id, gis_ids)

        # 2. Báo cáo legacy Bình Dương trả về province='TP. Hồ Chí Minh' và formatted_address đồng bộ sau sáp nhập
        resp_detail = client.get(f"/api/admin/reports/{legacy_bd_id}")
        self.assertEqual(resp_detail.status_code, 200)
        detail = resp_detail.json()
        self.assertEqual(detail["province"], "TP. Hồ Chí Minh")
        self.assertEqual(
            detail["formatted_address"],
            "230 Đại lộ Bình Dương, Phường Phú Hòa, Thủ Dầu Một, TP. Hồ Chí Minh",
        )

    def test_ac08_gis_clusters_route_precedence_and_finite_coordinate_guard(self) -> None:
        """AC-08: /api/gis/reports/clusters không bị /{report_id} nuốt 404 và chặn NaN/Infinity ở các endpoint tọa độ."""
        self._insert_report(
            province="TP. Hồ Chí Minh",
            district="Quận 1",
            ward="Phường Bến Nghé",
            latitude=10.775,
            longitude=106.701,
        )
        app.dependency_overrides[get_current_user] = lambda: self.super_admin
        client = TestClient(app)

        resp_clusters = client.get("/api/gis/reports/clusters")
        self.assertEqual(resp_clusters.status_code, 200)
        self.assertIsInstance(resp_clusters.json(), list)

        resp_nan_check = client.get(
            "/api/gis/road-restrictions/check",
            params={"latitude": "nan", "longitude": "106.7"},
        )
        self.assertEqual(resp_nan_check.status_code, 422)

        resp_nan_nearby = client.get(
            "/api/reports/nearby",
            params={"latitude": "inf", "longitude": "106.7"},
        )
        self.assertEqual(resp_nan_nearby.status_code, 422)

        from fastapi import HTTPException
        from app.config import get_settings
        from app.modules.reports.ai_client import AiServiceClient
        from app.modules.reports.repository import ReportRepository
        from app.modules.reports.service import ReportService

        settings = get_settings()
        svc = ReportService(
            settings=settings,
            repository=ReportRepository(self.connection),
            ai_client=AiServiceClient(settings),
        )
        with self.assertRaises(HTTPException) as ctx_coord:
            svc._validate_coordinates(float("nan"), 106.7)
        self.assertEqual(ctx_coord.exception.status_code, 422)
        with self.assertRaises(HTTPException) as ctx_acc:
            svc._validate_accuracy(float("inf"))
        self.assertEqual(ctx_acc.exception.status_code, 422)

    def test_ac09_gis_search_bbox_guards_and_district_prefix_matching(self) -> None:
        """AC-09: /api/gis/search chặn bbox NaN/thiếu/ngược chiều; district RBAC khớp chuẩn tiền tố hành chính."""
        rep_id = self._insert_report(
            province="TP. Hồ Chí Minh",
            district="1",
            ward="Phường Bến Nghé",
            latitude=10.775,
            longitude=106.701,
        )
        app.dependency_overrides[get_current_user] = lambda: self.officer_q1
        app.dependency_overrides[get_admin_user] = lambda: self.officer_q1
        client = TestClient(app)

        # Bbox hợp lệ trên /api/gis/search
        resp_ok = client.get(
            "/api/gis/search",
            params={
                "min_latitude": 10.7,
                "min_longitude": 106.6,
                "max_latitude": 10.8,
                "max_longitude": 106.8,
            },
        )
        self.assertEqual(resp_ok.status_code, 200)

        # Bbox thiếu 1 đầu / NaN / min > max -> 422
        for bad_params in (
            {"min_latitude": 10.7, "min_longitude": 106.6, "max_latitude": 10.8},
            {"min_latitude": "nan", "min_longitude": 106.6, "max_latitude": 10.8, "max_longitude": 106.8},
            {"min_latitude": 10.9, "min_longitude": 106.6, "max_latitude": 10.8, "max_longitude": 106.8},
        ):
            bad_resp = client.get("/api/gis/search", params=bad_params)
            self.assertEqual(bad_resp.status_code, 422)

        # Cán bộ "Quận 1" truy cập được report lưu district="1" và lọc được /api/admin/reports?district=1
        self.assertEqual(client.get(f"/api/admin/reports/{rep_id}").status_code, 200)
        self.assertEqual(client.get("/api/admin/reports", params={"district": "1"}).status_code, 200)
        # Nhưng "Quận 1" vẫn không được khớp nhầm sang "Quận 10"
        self.assertEqual(client.get("/api/admin/reports", params={"district": "Quận 10"}).status_code, 403)

    def test_ac10_delete_report_rbac_and_file_cleanup(self) -> None:
        """AC-10: Chỉ Admin hệ thống và Quản lý vùng (trong tỉnh phụ trách) được xóa phản ánh; chặn district_officer và tỉnh khác."""
        from app.database import get_connection

        hcm_rep_id = self._insert_report(
            province="TP. Hồ Chí Minh",
            district="Quận 1",
            ward="Phường Bến Nghé",
            latitude=10.776,
            longitude=106.700,
        )
        dn_rep_id = self._insert_report(
            province="Đồng Nai",
            district="Thành phố Biên Hòa",
            ward="Phường Trảng Dài",
            latitude=10.957,
            longitude=106.842,
        )

        # Tạo file ảnh giả lập để kiểm tra dọn đĩa sau khi xóa
        settings = get_settings()
        img_file = settings.resolved_upload_dir / f"{hcm_rep_id}.jpg"
        thumb_dir = settings.resolved_upload_dir / "thumbs"
        thumb_dir.mkdir(parents=True, exist_ok=True)
        thumb_file = thumb_dir / f"{hcm_rep_id}.jpg"
        img_file.write_bytes(b"fake-jpg")
        thumb_file.write_bytes(b"fake-thumb")
        with get_connection() as conn:
            conn.execute(
                "UPDATE reports SET image_path = ? WHERE id = ?",
                (f"reports/{hcm_rep_id}.jpg", hcm_rep_id),
            )
            conn.execute(
                """
                INSERT INTO user_notifications (user_id, notification_type, title, message, metadata_json, is_read, created_at)
                VALUES (?, ?, ?, ?, ?, 0, '2026-01-01T00:00:00Z')
                """,
                ("usr-notif-check", "report_status_updated", "Test", "Body", f'{{"report_id": "{hcm_rep_id}"}}'),
            )
            conn.commit()

        client = TestClient(app)

        # 1. Cán bộ cấp quận (district_officer) -> 403 Forbidden
        app.dependency_overrides[get_current_user] = lambda: self.officer_q1
        app.dependency_overrides[get_admin_user] = lambda: self.officer_q1
        self.assertEqual(client.delete(f"/api/admin/reports/{hcm_rep_id}").status_code, 403)

        # 2. Quản lý cấp tỉnh TP.HCM cố xóa báo cáo Đồng Nai -> 403 Forbidden
        app.dependency_overrides[get_current_user] = lambda: self.province_officer_bd
        app.dependency_overrides[get_admin_user] = lambda: self.province_officer_bd
        self.assertEqual(client.delete(f"/api/admin/reports/{dn_rep_id}").status_code, 403)

        # 3. Quản lý cấp tỉnh TP.HCM xóa báo cáo trong vùng TP.HCM -> 200 OK và dọn file
        resp_del_hcm = client.delete(f"/api/admin/reports/{hcm_rep_id}")
        self.assertEqual(resp_del_hcm.status_code, 200, resp_del_hcm.text)
        self.assertTrue(resp_del_hcm.json().get("success"))
        self.assertFalse(img_file.exists())
        self.assertFalse(thumb_file.exists())
        with get_connection() as conn:
            leftover_notif = conn.execute(
                "SELECT COUNT(*) AS cnt FROM user_notifications WHERE metadata_json LIKE ?",
                (f"%{hcm_rep_id}%",),
            ).fetchone()
            self.assertEqual(int(leftover_notif["cnt"]), 0)
        self.assertEqual(client.get(f"/api/admin/reports/{hcm_rep_id}").status_code, 404)

        # 4. Admin hệ thống xóa báo cáo ở Đồng Nai -> 200 OK; xóa lại lần 2 -> 404
        app.dependency_overrides[get_current_user] = lambda: self.super_admin
        app.dependency_overrides[get_admin_user] = lambda: self.super_admin
        resp_del_dn = client.delete(f"/api/admin/reports/{dn_rep_id}")
        self.assertEqual(resp_del_dn.status_code, 200, resp_del_dn.text)
        self.assertEqual(client.delete(f"/api/admin/reports/{dn_rep_id}").status_code, 404)

    def test_ac11_user_report_history_for_reporter_and_engineer(self) -> None:
        """AC-11: GET /api/admin/users/{user_id}/reports trả lịch sử báo cáo đúng cho cả role reporter và field_engineer."""
        from app.database import get_connection
        from app.modules.auth.security import hash_password

        with get_connection() as conn:
            conn.execute(
                """
                INSERT INTO users (id, full_name, email, password_hash, role, managed_province, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """,
                ("usr-rep-hist", "Nguyen Citizen", "citizen.hist@roadgis.local", hash_password("Pass@123"), "reporter", None),
            )
            conn.execute(
                """
                INSERT INTO users (id, full_name, email, password_hash, role, managed_province, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """,
                ("usr-eng-hist", "Tran Engineer", "eng.hist@roadgis.local", hash_password("Pass@123"), "field_engineer", "TP. Hồ Chí Minh"),
            )
            conn.commit()

        rep_id = self._insert_report(
            province="TP. Hồ Chí Minh",
            district="Quận 1",
            ward="Phường Bến Nghé",
            latitude=10.776,
            longitude=106.701,
        )
        with get_connection() as conn:
            conn.execute(
                "UPDATE reports SET user_id = ?, assigned_engineer_id = ? WHERE id = ?",
                ("usr-rep-hist", "usr-eng-hist", rep_id),
            )
            conn.commit()

        app.dependency_overrides[get_current_user] = lambda: self.super_admin
        app.dependency_overrides[get_admin_user] = lambda: self.super_admin
        client = TestClient(app)

        res_rep = client.get("/api/admin/users/usr-rep-hist/reports")
        self.assertEqual(res_rep.status_code, 200, res_rep.text)
        body_rep = res_rep.json()
        self.assertEqual(body_rep["history_mode"], "reporter")
        self.assertEqual(body_rep["total"], 1)
        self.assertEqual(body_rep["items"][0]["id"], rep_id)

        res_eng = client.get("/api/admin/users/usr-eng-hist/reports")
        self.assertEqual(res_eng.status_code, 200, res_eng.text)
        body_eng = res_eng.json()
        self.assertEqual(body_eng["history_mode"], "field_engineer")
        self.assertEqual(body_eng["total"], 1)
        self.assertEqual(body_eng["items"][0]["id"], rep_id)


if __name__ == "__main__":
    unittest.main()
