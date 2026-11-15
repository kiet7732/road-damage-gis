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


if __name__ == "__main__":
    unittest.main()
