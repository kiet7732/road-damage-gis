import unittest

from app.modules.reports.priority_calculator import compute_priority_assessment
from app.modules.reports.schemas import (
    AdminReportResponse,
    AiDetectionResult,
    AiPreviewDetectionResult,
    BoundingBox,
    DamageDetection,
    ReporterReportResponse,
)


def _make_detection(
    damage_type: str,
    confidence: float,
    *,
    x1: float = 100.0,
    y1: float = 100.0,
    x2: float = 200.0,
    y2: float = 200.0,
) -> DamageDetection:
    return DamageDetection(
        damage_type=damage_type,
        class_name=damage_type,
        confidence=confidence,
        bbox=BoundingBox(x1=x1, y1=y1, x2=x2, y2=y2),
    )


class TestPriorityCalculator(unittest.TestCase):
    def test_pothole_and_alligator_combo_reaches_level_1(self) -> None:
        # Tổ hợp phá hoại kết cấu D40 (ổ gà) + D20 (nứt da cá sấu) rõ nét -> Cấp 1 (Khẩn cấp)
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=2,
            detections=[
                _make_detection("D40", 0.66, x1=200, y1=200, x2=400, y2=400),  # 4% area
                _make_detection("D20", 0.52, x1=100, y1=500, x2=500, y2=800),  # 12% area
            ],
            message="OK",
        )
        assessment = compute_priority_assessment(ai_result)
        self.assertGreaterEqual(assessment.score_percent, 75.0)
        self.assertLessEqual(assessment.score_percent, 100.0)
        self.assertEqual(assessment.level_code, "level_1")
        self.assertEqual(assessment.level_number, 1)
        self.assertEqual(assessment.level_label, "Cấp 1 – Cực kỳ nghiêm trọng")
        self.assertEqual(assessment.top_detections[0].damage_type, "D40")

    def test_large_single_pothole_reaches_level_2(self) -> None:
        # 1 ổ gà lớn rõ nét (chiếm ~11% khung hình, giống ảnh thực tế có cọc tiêu) -> Cấp 2
        ai_result = AiDetectionResult(
            success=True,
            image_width=1600,
            image_height=1200,
            detections_count=1,
            detections=[
                _make_detection("D40", 0.80, x1=400, y1=400, x2=900, y2=820),  # ~10.9% area
            ],
            message="OK",
        )
        assessment = compute_priority_assessment(ai_result)
        self.assertGreaterEqual(assessment.score_percent, 55.0)
        self.assertLess(assessment.score_percent, 75.0)
        self.assertEqual(assessment.level_code, "level_2")
        self.assertEqual(assessment.level_label, "Cấp 2 – Nghiêm trọng")

    def test_distant_single_pothole_is_level_3(self) -> None:
        # 1 ổ gà chụp từ xa (area nhỏ ~2.5%, conf ~60%) -> Cấp 3 – Cần khắc phục (không bị đẩy xuống Cấp 4)
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=1,
            detections=[
                _make_detection("D40", 0.60, x1=400, y1=400, x2=560, y2=555),
            ],
            message="OK",
        )
        assessment = compute_priority_assessment(ai_result)
        self.assertGreaterEqual(assessment.score_percent, 35.0)
        self.assertLess(assessment.score_percent, 55.0)
        self.assertEqual(assessment.level_code, "level_3")
        self.assertEqual(assessment.level_label, "Cấp 3 – Cần khắc phục")

    def test_closeup_longitudinal_crack_stays_level_4(self) -> None:
        # Chụp cận sát 1 vết nứt dọc D00 (area 20%, conf 75%) vẫn giữ Cấp 4, không bị thổi phồng do góc chụp gần
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=1,
            detections=[
                _make_detection("D00", 0.75, x1=300, y1=100, x2=550, y2=900),  # 20% area
            ],
            message="OK",
        )
        assessment = compute_priority_assessment(ai_result)
        self.assertLess(assessment.score_percent, 35.0)
        self.assertEqual(assessment.level_code, "level_4")
        self.assertEqual(assessment.level_label, "Cấp 4 – Hư hỏng nhẹ")

    def test_verified_damage_fallback_when_ai_has_no_detections(self) -> None:
        # Báo cáo AI không phát hiện (0 box) nhưng Admin xác minh thủ công là D40 -> level_code AI vẫn unrated, effective Cấp 3
        ai_result = AiDetectionResult(
            success=True,
            detections_count=0,
            detections=[],
            message="Không phát hiện",
        )
        assessment = compute_priority_assessment(ai_result, verified_damage_type="D40")
        self.assertEqual(assessment.level_code, "unrated")
        self.assertEqual(assessment.effective_level_code, "level_3")
        self.assertEqual(assessment.score_percent, 45.0)
        self.assertFalse(assessment.is_field_verified)

        # Nếu Kỹ sư đã khảo sát chọn cả field_verified_damage_type=D40 lẫn field_priority=level_4
        # -> AI vẫn unrated (không giả mạo AI chấm Cấp 3), effective là Cấp 4
        field_only = compute_priority_assessment(
            ai_result,
            field_priority="level_4",
            verified_damage_type="D40",
        )
        self.assertEqual(field_only.level_code, "unrated")
        self.assertEqual(field_only.effective_level_code, "level_4")
        self.assertTrue(field_only.is_field_verified)
        self.assertIn("Cấp 4", field_only.citizen_summary)

    def test_admin_downgrade_d40_to_d00_reduces_priority_cleanly(self) -> None:
        # AI nhận nhầm vết nứt dọc thành ổ gà D40 (80%) -> Admin chỉnh xuống D00 -> tụt về Cấp 4
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=1,
            detections=[_make_detection("D40", 0.80, x1=300, y1=300, x2=600, y2=600)],
            message="OK",
        )
        downgraded = compute_priority_assessment(ai_result, verified_damage_type="D00")
        self.assertLess(downgraded.score_percent, 35.0)
        self.assertEqual(downgraded.effective_level_code, "level_4")
        self.assertEqual(downgraded.distinct_damage_types, ["D00"])

    def test_multibox_override_recomputes_order_area_and_combo_without_phantom_d40(self) -> None:
        # Ảnh có 2 hộp [D20 (55%), D40 (66%)] theo thứ tự thô -> Admin sửa nhãn chính D40 xuống D00
        # Không được giữ lại "D40" trong distinct_damage_types hay cộng oan +10đ tổ hợp D40+D20,
        # và D20 (34đ) phải tự đẩy lên làm vùng chính (trên D00 22.4đ).
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=2,
            detections=[
                _make_detection("D20", 0.55, x1=100, y1=100, x2=400, y2=400),  # 9% area
                _make_detection("D40", 0.66, x1=500, y1=500, x2=800, y2=800),  # 9% area
            ],
            message="OK",
        )
        assessment = compute_priority_assessment(ai_result, verified_damage_type="D00")
        self.assertNotIn("D40", assessment.distinct_damage_types)
        self.assertEqual(assessment.distinct_damage_types, ["D20", "D00"])
        self.assertEqual(assessment.top_detections[0].damage_type, "D20")
        self.assertEqual(assessment.top_detections[1].damage_type, "D00")
        self.assertLess(assessment.score_percent, 65.0)

    def test_field_priority_override(self) -> None:
        # AI chấm Cấp 4 (nứt dọc nhẹ), nhưng kỹ sư khảo sát thực địa xác nhận Cấp 1
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=1,
            detections=[_make_detection("D00", 0.35, x1=100, y1=100, x2=180, y2=250)],
            message="OK",
        )
        assessment = compute_priority_assessment(
            ai_result,
            field_priority="Cấp 1 – Cực kỳ nghiêm trọng",
        )
        self.assertEqual(assessment.level_code, "level_4")
        self.assertEqual(assessment.effective_level_code, "level_1")
        self.assertEqual(assessment.effective_level_label, "Cấp 1 – Cực kỳ nghiêm trọng")
        self.assertTrue(assessment.is_field_verified)
        self.assertIn("Cấp 1", assessment.citizen_summary)

    def test_schemas_auto_populate_priority_assessment(self) -> None:
        ai_result = AiDetectionResult(
            success=True,
            image_width=1000,
            image_height=1000,
            detections_count=2,
            detections=[
                _make_detection("D40", 0.85, x1=100, y1=100, x2=350, y2=350),
                _make_detection("D20", 0.72, x1=400, y1=400, x2=750, y2=750),
            ],
            message="OK",
        )
        preview = AiPreviewDetectionResult(**ai_result.model_dump(), preview_token="tok-1")
        self.assertIsNotNone(preview.priority_assessment)
        self.assertEqual(preview.priority_assessment.level_code, "level_1")

        report = ReporterReportResponse(
            id="rep-1",
            image_url="http://localhost/img.jpg",
            latitude=10.77,
            longitude=106.69,
            note="Test",
            ai_status="success",
            status="pending",
            ai_result=ai_result,
            created_at="2026-11-10T00:00:00Z",
            updated_at="2026-11-10T00:00:00Z",
        )
        self.assertIsNotNone(report.priority_assessment)
        self.assertEqual(report.priority_assessment.level_code, "level_1")
        self.assertLessEqual(report.priority_assessment.score_percent, 100.0)

        # ReporterReportResponse also respects field_priority when set
        reporter_with_field = ReporterReportResponse(
            id="rep-2",
            image_url="http://localhost/img.jpg",
            latitude=10.77,
            longitude=106.69,
            note="Test",
            ai_status="no_damage_detected",
            status="pending",
            field_priority="level_2",
            ai_result=AiDetectionResult(success=True, detections_count=0, detections=[], message="OK"),
            created_at="2026-11-10T00:00:00Z",
            updated_at="2026-11-10T00:00:00Z",
        )
        self.assertEqual(reporter_with_field.priority_assessment.effective_level_code, "level_2")
        self.assertTrue(reporter_with_field.priority_assessment.is_field_verified)


if __name__ == "__main__":
    unittest.main()
