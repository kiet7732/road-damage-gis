from __future__ import annotations

import math
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.modules.reports.repository_constants import DAMAGE_LABELS


PriorityLevelCode = Literal["level_1", "level_2", "level_3", "level_4", "unrated"]

# Trọng số nguy hiểm nền theo loại hư hỏng (thang 0–100 điểm)
# Phản ánh rủi ro an toàn giao thông & mức độ phá hoại kết cấu mặt đường
DAMAGE_TYPE_BASE_WEIGHT: dict[str, float] = {
    "D40": 54.0,  # Ổ gà: nguy cơ tai nạn trực tiếp cao nhất
    "D20": 40.0,  # Nứt da cá sấu: phá hoại kết cấu, sắp vỡ thành ổ gà
    "D10": 28.0,  # Nứt ngang: gây xóc ngang, thấm nước lớp móng
    "D00": 24.0,  # Nứt dọc: rạn nứt dọc, ưu tiên trám khe bảo trì
}

# Hệ số quy mô diện tích theo loại hư hỏng — chống đội điểm ảo khi chụp cận sát vết nứt nhỏ
DAMAGE_TYPE_AREA_FACTOR: dict[str, float] = {
    "D40": 1.00,
    "D20": 0.85,
    "D10": 0.50,
    "D00": 0.40,
}

# Điểm nền khi AI không phát hiện hộp (no_damage_detected) nhưng Admin/Kỹ sư đã xác minh loại hư hỏng
VERIFIED_DAMAGE_FALLBACK_SCORE: dict[str, float] = {
    "D40": 45.0,  # Cấp 3 – Cần khắc phục
    "D20": 38.0,  # Cấp 3 – Cần khắc phục
    "D10": 26.0,  # Cấp 4 – Hư hỏng nhẹ
    "D00": 22.0,  # Cấp 4 – Hư hỏng nhẹ
}

# Hệ số cộng dồn cho các vùng hư hỏng thứ 2..5 (đã sắp xếp theo mức độ nguy hiểm giảm dần)
MULTI_DETECTION_WEIGHTS: tuple[float, ...] = (0.35, 0.20, 0.12, 0.08)

# Hằng số hiệu chỉnh độ tin cậy & quy mô vùng hư hỏng bền vững qua nhiều góc chụp/khoảng cách
CONFIDENCE_FLOOR = 0.15
CONFIDENCE_SPAN = 0.60
CONFIDENCE_BASE_FACTOR = 0.55
CONFIDENCE_SLOPE_FACTOR = 0.45
MAX_AREA_BONUS = 18.0
AREA_BONUS_MULTIPLIER = 34.0
MAX_EFFECTIVE_AREA_RATIO = 0.28
NEUTRAL_FALLBACK_AREA_BONUS = 4.0
MAX_MULTI_BONUS = 30.0
COMBO_D40_D20_BONUS = 10.0
COMBO_MULTI_TYPE_BONUS = 5.0


class PriorityTopDetection(BaseModel):
    damage_type: str
    damage_label: str
    class_name: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    confidence_percent: float = Field(ge=0.0, le=100.0)


class PriorityAssessment(BaseModel):
    score: float = Field(default=0.0, ge=0.0)
    score_percent: float = Field(default=0.0, ge=0.0)
    level_code: PriorityLevelCode = "unrated"
    level_number: int | None = None
    level_label: str = "Chưa xác định mức ưu tiên"
    short_label: str = "Chưa xếp cấp"
    threshold_text: str = "Chưa có dữ liệu suy luận AI"
    formula_text: str = "Chưa phát hiện nhãn hư hỏng trong khung hình"
    technical_description: str = (
        "Hệ thống chưa ghi nhận nhãn hư hỏng từ mô hình thị giác máy tính; chờ thẩm định thủ công."
    )
    citizen_summary: str = (
        "Phản ánh đã được tiếp nhận và chuyển đến bộ phận chuyên môn để kiểm tra, phân loại."
    )
    color: str = "#64748B"
    background_color: str = "#F1F5F9"
    border_color: str = "#CBD5E1"
    top_detections: list[PriorityTopDetection] = Field(default_factory=list)
    total_detections_count: int = 0
    distinct_damage_types: list[str] = Field(default_factory=list)
    effective_level_code: PriorityLevelCode = "unrated"
    effective_level_number: int | None = None
    effective_level_label: str = "Chưa xác định mức ưu tiên"
    effective_short_label: str = "Chưa xếp cấp"
    is_field_verified: bool = False


PRIORITY_LEVEL_METADATA: dict[str, dict[str, Any]] = {
    "level_1": {
        "level_code": "level_1",
        "level_number": 1,
        "level_label": "Cấp 1 – Cực kỳ nghiêm trọng",
        "short_label": "Cấp 1",
        "threshold_text": "S_priority ≥ 75 điểm (Khẩn cấp)",
        "technical_description": (
            "Hư hỏng nặng nhiều vị trí hoặc tổ hợp phá hoại kết cấu nguy hiểm như nhiều ổ gà (D40) "
            "liên tiếp hoặc ổ gà xuất hiện song hành cùng nứt da cá sấu (D20). "
            "Cần phát lệnh cảnh báo và điều phối xử lý khẩn cấp tại hiện trường."
        ),
        "citizen_summary": (
            "Hệ thống đánh giá mức độ Cấp 1 – Cực kỳ nghiêm trọng. "
            "Phản ánh được ưu tiên đẩy lên đầu danh sách khảo sát và xử lý khẩn cấp."
        ),
        "color": "#BE123C",
        "background_color": "#FFF1F2",
        "border_color": "#FDA4AF",
    },
    "level_2": {
        "level_code": "level_2",
        "level_number": 2,
        "level_label": "Cấp 2 – Nghiêm trọng",
        "short_label": "Cấp 2",
        "threshold_text": "55 ≤ S_priority < 75 điểm (Xử lý sớm)",
        "technical_description": (
            "Phản ánh các điểm hư hỏng rõ rệt gây rủi ro lưu thông như ổ gà (D40) kích thước vừa-lớn, "
            "nhiều ổ gà ở góc chụp xa, hoặc nhiều vùng nứt da cá sấu (D20) lan rộng. "
            "Cần phân công kỹ sư kiểm tra sớm để ngăn mặt đường xuống cấp nhanh."
        ),
        "citizen_summary": (
            "Hệ thống đánh giá mức độ Cấp 2 – Nghiêm trọng. "
            "Vị trí này sẽ được ưu tiên phân công kỹ sư hiện trường kiểm tra sớm."
        ),
        "color": "#C2410C",
        "background_color": "#FFF7ED",
        "border_color": "#FDBA74",
    },
    "level_3": {
        "level_code": "level_3",
        "level_number": 3,
        "level_label": "Cấp 3 – Cần khắc phục",
        "short_label": "Cấp 3",
        "threshold_text": "35 ≤ S_priority < 55 điểm (Kế hoạch khắc phục)",
        "technical_description": (
            "Tương ứng với ổ gà đơn quy mô nhỏ-vừa, mảng nứt da cá sấu cục bộ, hoặc nhiều vết nứt "
            "ngang/dọc rõ nét trên mặt đường. Đưa vào kế hoạch kiểm tra và khắc phục định kỳ."
        ),
        "citizen_summary": (
            "Hệ thống đánh giá mức độ Cấp 3 – Cần khắc phục. "
            "Điểm phản ánh đã được đưa vào danh sách kiểm tra và sửa chữa."
        ),
        "color": "#B45309",
        "background_color": "#FFFBEB",
        "border_color": "#FCD34D",
    },
    "level_4": {
        "level_code": "level_4",
        "level_number": 4,
        "level_label": "Cấp 4 – Hư hỏng nhẹ",
        "short_label": "Cấp 4",
        "threshold_text": "S_priority < 35 điểm (Theo dõi định kỳ)",
        "technical_description": (
            "Các vết nứt dọc (D00), nứt ngang (D10) đơn lẻ hoặc dấu hiệu rạn nứt ban đầu có mức độ "
            "ảnh hưởng lưu thông thấp. Ghi nhận để theo dõi diễn biến mặt đường trong các đợt tuần tra."
        ),
        "citizen_summary": (
            "Hệ thống đánh giá mức độ Cấp 4 – Hư hỏng nhẹ. "
            "Dữ liệu đã được lưu trữ phục vụ giám sát và theo dõi chất lượng mặt đường."
        ),
        "color": "#0F766E",
        "background_color": "#F0FDFA",
        "border_color": "#99F6E4",
    },
}

FIELD_PRIORITY_ALIASES: dict[str, PriorityLevelCode] = {
    "level_1": "level_1",
    "cap_1": "level_1",
    "cấp 1": "level_1",
    "cấp 1 – cực kỳ nghiêm trọng": "level_1",
    "cấp 1 - cực kỳ nghiêm trọng": "level_1",
    "cực kỳ nghiêm trọng": "level_1",
    "urgent": "level_1",
    "khẩn": "level_1",
    "khẩn cấp": "level_1",
    "level_2": "level_2",
    "cap_2": "level_2",
    "cấp 2": "level_2",
    "cấp 2 – nghiêm trọng": "level_2",
    "cấp 2 - nghiêm trọng": "level_2",
    "nghiêm trọng": "level_2",
    "high": "level_2",
    "cao": "level_2",
    "level_3": "level_3",
    "cap_3": "level_3",
    "cấp 3": "level_3",
    "cấp 3 – cần khắc phục": "level_3",
    "cấp 3 - cần khắc phục": "level_3",
    "cần khắc phục": "level_3",
    "medium": "level_3",
    "trung bình": "level_3",
    "level_4": "level_4",
    "cap_4": "level_4",
    "cấp 4": "level_4",
    "cấp 4 – hư hỏng nhẹ": "level_4",
    "cấp 4 - hư hỏng nhẹ": "level_4",
    "hư hỏng nhẹ": "level_4",
    "low": "level_4",
    "thấp": "level_4",
}


def resolve_field_priority_level_code(field_priority: str | None) -> PriorityLevelCode | None:
    if not field_priority:
        return None
    normalized = field_priority.strip().lower()
    if normalized in FIELD_PRIORITY_ALIASES:
        return FIELD_PRIORITY_ALIASES[normalized]
    for prefix, code in (
        ("cấp 1", "level_1"),
        ("cấp 2", "level_2"),
        ("cấp 3", "level_3"),
        ("cấp 4", "level_4"),
    ):
        if normalized.startswith(prefix):
            return code
    return None


def classify_priority_score(score: float, total_detections: int) -> PriorityLevelCode:
    if total_detections <= 0 or not math.isfinite(score) or score <= 0.0:
        return "unrated"
    # Hỗ trợ cả thang chuẩn hoá [0..1] lẫn thang điểm (1..100]
    normalized_points = score * 100.0 if score <= 1.0 else score
    if normalized_points >= 75.0:
        return "level_1"
    if normalized_points >= 55.0:
        return "level_2"
    if normalized_points >= 35.0:
        return "level_3"
    return "level_4"


def _extract_bbox_area_ratio(det: Any, image_area: float) -> float | None:
    if image_area <= 0.0:
        return None
    bbox = det.get("bbox") if isinstance(det, dict) else getattr(det, "bbox", None)
    if bbox is None:
        return None
    try:
        if isinstance(bbox, dict):
            x1 = float(bbox.get("x1", 0.0))
            y1 = float(bbox.get("y1", 0.0))
            x2 = float(bbox.get("x2", 0.0))
            y2 = float(bbox.get("y2", 0.0))
        else:
            x1 = float(getattr(bbox, "x1", 0.0))
            y1 = float(getattr(bbox, "y1", 0.0))
            x2 = float(getattr(bbox, "x2", 0.0))
            y2 = float(getattr(bbox, "y2", 0.0))
    except (TypeError, ValueError):
        return None

    if not all(math.isfinite(v) for v in (x1, y1, x2, y2)):
        return None
    box_area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if box_area <= 0.0:
        return None
    return max(0.0, min(1.0, box_area / image_area))


def _confidence_factor(confidence: float) -> float:
    clamped = max(0.0, min(1.0, confidence))
    scaled = min(1.0, max(0.0, clamped - CONFIDENCE_FLOOR) / CONFIDENCE_SPAN)
    return CONFIDENCE_BASE_FACTOR + CONFIDENCE_SLOPE_FACTOR * scaled


def compute_priority_assessment(
    ai_result: Any,
    *,
    field_priority: str | None = None,
    verified_damage_type: str | None = None,
) -> PriorityAssessment:
    raw_detections: list[Any] = []
    image_width = 0.0
    image_height = 0.0

    if ai_result is not None:
        if isinstance(ai_result, dict):
            raw_detections = ai_result.get("detections") or []
            try:
                image_width = float(ai_result.get("image_width") or ai_result.get("imageWidth") or 0.0)
                image_height = float(ai_result.get("image_height") or ai_result.get("imageHeight") or 0.0)
            except (TypeError, ValueError):
                image_width, image_height = 0.0, 0.0
        else:
            raw_detections = getattr(ai_result, "detections", None) or []
            try:
                image_width = float(getattr(ai_result, "image_width", None) or 0.0)
                image_height = float(getattr(ai_result, "image_height", None) or 0.0)
            except (TypeError, ValueError):
                image_width, image_height = 0.0, 0.0

    image_area = image_width * image_height if (image_width > 0.0 and image_height > 0.0) else 0.0

    scored_entries: list[tuple[float, float | None, PriorityTopDetection]] = []

    for det in raw_detections:
        if isinstance(det, dict):
            d_type = str(det.get("damage_type") or det.get("damageType") or "D40").strip().upper()
            c_name = det.get("class_name") or det.get("className")
            try:
                conf = float(det.get("confidence") or 0.0)
            except (TypeError, ValueError):
                conf = 0.0
        else:
            d_type = str(getattr(det, "damage_type", "D40") or "D40").strip().upper()
            c_name = getattr(det, "class_name", None)
            try:
                conf = float(getattr(det, "confidence", 0.0) or 0.0)
            except (TypeError, ValueError):
                conf = 0.0

        if not math.isfinite(conf) or conf <= 0.0:
            continue

        conf_clamped = max(0.0, min(1.0, conf))
        base_weight = DAMAGE_TYPE_BASE_WEIGHT.get(d_type, 30.0)
        det_score = base_weight * _confidence_factor(conf_clamped)
        area_ratio = _extract_bbox_area_ratio(det, image_area)

        scored_entries.append(
            (
                det_score,
                area_ratio,
                PriorityTopDetection(
                    damage_type=d_type,
                    damage_label=DAMAGE_LABELS.get(d_type, "Hư hỏng mặt đường"),
                    class_name=c_name,
                    confidence=round(conf_clamped, 4),
                    confidence_percent=round(conf_clamped * 100.0, 1),
                ),
            )
        )

    normalized_verified_type = (verified_damage_type or "").strip().upper()
    if normalized_verified_type not in VERIFIED_DAMAGE_FALLBACK_SCORE:
        normalized_verified_type = ""

    field_level_code = resolve_field_priority_level_code(field_priority)
    is_field_verified = field_level_code is not None

    total_count = len(scored_entries)

    # Trường hợp AI không phát hiện vùng hư hỏng nào (level_code của AI luôn là unrated)
    if total_count == 0:
        if field_level_code is not None:
            eff_meta = PRIORITY_LEVEL_METADATA[field_level_code]
            return PriorityAssessment(
                score=0.0,
                score_percent=0.0,
                level_code="unrated",
                level_number=None,
                level_label="Chưa xác định mức ưu tiên AI",
                short_label="Chưa xếp cấp",
                threshold_text=eff_meta["threshold_text"],
                formula_text="AI không phát hiện hư hỏng; áp dụng mức ưu tiên do kỹ sư thẩm định thực địa",
                technical_description=eff_meta["technical_description"],
                citizen_summary=eff_meta["citizen_summary"],
                top_detections=[],
                total_detections_count=0,
                distinct_damage_types=[normalized_verified_type] if normalized_verified_type else [],
                effective_level_code=field_level_code,
                effective_level_number=eff_meta["level_number"],
                effective_level_label=eff_meta["level_label"],
                effective_short_label=eff_meta["short_label"],
                is_field_verified=True,
                color=eff_meta["color"],
                background_color=eff_meta["background_color"],
                border_color=eff_meta["border_color"],
            )

        if normalized_verified_type:
            fallback_points = round(VERIFIED_DAMAGE_FALLBACK_SCORE[normalized_verified_type], 1)
            fallback_score = round(fallback_points / 100.0, 4)
            effective_code: PriorityLevelCode = classify_priority_score(fallback_score, 1)
            eff_meta = PRIORITY_LEVEL_METADATA[effective_code]
            dmg_label = DAMAGE_LABELS.get(normalized_verified_type, normalized_verified_type)
            return PriorityAssessment(
                score=fallback_score,
                score_percent=fallback_points,
                level_code="unrated",
                level_number=None,
                level_label="Chưa xác định mức ưu tiên AI",
                short_label="Chưa xếp cấp",
                threshold_text=eff_meta["threshold_text"],
                formula_text=(
                    f"Đánh giá nền theo loại hư hỏng đã xác minh thủ công "
                    f"({normalized_verified_type} – {dmg_label}): {fallback_points} điểm"
                ),
                technical_description=eff_meta["technical_description"],
                citizen_summary=eff_meta["citizen_summary"],
                color=eff_meta["color"],
                background_color=eff_meta["background_color"],
                border_color=eff_meta["border_color"],
                top_detections=[],
                total_detections_count=0,
                distinct_damage_types=[normalized_verified_type],
                effective_level_code=effective_code,
                effective_level_number=eff_meta["level_number"],
                effective_level_label=eff_meta["level_label"],
                effective_short_label=eff_meta["short_label"],
                is_field_verified=False,
            )

        return PriorityAssessment(
            score=0.0,
            score_percent=0.0,
            level_code="unrated",
            level_number=None,
            level_label="Chưa xác định mức ưu tiên AI",
            short_label="Chưa xếp cấp",
            threshold_text="Chưa phát hiện đối tượng hư hỏng (0 điểm)",
            formula_text="Không có nhãn hư hỏng nào được phát hiện trong khung hình",
            top_detections=[],
            total_detections_count=0,
            distinct_damage_types=[],
            effective_level_code="unrated",
            effective_level_number=None,
            effective_level_label="Chưa xác định mức ưu tiên",
            effective_short_label="Chưa xếp cấp",
            is_field_verified=False,
            color="#64748B",
            background_color="#F1F5F9",
            border_color="#CBD5E1",
        )

    # Sắp xếp giảm dần theo điểm nguy hiểm từng vùng (tie-break theo confidence)
    scored_entries.sort(key=lambda entry: (entry[0], entry[2].confidence), reverse=True)

    # Nếu Admin/Kỹ sư xác minh loại hư hỏng khác với nhãn chính AI nhận diện (nâng hoặc hạ loại),
    # cập nhật đồng bộ nhãn + điểm vùng chính rồi sắp xếp lại trước khi tính diện tích & tổ hợp.
    if normalized_verified_type and scored_entries[0][2].damage_type != normalized_verified_type:
        _, top_area_ratio, top_item = scored_entries[0]
        updated_item = top_item.model_copy(
            update={
                "damage_type": normalized_verified_type,
                "damage_label": DAMAGE_LABELS.get(normalized_verified_type, "Hư hỏng mặt đường"),
            }
        )
        reweighted_primary = DAMAGE_TYPE_BASE_WEIGHT.get(normalized_verified_type, 30.0) * _confidence_factor(
            updated_item.confidence
        )
        scored_entries[0] = (reweighted_primary, top_area_ratio, updated_item)
        scored_entries.sort(key=lambda entry: (entry[0], entry[2].confidence), reverse=True)

    distinct_types: list[str] = []
    weighted_area_sum = 0.0
    has_valid_area = False
    for _, area_ratio, item in scored_entries:
        if item.damage_type not in distinct_types:
            distinct_types.append(item.damage_type)
        if area_ratio is not None and area_ratio > 0.0:
            has_valid_area = True
            weighted_area_sum += area_ratio * DAMAGE_TYPE_AREA_FACTOR.get(item.damage_type, 0.6)

    top_detections = [entry[2] for entry in scored_entries[:3]]

    primary_points = scored_entries[0][0]
    area_points = (
        min(MAX_AREA_BONUS, AREA_BONUS_MULTIPLIER * math.sqrt(min(MAX_EFFECTIVE_AREA_RATIO, weighted_area_sum)))
        if has_valid_area
        else NEUTRAL_FALLBACK_AREA_BONUS
    )

    multi_det_points = 0.0
    for idx, (det_score, _, _) in enumerate(scored_entries[1 : 1 + len(MULTI_DETECTION_WEIGHTS)]):
        multi_det_points += det_score * MULTI_DETECTION_WEIGHTS[idx]

    distinct_set = set(distinct_types)
    if "D40" in distinct_set and "D20" in distinct_set:
        combo_points = COMBO_D40_D20_BONUS
    elif len(distinct_set) >= 2:
        combo_points = COMBO_MULTI_TYPE_BONUS
    else:
        combo_points = 0.0

    multi_points = min(MAX_MULTI_BONUS, multi_det_points + combo_points)
    total_points = min(100.0, primary_points + area_points + multi_points)

    score_percent = round(total_points, 1)
    score = round(score_percent / 100.0, 4)
    level_code = classify_priority_score(score, total_count)
    effective_code = field_level_code if field_level_code is not None else level_code

    meta = PRIORITY_LEVEL_METADATA[level_code]
    eff_meta = PRIORITY_LEVEL_METADATA.get(effective_code, meta)

    top_summary = ", ".join(
        f"{item.damage_type} ({item.confidence_percent}%)" for item in top_detections
    )
    formula_text = (
        f"S_priority = {score_percent} điểm "
        f"[Chính: {primary_points:.1f} + Quy mô: {area_points:.1f} + Đa điểm/Tổ hợp: {multi_points:.1f}] "
        f"từ {total_count} vùng ({top_summary})"
    )

    return PriorityAssessment(
        score=score,
        score_percent=score_percent,
        level_code=level_code,
        level_number=meta["level_number"],
        level_label=meta["level_label"],
        short_label=meta["short_label"],
        threshold_text=eff_meta["threshold_text"] if is_field_verified else meta["threshold_text"],
        formula_text=formula_text,
        technical_description=(
            eff_meta["technical_description"] if is_field_verified else meta["technical_description"]
        ),
        citizen_summary=eff_meta["citizen_summary"],
        color=eff_meta["color"],
        background_color=eff_meta["background_color"],
        border_color=eff_meta["border_color"],
        top_detections=top_detections,
        total_detections_count=total_count,
        distinct_damage_types=distinct_types,
        effective_level_code=effective_code,
        effective_level_number=eff_meta["level_number"],
        effective_level_label=eff_meta["level_label"],
        effective_short_label=eff_meta["short_label"],
        is_field_verified=is_field_verified,
    )
