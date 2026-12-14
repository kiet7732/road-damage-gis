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

    def test_clamps_out_of_bounds_and_drops_nan_boxes(self) -> None:
        raw = [
            _det("D40", 0.55, -20.0, -10.0, 250.0, 1050.0),
            _det("D00", 0.60, float("nan"), 10.0, 100.0, 100.0),
            _det("D10", 0.50, 10.0, 10.0, float("inf"), 100.0),
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].bbox.x1, 0.0)
        self.assertEqual(result[0].bbox.y1, 0.0)
        self.assertEqual(result[0].bbox.y2, 1000.0)

    def test_preserves_clear_pothole_inside_large_alligator_crack(self) -> None:
        raw = [
            # Large alligator crack zone (400x400 = 160,000 px^2)
            _det("D20", 0.48, 100, 100, 500, 500),
            # Clear pothole inside the crack zone (120x120 = 14,400 px^2, conf 0.36 >= 0.30)
            _det("D40", 0.36, 220, 220, 340, 340),
            # Weak nested D40 (conf 0.22 < 0.30) -> still suppressed
            _det("D40", 0.22, 360, 360, 440, 440),
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual([(d.damage_type, d.confidence) for d in result], [("D20", 0.48), ("D40", 0.36)])

    def test_preserves_large_alligator_crack_around_stronger_pothole(self) -> None:
        raw = [
            # Stronger pothole (80x80 = 6,400 px^2)
            _det("D40", 0.66, 220, 220, 300, 300),
            # Surrounding clear large alligator crack (500x500 = 250,000 px^2, conf 0.36 >= 0.30)
            _det("D20", 0.36, 100, 100, 600, 600),
        ]
        result = self.detector._postprocess_detections(raw, image_width=1000, image_height=1000)
        self.assertEqual([(d.damage_type, d.confidence) for d in result], [("D40", 0.66), ("D20", 0.36)])

    def test_multiview_consensus_rescues_confirmed_crack_and_drops_single_view_noise(self) -> None:
        tagged = [
            # Borderline D00 confirmed by both 640 and 640-flip views -> rescued
            ("scale_secondary", _det("D00", 0.19, 300, 200, 500, 650)),
            ("flip_secondary", _det("D00", 0.16, 310, 210, 495, 640)),
            # Borderline single-view D20 noise (not confirmed in another view) -> dropped
            ("scale_primary", _det("D20", 0.17, 700, 700, 900, 900)),
        ]
        result = self.detector._postprocess_multiview_detections(
            tagged, image_width=1000, image_height=1000
        )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].damage_type, "D00")
        self.assertAlmostEqual(result[0].confidence, 0.19)

    def test_horizontal_mirror_maps_bbox_back_accurately(self) -> None:
        det = _det("D40", 0.65, 100.0, 200.0, 300.0, 400.0)
        mirrored = self.detector._mirror_detection_horizontal(det, image_width=1000)
        self.assertEqual(mirrored.bbox.x1, 700.0)
        self.assertEqual(mirrored.bbox.x2, 900.0)
        self.assertEqual(mirrored.bbox.y1, 200.0)
        self.assertEqual(mirrored.bbox.y2, 400.0)

    def test_config_rejects_out_of_range_values(self) -> None:
        from pydantic import ValidationError

        with self.assertRaises(ValidationError):
            Settings(AI_CONFIDENCE_THRESHOLD=1.5)
        with self.assertRaises(ValidationError):
            Settings(AI_MAX_DETECTIONS=0)
        with self.assertRaises(ValidationError):
            Settings(AI_IMAGE_SIZE=32)
        with self.assertRaises(ValidationError):
            Settings(AI_SECONDARY_IMAGE_SIZE=32)
        # 0 is allowed to disable secondary scale
        self.assertEqual(Settings(AI_SECONDARY_IMAGE_SIZE=0).secondary_image_size, 0)

    def test_predict_lock_serializes_concurrent_calls(self) -> None:
        import threading
        import time
        from PIL import Image

        active = 0
        max_concurrent = 0
        counter_lock = threading.Lock()

        class FakeModel:
            def predict(self, **kwargs):
                nonlocal active, max_concurrent
                with counter_lock:
                    active += 1
                    max_concurrent = max(max_concurrent, active)
                time.sleep(0.03)
                with counter_lock:
                    active -= 1
                return []

        self.detector._model = FakeModel()  # type: ignore[assignment]
        img = Image.new("RGB", (64, 64))
        threads = [
            threading.Thread(target=self.detector._run_predict_locked, args=(img,))
            for _ in range(4)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        img.close()
        self.assertEqual(max_concurrent, 1)


if __name__ == "__main__":
    unittest.main()
