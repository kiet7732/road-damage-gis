from __future__ import annotations

import unittest

from app.config import Settings
from app.schemas.detection import BoundingBox, DamageDetection
from app.services.detector import RoadDamageDetector


def _det(
    damage_type: str,
    conf: float,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
) -> DamageDetection:
    return DamageDetection(
        class_id=0,
        damage_type=damage_type,
        class_name=damage_type,
        confidence=conf,
        bbox=BoundingBox(x1=x1, y1=y1, x2=x2, y2=y2),
    )


class DetectorPostprocessTests(unittest.TestCase):
    def setUp(self) -> None:
        self.settings = Settings(
            AI_CONFIDENCE_THRESHOLD=0.20,
            AI_IOU_THRESHOLD=0.35,
            AI_AGNOSTIC_NMS=True,
            AI_CONTAINMENT_THRESHOLD=0.70,
            AI_MIN_BOX_AREA_RATIO=0.0008,
            AI_MAX_DETECTIONS=5,
        )
        self.detector = RoadDamageDetector(self.settings)

    def test_filters_low_confidence_and_tiny_noise_boxes(self) -> None:
        raw = [
            _det("D40", 0.61, 100, 100, 300, 300),  # valid (4% area)
            _det("D20", 0.14, 400, 400, 600, 600),  # below conf 0.20 -> drop
            _det("D40", 0.06, 700, 700, 750, 750),  # below conf 0.20 -> drop
            _det("D40", 0.45, 500, 500, 515, 515),  # 225px / 1_000_000 = 0.000225 < 0.0008 -> drop
            _det("D00", 0.50, 200, 200, 200, 300),  # degenerate zero-width box -> drop
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].damage_type, "D40")
        self.assertAlmostEqual(result[0].confidence, 0.61)

    def test_cross_class_iou_and_containment_nms(self) -> None:
        raw = [
            # Strong pothole box
            _det("D40", 0.62, 100, 100, 300, 300),
            # Overlapping different class (D20) on same region -> suppressed by agnostic IoU >= 0.35
            _det("D20", 0.41, 120, 110, 310, 290),
            # Smaller nested box inside D40 -> suppressed by containment >= 0.70
            _det("D10", 0.35, 140, 140, 210, 210),
            # Separate valid longitudinal crack elsewhere -> kept
            _det("D00", 0.31, 600, 200, 680, 550),
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual(len(result), 2)
        self.assertEqual([d.damage_type for d in result], ["D40", "D00"])

    def test_caps_results_at_max_detections_sorted_by_confidence(self) -> None:
        raw = [
            _det("D00", 0.22 + i * 0.05, i * 110, 100, i * 110 + 90, 220)
            for i in range(8)
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual(len(result), 5)
        confs = [d.confidence for d in result]
        self.assertEqual(confs, sorted(confs, reverse=True))
        self.assertAlmostEqual(confs[0], 0.57)


if __name__ == "__main__":
    unittest.main()
