import json
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from app.database import get_connection, init_database
from app.main import app
from app.modules.auth.dependencies import get_admin_user, get_current_user, get_engineer_user
from app.modules.auth.schemas import AuthUser
from app.modules.reports.repository import ReportRepository
from app.modules.reports.schemas import AiDetectionResult


class AiDamageFlowIsolationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_database()

    def setUp(self):
        self.connection = get_connection()
        self.repository = ReportRepository(self.connection)
        self.created_report_ids = []

    def tearDown(self):
        if self.created_report_ids:
            self.connection.execute("PRAGMA foreign_keys = OFF")
            placeholders = ", ".join(["?"] * len(self.created_report_ids))
            self.connection.execute(
                f"DELETE FROM report_engineer_actions WHERE report_id IN ({placeholders})",
                self.created_report_ids,
            )
            self.connection.execute(
                f"DELETE FROM reports WHERE id IN ({placeholders})",
                self.created_report_ids,
            )
            self.connection.execute("PRAGMA foreign_keys = ON")
            self.connection.commit()
        self.connection.close()

    def test_01_damage_detected_report_bypasses_engineer_until_assigned(self):
        """Báo cáo có AI phát hiện hư hỏng đi thẳng đến Quản lý; ẩn với kỹ sư tự kiểm tra cho tới khi Quản lý phân công."""
        report_id = f"test-dmg-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)

        ai_result = AiDetectionResult(
            success=True,
            detections_count=1,
            detections=[{
                "class_id": 3,
                "damage_type": "D40",
                "class_name": "Ổ gà",
                "confidence": 0.91,
                "bbox": {"x1": 20.0, "y1": 20.0, "x2": 60.0, "y2": 60.0}
            }],
            message="AI phát hiện 1 ổ gà."
        )

        report = self.repository.create_report(
            report_id=report_id,
            user_id="citizen-01",
            image_path="test/pothole.jpg",
            latitude=10.762622,
            longitude=106.660172,
            gps_accuracy=3.0,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Ổ gà lớn trên đường",
            ai_status="success",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=ai_result,
            admin_approved_for_survey=0,
            created_at="2099-01-01T12:00:00Z",
            updated_at="2099-01-01T12:00:00Z",
        )

        self.assertEqual(report.ai_status, "success")

        # Admin nhìn thấy ngay không cần kỹ sư duyệt
        items_dmg, _ = self.repository.list_reports(has_damage_detected=True, limit=100)
        self.assertIn(report_id, [r.id for r in items_dmg])

        # Kỹ sư KHÔNG thấy trong available tự kiểm tra, KHÔNG xem được chi tiết, KHÔNG claim được
        eng_reports, _ = self.repository.list_engineer_reports(
            scope="available",
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=100,
        )
        self.assertNotIn(report_id, [r.id for r in eng_reports])
        self.assertIsNone(
            self.repository.get_engineer_report(report_id, engineer_id="eng-01", engineer_province="TP. Hồ Chí Minh")
        )
        self.assertIsNone(
            self.repository.claim_engineer_report(
                report_id,
                engineer_id="eng-01",
                engineer_province="TP. Hồ Chí Minh",
                updated_at="2099-01-01T12:05:00Z",
            )
        )

        # Quản lý giao cho kỹ sư -> kỹ sư thấy trong 'assigned' và claim được (chỉ đúng vùng)
        assigned = self.repository.assign_engineer(
            report_id,
            engineer_id="eng-01",
            actor_id="admin-master",
            updated_at="2099-01-01T12:10:00Z",
        )
        self.assertIsNotNone(assigned)
        assigned_list, _ = self.repository.list_engineer_reports(
            scope="assigned",
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=100,
        )
        self.assertIn(report_id, [r.id for r in assigned_list])
        wrong_prov_list, _ = self.repository.list_engineer_reports(
            scope="assigned",
            engineer_id="eng-01",
            engineer_province="Đồng Nai",
            limit=100,
        )
        self.assertNotIn(report_id, [r.id for r in wrong_prov_list])

        claimed = self.repository.claim_engineer_report(
            report_id,
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            updated_at="2099-01-01T12:12:00Z",
        )
        self.assertIsNotNone(claimed)

        # Reassign sang kỹ sư khác không bị 409/stale claim
        reassigned = self.repository.assign_engineer(
            report_id,
            engineer_id="eng-02",
            actor_id="admin-master",
            updated_at="2099-01-01T12:15:00Z",
        )
        self.assertIsNotNone(reassigned)
        self.assertEqual(reassigned.assigned_engineer_id, "eng-02")
        self.assertIsNone(reassigned.claimed_by_engineer_id)

    def test_02_no_damage_detected_self_check_within_province_and_terminal_exclusion(self):
        """Kỹ sư tự kiểm tra được báo cáo AI không phát hiện hư hỏng đúng vùng; báo cáo terminal bị loại."""
        report_id = f"test-nodmg-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)

        ai_result = AiDetectionResult(
            success=True,
            detections_count=0,
            detections=[],
            message="Không tìm thấy điểm hư hỏng."
        )

        report = self.repository.create_report(
            report_id=report_id,
            user_id="citizen-02",
            image_path="test/clean.jpg",
            latitude=10.762622,
            longitude=106.660172,
            gps_accuracy=4.0,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Mặt đường người dân gửi kiểm tra",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=ai_result,
            admin_approved_for_survey=0,
            created_at="2099-01-01T12:00:00Z",
            updated_at="2099-01-01T12:00:00Z",
        )

        self.assertEqual(report.ai_status, "no_damage_detected")

        # Kỹ sư cùng vùng thấy ngay trong available và radar nearby
        eng_same, _ = self.repository.list_engineer_reports(
            scope="available",
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=100,
        )
        self.assertIn(report_id, [r.id for r in eng_same])

        nearby_same = self.repository.list_nearby_reports(
            latitude=10.762622,
            longitude=106.660172,
            radius_meters=500.0,
            engineer_id="eng-01",
            province="TP. Hồ Chí Minh",
        )
        self.assertIn(report_id, [item.id for item in nearby_same])

        # Kỹ sư khác vùng KHÔNG thấy
        eng_other, _ = self.repository.list_engineer_reports(
            scope="available",
            engineer_id="eng-02",
            engineer_province="Đồng Nai",
            limit=100,
        )
        self.assertNotIn(report_id, [r.id for r in eng_other])
        self.assertIsNone(
            self.repository.get_engineer_report(report_id, engineer_id="eng-02", engineer_province="Đồng Nai")
        )

        # Báo cáo bị từ chối hoặc đã sửa chữa -> bị loại khỏi hàng đợi kỹ sư
        self.connection.execute("UPDATE reports SET status = 'rejected' WHERE id = ?", (report_id,))
        self.connection.commit()
        eng_after_reject, _ = self.repository.list_engineer_reports(
            scope="available",
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=100,
        )
        self.assertNotIn(report_id, [r.id for r in eng_after_reject])
        self.assertIsNone(
            self.repository.claim_engineer_report(
                report_id,
                engineer_id="eng-01",
                engineer_province="TP. Hồ Chí Minh",
                updated_at="2099-01-01T12:20:00Z",
            )
        )

    def test_03_router_report_detail_ownership_and_terminal_revoke_guards(self):
        """GET /reports/{id} chặn xem chéo của reporter & báo cáo AI chưa giao của kỹ sư; thu hồi trên terminal trả 409."""
        report_id = f"test-guard-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)

        ai_result = AiDetectionResult(
            success=True,
            detections_count=1,
            detections=[{
                "class_id": 3,
                "damage_type": "D40",
                "class_name": "Ổ gà",
                "confidence": 0.9,
                "bbox": {"x1": 10.0, "y1": 10.0, "x2": 50.0, "y2": 50.0},
            }],
            message="AI phát hiện 1 ổ gà.",
        )

        self.repository.create_report(
            report_id=report_id,
            user_id="citizen-owner",
            image_path="test/guard.jpg",
            latitude=10.762622,
            longitude=106.660172,
            gps_accuracy=3.5,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Kiểm tra quyền xem chi tiết",
            ai_status="success",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=ai_result,
            admin_approved_for_survey=0,
            created_at="2099-01-01T12:00:00Z",
            updated_at="2099-01-01T12:00:00Z",
        )

        owner_user = AuthUser(
            id="citizen-owner",
            fullName="Chủ sở hữu",
            email="owner@roadgis.local",
            role="reporter",
        )
        other_reporter = AuthUser(
            id="citizen-other",
            fullName="Người khác",
            email="other@roadgis.local",
            role="reporter",
        )
        eng_hcm = AuthUser(
            id="eng-01",
            fullName="Kỹ sư HCM",
            email="eng.hcm@roadgis.local",
            role="field_engineer",
            managedProvince="TP. Hồ Chí Minh",
            managed_province="TP. Hồ Chí Minh",
        )
        eng_dn = AuthUser(
            id="eng-02",
            fullName="Kỹ sư Đồng Nai",
            email="eng.dn@roadgis.local",
            role="field_engineer",
            managedProvince="Đồng Nai",
            managed_province="Đồng Nai",
        )
        admin_user = AuthUser(
            id="admin-01",
            fullName="Admin",
            email="admin@roadgis.local",
            role="admin",
        )

        active_user: list[AuthUser] = [owner_user]
        app.dependency_overrides[get_current_user] = lambda: active_user[0]
        app.dependency_overrides[get_engineer_user] = lambda: active_user[0]
        app.dependency_overrides[get_admin_user] = lambda: admin_user
        client = TestClient(app)

        try:
            # 1. Reporter chủ sở hữu -> 200; reporter khác -> 403
            self.assertEqual(client.get(f"/api/reports/{report_id}").status_code, 200)
            active_user[0] = other_reporter
            self.assertEqual(client.get(f"/api/reports/{report_id}").status_code, 403)

            # 2. Kỹ sư chưa được phân công báo cáo có AI hư hỏng -> 403 ở /api/reports/{id}
            active_user[0] = eng_hcm
            self.assertEqual(client.get(f"/api/reports/{report_id}").status_code, 403)

            # 3. Sau khi gán cho eng-01 -> eng-01 xem được (200); eng Đồng Nai vẫn 403
            self.repository.assign_engineer(
                report_id,
                engineer_id="eng-01",
                actor_id="admin-01",
                updated_at="2099-01-01T12:05:00Z",
            )
            self.assertEqual(client.get(f"/api/reports/{report_id}").status_code, 200)
            active_user[0] = eng_dn
            self.assertEqual(client.get(f"/api/reports/{report_id}").status_code, 403)

            # 4. Chặn thu hồi trên báo cáo terminal (rejected) -> 409
            self.connection.execute("UPDATE reports SET status = 'rejected' WHERE id = ?", (report_id,))
            self.connection.commit()
            self.assertEqual(client.patch(f"/api/admin/reports/{report_id}/revoke-engineer").status_code, 409)
            self.assertEqual(client.post(f"/api/admin/reports/{report_id}/approve-for-survey").status_code, 409)
        finally:
            app.dependency_overrides.clear()

    def test_05_community_gis_detail_and_reassignment_history(self):
        """Kiểm tra chi tiết cộng đồng /api/gis/reports/{id}, check-in self_claim, reset khi gán lại và lịch sử thu hồi."""
        community_id = f"test-comm-{uuid4().hex[:8]}"
        rejected_id = f"test-rej-{uuid4().hex[:8]}"
        self.created_report_ids.extend([community_id, rejected_id])

        empty_ai = AiDetectionResult(
            success=True,
            detections_count=0,
            detections=[],
            message="Không phát hiện hư hỏng.",
        )
        self.repository.create_report(
            report_id=community_id,
            user_id="citizen-01",
            image_path="test/nodmg.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=3.0,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Mặt đường sụt nhẹ",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=empty_ai,
            admin_approved_for_survey=0,
            created_at="2099-01-02T10:00:00Z",
            updated_at="2099-01-02T10:00:00Z",
        )
        self.repository.create_report(
            report_id=rejected_id,
            user_id="citizen-01",
            image_path="test/rej.jpg",
            latitude=10.771,
            longitude=106.701,
            gps_accuracy=3.0,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Spam",
            ai_status="no_damage_detected",
            status="rejected",
            province="TP. Hồ Chí Minh",
            ai_result=empty_ai,
            admin_approved_for_survey=0,
            created_at="2099-01-02T10:05:00Z",
            updated_at="2099-01-02T10:05:00Z",
        )

        other_reporter = AuthUser(
            id="citizen-02",
            fullName="Citizen Two",
            email="c2@roadgis.local",
            role="reporter",
        )
        app.dependency_overrides[get_current_user] = lambda: other_reporter
        client = TestClient(app)
        try:
            # Người dân khác bị chặn ở /api/reports/{id}, nhưng xem được điểm cộng đồng ở /api/gis/reports/{id} (không lộ user_id)
            self.assertEqual(client.get(f"/api/reports/{community_id}").status_code, 403)
            comm_res = client.get(f"/api/gis/reports/{community_id}")
            self.assertEqual(comm_res.status_code, 200, comm_res.text)
            comm_body = comm_res.json()
            self.assertEqual(comm_body["id"], community_id)
            self.assertNotIn("user_id", comm_body)
            self.assertNotIn("admin_note", comm_body)

            # Điểm rejected ẩn hoàn toàn trên /api/gis/reports/{id} và /api/gis/search đối với người dân
            self.assertEqual(client.get(f"/api/gis/reports/{rejected_id}").status_code, 404)
            search_res = client.get("/api/gis/search", params={"limit": 100})
            self.assertEqual(search_res.status_code, 200)
            search_ids = [f["properties"]["id"] for f in search_res.json().get("features", [])]
            self.assertNotIn(rejected_id, search_ids)
        finally:
            app.dependency_overrides.clear()

        # Check-in trực tiếp điểm no_damage chưa claim -> claim_source = 'self_claim'
        checked_in = self.repository.check_in_engineer_report(
            community_id,
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=4.0,
            source="gps",
            updated_at="2099-01-02T10:10:00Z",
        )
        self.assertIsNotNone(checked_in)
        assert checked_in is not None
        self.assertEqual(checked_in.claim_source, "self_claim")

        # Gán lại sang kỹ sư eng-03 -> reset field_checked_in_at; sau khi eng-03 nhận việc thì check-in được
        reassigned = self.repository.assign_engineer(
            community_id,
            engineer_id="eng-03",
            actor_id="admin-01",
            updated_at="2099-01-02T10:20:00Z",
        )
        self.assertIsNotNone(reassigned)
        assert reassigned is not None
        self.assertIsNone(reassigned.field_checked_in_at)
        self.assertTrue(reassigned.can_claim)

        claimed_by_eng3 = self.repository.claim_engineer_report(
            community_id,
            engineer_id="eng-03",
            engineer_province="TP. Hồ Chí Minh",
            updated_at="2099-01-02T10:22:00Z",
        )
        self.assertIsNotNone(claimed_by_eng3)
        assert claimed_by_eng3 is not None
        self.assertTrue(claimed_by_eng3.can_check_in)

        # Thu hồi -> eng-03 vẫn thấy trong scope=history (revoked) và mở được chi tiết history
        self.repository.revoke_engineer(
            community_id,
            actor_id="admin-01",
            updated_at="2099-01-02T10:30:00Z",
        )
        history_items, _ = self.repository.list_engineer_reports(
            scope="history",
            engineer_id="eng-03",
            engineer_province="TP. Hồ Chí Minh",
            limit=50,
        )
        revoked_item = next((item for item in history_items if item.id == community_id), None)
        self.assertIsNotNone(revoked_item)
        assert revoked_item is not None
        self.assertEqual(revoked_item.history_bucket, "revoked")

    def test_06_revoke_clears_checkin_so_reclaim_can_checkin_and_release(self):
        """Thu hồi kỹ sư sau khi check-in phải xóa dữ liệu check-in/khảo sát để lần nhận việc mới thao tác bình thường."""
        report_id = f"test-rev-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)

        self.repository.create_report(
            report_id=report_id,
            user_id="citizen-01",
            image_path="test/nodamage.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=4.0,
            location_source="camera_exif",
            location_recorded_at="2026-10-27T12:00:00Z",
            note="Kiểm tra sau thu hồi",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(
                success=True,
                detections_count=0,
                detections=[],
                message="Không phát hiện",
            ),
            admin_approved_for_survey=0,
            created_at="2099-01-03T10:00:00Z",
            updated_at="2099-01-03T10:00:00Z",
        )

        self.repository.check_in_engineer_report(
            report_id,
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=4.0,
            source="gps",
            updated_at="2099-01-03T10:05:00Z",
        )

        self.repository.revoke_engineer(
            report_id,
            actor_id="admin-01",
            updated_at="2099-01-03T10:10:00Z",
        )

        reclaimed = self.repository.claim_engineer_report(
            report_id,
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
            updated_at="2099-01-03T10:15:00Z",
        )
        self.assertIsNotNone(reclaimed)
        assert reclaimed is not None
        self.assertIsNone(reclaimed.field_checked_in_at)
        self.assertTrue(reclaimed.can_check_in)
        self.assertTrue(reclaimed.can_release_claim)

    def test_07_legacy_field_status_in_progress_and_surveyed_normalization(self):
        """Bản ghi legacy mang field_status='in_progress' / 'surveyed' và claim_status='claimed' phải lọc đúng tab và chuẩn hóa cờ thao tác."""
        in_prog_id = f"test-leg-ip-{uuid4().hex[:8]}"
        surveyed_id = f"test-leg-sv-{uuid4().hex[:8]}"
        self.created_report_ids.extend([in_prog_id, surveyed_id])

        ai_result = AiDetectionResult(
            success=True,
            detections_count=1,
            detections=[{
                "class_id": 3,
                "damage_type": "D40",
                "class_name": "Ổ gà",
                "confidence": 0.9,
                "bbox": {"x1": 10.0, "y1": 10.0, "x2": 50.0, "y2": 50.0},
            }],
            message="AI phát hiện 1 ổ gà.",
        )

        for rid in (in_prog_id, surveyed_id):
            self.repository.create_report(
                report_id=rid,
                user_id="citizen-01",
                image_path="test/pothole.jpg",
                latitude=10.98,
                longitude=106.68,
                gps_accuracy=5.0,
                location_source="camera_gps",
                location_recorded_at="2026-10-20T10:00:00Z",
                note="Legacy seed test",
                ai_status="success",
                status="processing",
                province="TP. Hồ Chí Minh",
                ai_result=ai_result,
                admin_approved_for_survey=1,
                created_at="2099-01-04T10:00:00Z",
                updated_at="2099-01-04T10:00:00Z",
            )

        self.connection.execute(
            """
            UPDATE reports
            SET assigned_engineer_id = ?, claimed_by_engineer_id = ?, claim_status = 'claimed', field_status = 'in_progress'
            WHERE id = ?
            """,
            ("eng-leg-01", "eng-leg-01", in_prog_id),
        )
        self.connection.execute(
            """
            UPDATE reports
            SET assigned_engineer_id = ?, claimed_by_engineer_id = ?, claim_status = 'claimed', field_status = 'surveyed',
                survey_completed_at = '2099-01-04T12:00:00Z'
            WHERE id = ?
            """,
            ("eng-leg-01", "eng-leg-01", surveyed_id),
        )
        self.connection.commit()

        assigned_items, _ = self.repository.list_engineer_reports(
            scope="assigned",
            engineer_id="eng-leg-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=50,
        )
        assigned_ids = {item.id for item in assigned_items}
        self.assertNotIn(in_prog_id, assigned_ids)
        self.assertNotIn(surveyed_id, assigned_ids)

        in_prog_items, _ = self.repository.list_engineer_reports(
            scope="in_progress",
            engineer_id="eng-leg-01",
            engineer_province="TP. Hồ Chí Minh",
            limit=50,
        )
        in_prog_ids = {item.id for item in in_prog_items}
        self.assertIn(in_prog_id, in_prog_ids)
        self.assertNotIn(surveyed_id, in_prog_ids)

        in_prog_detail = self.repository.get_engineer_report(
            in_prog_id, engineer_id="eng-leg-01", engineer_province="TP. Hồ Chí Minh"
        )
        surveyed_detail = self.repository.get_engineer_report(
            surveyed_id, engineer_id="eng-leg-01", engineer_province="TP. Hồ Chí Minh"
        )
        assert in_prog_detail is not None and surveyed_detail is not None
        self.assertEqual(in_prog_detail.field_status, "inspection_in_progress")
        self.assertEqual(surveyed_detail.field_status, "survey_completed")
        self.assertFalse(surveyed_detail.can_check_in)
        self.assertFalse(surveyed_detail.can_claim)

    def test_08_assign_revoke_and_status_update_emit_notifications(self):
        """Phân công/thu hồi kỹ sư và cập nhật trạng thái báo cáo phải tạo bản ghi user_notifications."""
        report_id = f"test-notif-{uuid4().hex[:8]}"
        eng_id = f"eng-notif-{uuid4().hex[:8]}"
        citizen_id = f"cit-notif-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)

        self.connection.execute(
            """
            INSERT INTO users (id, full_name, email, password_hash, role, managed_province, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'field_engineer', 'TP. Hồ Chí Minh', 1, '2099-01-05T08:00:00Z', '2099-01-05T08:00:00Z')
            """,
            (eng_id, "Kỹ sư Thông báo", f"{eng_id}@roadgis.local", "hash"),
        )
        self.connection.execute(
            """
            INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'reporter', 1, '2099-01-05T08:00:00Z', '2099-01-05T08:00:00Z')
            """,
            (citizen_id, "Người dân Thông báo", f"{citizen_id}@roadgis.local", "hash"),
        )
        self.connection.commit()

        try:
            self.repository.create_report(
                report_id=report_id,
                user_id=citizen_id,
                image_path="test/pothole.jpg",
                latitude=10.77,
                longitude=106.70,
                gps_accuracy=4.0,
                location_source="camera_gps",
                location_recorded_at="2099-01-05T08:00:00Z",
                note="Test notification",
                ai_status="success",
                status="pending",
                province="TP. Hồ Chí Minh",
                ai_result=AiDetectionResult(
                    success=True,
                    detections_count=1,
                    detections=[{"class_id": 3, "damage_type": "D40", "class_name": "Ổ gà", "confidence": 0.9, "bbox": {"x1": 1, "y1": 1, "x2": 10, "y2": 10}}],
                    message="Phát hiện ổ gà",
                ),
                admin_approved_for_survey=0,
                created_at="2099-01-05T08:00:00Z",
                updated_at="2099-01-05T08:00:00Z",
            )

            admin_user = AuthUser(id="admin-01", fullName="Admin", email="admin@roadgis.local", role="system_admin")
            eng_user = AuthUser(id=eng_id, fullName="KS", email=f"{eng_id}@roadgis.local", role="field_engineer", managedProvince="TP. Hồ Chí Minh")
            cit_user = AuthUser(id=citizen_id, fullName="Citizen", email=f"{citizen_id}@roadgis.local", role="reporter")

            client = TestClient(app)
            app.dependency_overrides[get_admin_user] = lambda: admin_user
            try:
                res_assign = client.patch(f"/api/admin/reports/{report_id}/assign-engineer", json={"engineer_id": eng_id})
                self.assertEqual(res_assign.status_code, 200)
                res_revoke = client.patch(f"/api/admin/reports/{report_id}/revoke-engineer")
                self.assertEqual(res_revoke.status_code, 200)
                res_status = client.patch(f"/api/admin/reports/{report_id}/status", json={"status": "processing", "admin_note": "Đang xử lý"})
                self.assertEqual(res_status.status_code, 200)
            finally:
                app.dependency_overrides.clear()

            app.dependency_overrides[get_current_user] = lambda: eng_user
            try:
                eng_notifs = client.get("/api/notifications").json()
                notif_types = [item["notification_type"] for item in eng_notifs.get("items", [])]
                self.assertIn("engineer_assigned", notif_types)
                self.assertIn("engineer_revoked", notif_types)
            finally:
                app.dependency_overrides.clear()

            app.dependency_overrides[get_current_user] = lambda: cit_user
            try:
                cit_notifs = client.get("/api/notifications").json()
                cit_types = [item["notification_type"] for item in cit_notifs.get("items", [])]
                self.assertIn("report_status_updated", cit_types)
            finally:
                app.dependency_overrides.clear()
        finally:
            self.connection.execute("DELETE FROM user_notifications WHERE user_id IN (?, ?)", (eng_id, citizen_id))
            self.connection.execute("DELETE FROM users WHERE id IN (?, ?)", (eng_id, citizen_id))
            self.connection.commit()

    def test_09_engineer_attachment_upload_validation(self):
        """Upload ảnh bổ sung Kỹ sư phải chặn file rỗng, sai định dạng và quá dung lượng."""
        from app.config import get_settings

        report_id = f"test-att-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)
        self.repository.create_report(
            report_id=report_id,
            user_id="citizen-01",
            image_path="test/nodamage.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=4.0,
            location_source="camera_gps",
            location_recorded_at="2099-01-06T08:00:00Z",
            note="Attachment validation",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            admin_approved_for_survey=0,
            created_at="2099-01-06T08:00:00Z",
            updated_at="2099-01-06T08:00:00Z",
        )

        eng_user = AuthUser(
            id="eng-att-01",
            fullName="KS Attachment",
            email="eng.att@roadgis.local",
            role="field_engineer",
            managedProvince="TP. Hồ Chí Minh",
        )
        client = TestClient(app)
        app.dependency_overrides[get_engineer_user] = lambda: eng_user
        uploaded_paths = []
        try:
            # 0. Chưa nhận kiểm tra điểm -> phải bị chặn 409
            res_unclaimed = client.post(
                f"/api/engineer/reports/{report_id}/survey-attachments",
                files={"files": ("empty.jpg", b"", "image/jpeg")},
            )
            self.assertEqual(res_unclaimed.status_code, 409)

            # Nhận kiểm tra trước khi tải ảnh khảo sát
            res_claim = client.post(f"/api/engineer/reports/{report_id}/claim")
            self.assertEqual(res_claim.status_code, 200)

            # 1. File rỗng -> 400
            res_empty = client.post(
                f"/api/engineer/reports/{report_id}/survey-attachments",
                files={"files": ("empty.jpg", b"", "image/jpeg")},
            )
            self.assertEqual(res_empty.status_code, 400)

            # 2. Sai định dạng -> 400
            res_bad_ext = client.post(
                f"/api/engineer/reports/{report_id}/survey-attachments",
                files={"files": ("malware.exe", b"MZ123", "application/octet-stream")},
            )
            self.assertEqual(res_bad_ext.status_code, 400)

            # 3. Quá dung lượng -> 413
            oversized_bytes = b"a" * (get_settings().max_upload_size_bytes + 10)
            res_big = client.post(
                f"/api/engineer/reports/{report_id}/survey-attachments",
                files={"files": ("huge.jpg", oversized_bytes, "image/jpeg")},
            )
            self.assertEqual(res_big.status_code, 413)

            # 4. Ảnh hợp lệ -> 200
            from io import BytesIO
            from PIL import Image

            buf = BytesIO()
            Image.new("RGB", (16, 16), color=(120, 120, 120)).save(buf, format="JPEG")
            res_ok = client.post(
                f"/api/engineer/reports/{report_id}/survey-attachments",
                files={"files": ("valid.jpg", buf.getvalue(), "image/jpeg")},
            )
            self.assertEqual(res_ok.status_code, 200)
            items = res_ok.json().get("items", [])
            self.assertEqual(len(items), 1)
            file_url = items[0]["file_url"]
            rel = file_url.split("/uploads/")[-1]
            uploaded_paths.append(get_settings().resolved_upload_dir.parent / rel)
        finally:
            app.dependency_overrides.clear()
            for p in uploaded_paths:
                if p.exists():
                    p.unlink()

    def test_10_corrupted_detections_json_and_geocode_background_safe(self):
        """detections_json hỏng/None và background geocoding lỗi không được làm sập 500."""
        import asyncio
        from unittest.mock import patch
        from app.config import get_settings
        from app.modules.reports.repository_constants import parse_detections_json
        from app.modules.reports.service import geocode_report_background

        # Kiểm tra helper parse_detections_json khi JSON hỏng / None / không phải dict
        self.assertEqual(parse_detections_json(None)["detections_count"], 0)
        self.assertEqual(parse_detections_json("{not-valid-json")["detections_count"], 0)
        self.assertEqual(parse_detections_json("[]")["detections_count"], 0)

        report_id = f"test-badjson-{uuid4().hex[:8]}"
        self.created_report_ids.append(report_id)
        self.repository.create_report(
            report_id=report_id,
            user_id="citizen-01",
            image_path="test/bad.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=4.0,
            location_source="camera_gps",
            location_recorded_at="2099-01-07T08:00:00Z",
            note="Corrupt JSON",
            ai_status="manual_review_required",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            admin_approved_for_survey=0,
            created_at="2099-01-07T08:00:00Z",
            updated_at="2099-01-07T08:00:00Z",
        )
        self.connection.execute(
            "UPDATE reports SET detections_json = ? WHERE id = ?",
            ("null", report_id),
        )
        self.connection.commit()

        rep = self.repository.get_report(report_id, include_admin_fields=True)
        self.assertIsNotNone(rep)
        eng_rep = self.repository.get_engineer_report(
            report_id,
            engineer_id="eng-01",
            engineer_province="TP. Hồ Chí Minh",
        )
        self.assertIsNotNone(eng_rep)
        dashboard = self.repository.get_admin_dashboard(province="TP. Hồ Chí Minh")
        self.assertGreaterEqual(dashboard.total_reports, 1)

        with patch(
            "app.modules.reports.service.ReverseGeocodingService.reverse_geocode",
            side_effect=RuntimeError("simulated geocoder crash"),
        ):
            fallback = asyncio.run(
                geocode_report_background(report_id, 10.77, 106.70, get_settings())
            )
            self.assertEqual(fallback.source, "fallback")

    def test_11_ai_status_no_damage_includes_zero_detection_success(self):
        """Lọc ai_status='no_damage_detected' phải bao gồm cả bản ghi ai_status='success' nhưng detections_count=0."""
        zero_succ_id = f"test-zsucc-{uuid4().hex[:8]}"
        self.created_report_ids.append(zero_succ_id)
        self.repository.create_report(
            report_id=zero_succ_id,
            user_id="citizen-01",
            image_path="test/zero.jpg",
            latitude=10.78,
            longitude=106.71,
            gps_accuracy=5.0,
            location_source="camera_gps",
            location_recorded_at="2099-01-08T08:00:00Z",
            note="Zero detection success",
            ai_status="success",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            admin_approved_for_survey=0,
            created_at="2099-01-08T08:00:00Z",
            updated_at="2099-01-08T08:00:00Z",
        )

        no_dmg_items, _ = self.repository.list_reports(ai_status="no_damage_detected", limit=100)
        self.assertIn(zero_succ_id, {item.id for item in no_dmg_items})

        succ_items, _ = self.repository.list_reports(ai_status="success", limit=100)
        self.assertNotIn(zero_succ_id, {item.id for item in succ_items})

    def test_12_admin_read_expires_stale_claims_and_disk_preview_cache_persists(self):
        """Admin GET phải tự nhả claim quá hạn và preview cache đọc được qua disk giữa các worker."""
        from datetime import datetime, timedelta, timezone
        from app.modules.reports.ai_client import AiServiceClient
        from app.modules.reports.service import ReportService

        rep_id = f"test-stale-admin-{uuid4().hex[:8]}"
        self.created_report_ids.append(rep_id)
        self.repository.create_report(
            report_id=rep_id,
            user_id="citizen-01",
            image_path="test/stale.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=5.0,
            location_source="camera_gps",
            location_recorded_at="2099-01-09T08:00:00Z",
            note="Stale claim test",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            admin_approved_for_survey=0,
            created_at="2099-01-09T08:00:00Z",
            updated_at="2099-01-09T08:00:00Z",
        )
        past_expiry_z = (datetime.now(timezone.utc) - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.connection.execute(
            """
            UPDATE reports
            SET claimed_by_engineer_id = ?,
                claimed_at = ?,
                claim_expires_at = ?,
                claim_status = 'active',
                field_status = 'claimed_by_engineer'
            WHERE id = ?
            """,
            ("eng-01", past_expiry_z, past_expiry_z, rep_id),
        )
        self.connection.commit()

        admin_view = self.repository.get_report(rep_id, include_admin_fields=True)
        self.assertIsNotNone(admin_view)
        self.assertIsNone(admin_view.claimed_by_engineer_id)
        self.assertEqual(admin_view.claim_status, "expired")
        self.assertEqual(admin_view.field_status, "available_for_inspection")

        # Cross-worker disk preview cache check
        settings = self.repository.settings
        svc1 = ReportService(settings=settings, repository=self.repository, ai_client=AiServiceClient(settings))
        svc2 = ReportService(settings=settings, repository=self.repository, ai_client=AiServiceClient(settings))
        token = f"tok-{uuid4().hex}"
        sample_result = AiDetectionResult(success=True, detections_count=1, detections=[], message="Cached OK")
        svc1._store_cached_preview(preview_token=token, image_hash="abc123", result=sample_result)
        self.assertFalse((settings.resolved_upload_dir.parent / ".ai_preview_cache" / f"{token}.json").exists())
        self.assertTrue((svc1._preview_cache_dir() / f"{token}.json").exists())
        svc2._preview_cache.clear()
        recovered = svc2._consume_cached_preview(preview_token=token, image_hash="abc123")
        self.assertIsNotNone(recovered)
        self.assertEqual(recovered.message, "Cached OK")
        self.assertIsNone(svc2._consume_cached_preview(preview_token=token, image_hash="abc123"))

    def test_13_upload_cleanup_on_failure_leaves_no_orphan_files(self):
        """Lỗi DB khi tạo report hoặc file lỗi trong batch upload kỹ sư phải xóa ảnh tạm đã ghi."""
        import asyncio
        import io
        from unittest.mock import AsyncMock, patch
        from fastapi import UploadFile
        from fastapi.testclient import TestClient
        from PIL import Image
        from app.main import app
        from app.modules.auth.dependencies import get_engineer_user
        from app.modules.auth.schemas import AuthUser
        from app.modules.reports.ai_client import AiServiceClient
        from app.modules.reports.service import ReportService

        citizen = AuthUser(
            id="citizen-01",
            fullName="Citizen 01",
            email="citizen01@roadgis.local",
            role="reporter",
            phone="0900000010",
        )
        settings = self.repository.settings
        svc = ReportService(settings=settings, repository=self.repository, ai_client=AiServiceClient(settings))
        img_buf = io.BytesIO()
        Image.new("RGB", (32, 32), color=(80, 90, 100)).save(img_buf, format="JPEG")
        jpeg_bytes = img_buf.getvalue()

        upload = UploadFile(
            filename="orphan-check.jpg",
            file=io.BytesIO(jpeg_bytes),
            headers={"content-type": "image/jpeg"},
        )
        before_files = set(settings.resolved_upload_dir.rglob("*"))
        with patch.object(self.repository, "create_report", side_effect=RuntimeError("db fail")), patch.object(
            svc.ai_client,
            "detect_road_damage",
            new=AsyncMock(return_value=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK")),
        ):
            with self.assertRaises(RuntimeError):
                asyncio.run(
                    svc.create_report(
                        current_user=citizen,
                        image=upload,
                        latitude=10.77,
                        longitude=106.70,
                        gps_accuracy=5.0,
                        location_source="camera_gps",
                        location_recorded_at=None,
                        note="test",
                        preview_token=None,
                    )
                )
        after_files = set(settings.resolved_upload_dir.rglob("*"))
        self.assertEqual(before_files, after_files)

        # Batch engineer attachment: file #1 valid JPEG, file #2 invalid payload -> file #1 deleted from disk
        rep_id = f"test-attach-cleanup-{uuid4().hex[:8]}"
        self.created_report_ids.append(rep_id)
        self.repository.create_report(
            report_id=rep_id,
            user_id="citizen-01",
            image_path="test/attach-clean.jpg",
            latitude=10.77,
            longitude=106.70,
            gps_accuracy=5.0,
            location_source="camera_gps",
            location_recorded_at="2099-01-10T08:00:00Z",
            note="Cleanup test",
            ai_status="no_damage_detected",
            status="pending",
            province="TP. Hồ Chí Minh",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            admin_approved_for_survey=0,
            created_at="2099-01-10T08:00:00Z",
            updated_at="2099-01-10T08:00:00Z",
        )
        eng_user = AuthUser(
            id="eng-cleanup-01",
            fullName="KS Cleanup",
            email="eng.cleanup@roadgis.local",
            role="field_engineer",
            managedProvince="TP. Hồ Chí Minh",
        )
        self.repository.claim_engineer_report(
            rep_id,
            engineer_id=eng_user.id,
            engineer_province="TP. Hồ Chí Minh",
            updated_at="2099-01-10T08:05:00Z",
        )

        survey_dir = settings.resolved_upload_dir.parent / "engineer-survey"
        before_survey = set(survey_dir.glob("*")) if survey_dir.exists() else set()
        app.dependency_overrides[get_engineer_user] = lambda: eng_user
        client = TestClient(app)
        try:
            res = client.post(
                f"/api/engineer/reports/{rep_id}/survey-attachments",
                files=[
                    ("files", ("good.jpg", jpeg_bytes, "image/jpeg")),
                    ("files", ("bad.exe", b"MZ-not-an-image", "application/octet-stream")),
                ],
            )
            self.assertEqual(res.status_code, 400, res.text)
        finally:
            app.dependency_overrides.clear()

        after_survey = set(survey_dir.glob("*")) if survey_dir.exists() else set()
        self.assertEqual(before_survey, after_survey)
        timeline_after = self.repository.list_engineer_timeline(rep_id)
        attachment_actions = [a for a in timeline_after if a.action_type == "upload_attachment"]
        self.assertEqual(attachment_actions, [])


if __name__ == "__main__":
    unittest.main()
