from datetime import timedelta
import json
from typing import Any

STATUS_LABELS = {
    "new": ("Mới ghi nhận", "Báo cáo mới vào hệ thống"),
    "pending": ("Chờ xác minh", "Đã có dữ liệu AI, chờ cán bộ xác minh"),
    "processing": ("Đang xử lý", "Đã chuyển đơn vị phụ trách"),
    "repaired": ("Đã sửa chữa", "Đã hoàn tất xử lý ngoài thực địa"),
    "rejected": ("Từ chối", "Báo cáo không hợp lệ hoặc không cần xử lý"),
}

STATUS_COLORS = {
    "new": "#075DBB",
    "pending": "#E86C00",
    "processing": "#7E3FB3",
    "repaired": "#119C39",
    "rejected": "#667085",
}

DAMAGE_LABELS = {
    "D00": "Nứt dọc",
    "D10": "Nứt ngang",
    "D20": "Nứt da cá sấu",
    "D40": "Ổ gà",
}

SQL_STATUS_EXPRESSION = """
CASE
    WHEN LOWER(TRIM(COALESCE(reports.status, ''))) IN ('verified', 'in_progress') THEN 'processing'
    WHEN LOWER(TRIM(COALESCE(reports.status, ''))) IN ('resolved', 'done') THEN 'repaired'
    WHEN LOWER(TRIM(COALESCE(reports.status, ''))) IN ('pending_verification', 'manual_review_required') THEN 'pending'
    WHEN LOWER(TRIM(COALESCE(reports.status, ''))) IN ('new', 'pending', 'processing', 'repaired', 'rejected')
        THEN LOWER(TRIM(COALESCE(reports.status, '')))
    ELSE 'new'
END
""".strip()

SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION = """
COALESCE(
    NULLIF(UPPER(TRIM(COALESCE(reports.corrected_damage_type, ''))), ''),
    NULLIF(UPPER(TRIM(COALESCE(reports.field_verified_damage_type, ''))), ''),
    NULLIF(UPPER(TRIM(COALESCE(json_extract(reports.detections_json, '$.detections[0].damage_type'), ''))), '')
)
""".strip()

SQL_PRIMARY_CONFIDENCE_EXPRESSION = """
CAST(json_extract(reports.detections_json, '$.detections[0].confidence') AS REAL)
""".strip()

SQL_REPORT_SELECT = f"""
SELECT
    reports.*,
    {SQL_STATUS_EXPRESSION} AS normalized_status,
    {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} AS effective_damage_type,
    {SQL_PRIMARY_CONFIDENCE_EXPRESSION} AS primary_confidence,
    reporter_user.email AS reporter_email,
    reporter_user.full_name AS reporter_name,
    assigned_user.full_name AS assigned_engineer_name,
    claimed_user.full_name AS claimed_by_engineer_name
FROM reports
LEFT JOIN users AS reporter_user ON reporter_user.id = reports.user_id
LEFT JOIN users AS assigned_user ON assigned_user.id = reports.assigned_engineer_id
LEFT JOIN users AS claimed_user ON claimed_user.id = reports.claimed_by_engineer_id
""".strip()

FIELD_STATUS_AVAILABLE = "available_for_inspection"
FIELD_STATUS_CLAIMED = "inspection_claimed"
FIELD_STATUS_IN_PROGRESS = "inspection_in_progress"
FIELD_STATUS_SURVEY_COMPLETED = "survey_completed"
FIELD_STATUS_REVOKED = "inspection_revoked"
FIELD_STATUS_COMPLETED = "completed"
FIELD_STATUS_ALIASES = {
    "available": FIELD_STATUS_AVAILABLE,
    "available_for_inspection": FIELD_STATUS_AVAILABLE,
    "claimed": FIELD_STATUS_CLAIMED,
    "inspection_claimed": FIELD_STATUS_CLAIMED,
    "in_progress": FIELD_STATUS_IN_PROGRESS,
    "inspection_in_progress": FIELD_STATUS_IN_PROGRESS,
    "surveyed": FIELD_STATUS_SURVEY_COMPLETED,
    "survey_completed": FIELD_STATUS_SURVEY_COMPLETED,
    "completed": FIELD_STATUS_COMPLETED,
    "revoked": FIELD_STATUS_REVOKED,
    "inspection_revoked": FIELD_STATUS_REVOKED,
}
FIELD_STATUS_IN_PROGRESS_VARIANTS = (FIELD_STATUS_CLAIMED, FIELD_STATUS_IN_PROGRESS, "claimed", "in_progress")
FIELD_STATUS_SURVEYED_VARIANTS = (FIELD_STATUS_SURVEY_COMPLETED, "surveyed", FIELD_STATUS_COMPLETED)
CLAIM_STATUS_ACTIVE = "active"
CLAIM_STATUS_RELEASED = "released"
CLAIM_STATUS_REVOKED = "revoked"
CLAIM_STATUS_EXPIRED = "expired"


def normalize_field_status(value: str | None) -> str:
    """Map legacy and canonical field_status values into canonical workflow states."""
    normalized = (value or "").strip().lower()
    if not normalized:
        return FIELD_STATUS_AVAILABLE
    return FIELD_STATUS_ALIASES.get(normalized, normalized)


def parse_detections_json(raw_value: Any) -> dict[str, Any]:
    """Safely parse persisted detections_json across dict/str/corrupted DB values."""
    fallback = {
        "success": False,
        "detections_count": 0,
        "detections": [],
        "message": "Dữ liệu phân tích AI không khả dụng.",
    }
    if isinstance(raw_value, dict):
        return raw_value
    if not raw_value or not isinstance(raw_value, str):
        return fallback
    try:
        parsed = json.loads(raw_value)
        return parsed if isinstance(parsed, dict) else fallback
    except (TypeError, ValueError, json.JSONDecodeError):
        return fallback
AUTO_RELEASE_WINDOW = timedelta(hours=1)
CHECKIN_NEAR_THRESHOLD_METERS = 30.0
CHECKIN_WARN_THRESHOLD_METERS = 30.0
CHECKIN_MAX_ACCURACY_METERS = 25.0
