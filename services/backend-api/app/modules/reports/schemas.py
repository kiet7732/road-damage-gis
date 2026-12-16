import math
from pydantic import BaseModel, Field, model_validator
from typing import Literal

from app.modules.reports.priority_calculator import (
    PriorityAssessment,
    compute_priority_assessment,
)


class BoundingBox(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class DamageDetection(BaseModel):
    class_id: int | None = None
    damage_type: str
    class_name: str | None = None
    confidence: float = Field(ge=0, le=1)
    bbox: BoundingBox


class AiDetectionResult(BaseModel):
    success: bool
    image_width: int | None = None
    image_height: int | None = None
    detections_count: int
    detections: list[DamageDetection]
    processing_time_ms: float | None = None
    message: str


class AiPreviewDetectionResult(AiDetectionResult):
    preview_token: str | None = None
    priority_assessment: PriorityAssessment | None = None

    @model_validator(mode="after")
    def _populate_priority(self) -> "AiPreviewDetectionResult":
        if self.priority_assessment is None:
            self.priority_assessment = compute_priority_assessment(self)
        return self


class ReporterReportResponse(BaseModel):
    id: str
    image_url: str
    thumbnail_url: str | None = None
    latitude: float
    longitude: float
    gps_accuracy: float | None = None
    location_source: str | None = None
    location_recorded_at: str | None = None
    note: str | None
    corrected_damage_type: str | None = None
    road_name: str | None = None
    ward: str | None = None
    district: str | None = None
    province: str | None = None
    formatted_address: str | None = None
    ai_status: str
    status: str
    ai_result: AiDetectionResult
    field_priority: str | None = None
    priority_assessment: PriorityAssessment | None = None
    created_at: str
    updated_at: str

    @model_validator(mode="after")
    def _populate_priority(self) -> "ReporterReportResponse":
        field_priority = getattr(self, "field_priority", None)
        verified_damage_type = (
            getattr(self, "corrected_damage_type", None)
            or getattr(self, "field_verified_damage_type", None)
        )
        self.priority_assessment = compute_priority_assessment(
            self.ai_result,
            field_priority=field_priority,
            verified_damage_type=verified_damage_type,
        )
        return self


class ReporterReportListResponse(BaseModel):
    items: list[ReporterReportResponse]
    total: int


class EngineerAttachmentResponse(BaseModel):
    id: str
    file_url: str
    original_filename: str | None = None
    content_type: str | None = None
    note: str | None = None
    created_at: str


class AdminReportResponse(ReporterReportResponse):
    image_path: str
    user_id: str | None = None
    reporter_email: str | None = None
    reporter_name: str | None = None
    admin_note: str | None = None
    is_ai_overridden: bool = False
    assigned_engineer_id: str | None = None
    assigned_engineer_name: str | None = None
    claimed_by_engineer_id: str | None = None
    claimed_by_engineer_name: str | None = None
    field_status: str | None = None
    field_checked_in_latitude: float | None = None
    field_checked_in_longitude: float | None = None
    field_checked_in_accuracy: float | None = None
    field_checked_in_distance_meters: float | None = None
    field_checked_in_at: str | None = None
    field_checkin_quality: str | None = None
    field_verified_damage_type: str | None = None
    field_severity: str | None = None
    field_priority: str | None = None
    field_note: str | None = None
    survey_started_at: str | None = None
    survey_completed_at: str | None = None
    claim_expires_at: str | None = None
    claim_status: str | None = None
    admin_approved_for_survey: bool = False
    attachments: list[EngineerAttachmentResponse] = Field(default_factory=list)


class AdminReportListResponse(BaseModel):
    items: list[AdminReportResponse]
    total: int


class DashboardKpiItem(BaseModel):
    key: str
    label: str
    value: int
    description: str
    status: str


class DashboardChartItem(BaseModel):
    key: str
    label: str
    value: int
    color: str | None = None


class DashboardTimelineItem(BaseModel):
    date: str
    total: int
    pending: int
    processing: int
    repaired: int


class AdminDashboardResponse(BaseModel):
    total_reports: int
    kpis: list[DashboardKpiItem]
    status_summary: list[DashboardChartItem]
    damage_type_summary: list[DashboardChartItem]
    priority_summary: list[DashboardChartItem] = Field(default_factory=list)
    timeline: list[DashboardTimelineItem]


class DistrictAdministrativeStat(BaseModel):
    district: str
    total: int
    pending: int
    processing: int
    repaired: int
    percentage: float = 0.0


class WardAdministrativeStat(BaseModel):
    ward: str
    district: str
    total: int
    pending: int
    processing: int
    repaired: int
    completion_rate: float = 0.0


class TopRoadAdministrativeStat(BaseModel):
    road_name: str
    district: str | None = None
    total: int
    pending: int
    processing: int
    repaired: int


class AdministrativeStatsResponse(BaseModel):
    district_stats: list[DistrictAdministrativeStat]
    ward_stats: list[WardAdministrativeStat]
    top_roads: list[TopRoadAdministrativeStat]
    total_reports: int
    filtered_district: str | None = None


class ReportMapPoint(BaseModel):
    id: str
    image_url: str
    thumbnail_url: str | None = None
    latitude: float
    longitude: float
    gps_accuracy: float | None = None
    note: str | None = None
    status: str
    damage_type: str | None = None
    damage_label: str | None = None
    road_name: str | None = None
    ward: str | None = None
    district: str | None = None
    province: str | None = None
    formatted_address: str | None = None
    corrected_damage_type: str | None = None
    is_ai_overridden: bool = False
    confidence: float | None = None
    field_priority: str | None = None
    priority_assessment: PriorityAssessment | None = None
    created_at: str
    updated_at: str


class GeocodingCacheItem(BaseModel):
    id: str
    latitude: float
    longitude: float
    road_name: str | None = None
    ward: str | None = None
    district: str | None = None
    province: str | None = None
    formatted_address: str
    hit_count: int = 1
    created_at: str
    updated_at: str


class ReportMapListResponse(BaseModel):
    items: list[ReportMapPoint]
    total: int


class UpdateReportStatusRequest(BaseModel):
    status: Literal["pending", "processing", "in_progress", "repaired", "rejected"]
    admin_note: str | None = Field(default=None, max_length=1000)


class UpdateReportDamageTypeRequest(BaseModel):
    corrected_damage_type: Literal["D00", "D10", "D20", "D40"]
    is_ai_overridden: bool = True


class UpdateReportPriorityRequest(BaseModel):
    priority_level: Literal["level_1", "level_2", "level_3", "level_4", "auto"]



class EngineerReportResponse(ReporterReportResponse):
    assigned_engineer_id: str | None = None
    assigned_engineer_name: str | None = None
    claimed_by_engineer_id: str | None = None
    claimed_by_engineer_name: str | None = None
    claimed_at: str | None = None
    claim_expires_at: str | None = None
    claim_status: str | None = None
    claim_source: str | None = None
    field_status: str | None = None
    survey_started_at: str | None = None
    survey_completed_at: str | None = None
    field_verified_damage_type: str | None = None
    field_severity: str | None = None
    field_priority: str | None = None
    field_note: str | None = None
    field_checked_in_latitude: float | None = None
    field_checked_in_longitude: float | None = None
    field_checked_in_accuracy: float | None = None
    field_checked_in_distance_meters: float | None = None
    field_checked_in_at: str | None = None
    field_checkin_quality: str | None = None
    field_checkin_warning_code: str | None = None
    history_bucket: str | None = None
    history_at: str | None = None
    can_claim: bool = False
    can_release_claim: bool = False
    can_check_in: bool = False
    can_submit_survey: bool = False
    attachments: list[EngineerAttachmentResponse] = Field(default_factory=list)


class EngineerReportListResponse(BaseModel):
    items: list[EngineerReportResponse]
    total: int


class EngineerCheckInRequest(BaseModel):
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    gps_accuracy: float = Field(gt=0)
    source: str | None = Field(default=None, max_length=64)
    is_mocked: bool = False
    distance_meters: float | None = Field(default=None, ge=0.0)
    location_recorded_at: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def validate_checkin_coordinates(self) -> "EngineerCheckInRequest":
        if not all(
            math.isfinite(val)
            for val in (self.latitude, self.longitude, self.gps_accuracy)
        ):
            raise ValueError("Tọa độ và độ chính xác GPS check-in phải là số hữu hạn.")
        if self.latitude == 0.0 and self.longitude == 0.0:
            raise ValueError("Tọa độ check-in (0, 0) không hợp lệ.")
        if self.distance_meters is not None and not math.isfinite(self.distance_meters):
            raise ValueError("distance_meters phải là số không âm hữu hạn.")
        return self


class EngineerSurveyRequest(BaseModel):
    verified_damage_type: Literal["D00", "D10", "D20", "D40"] | None = None
    severity: str | None = Field(default=None, max_length=64)
    priority: str | None = Field(default=None, max_length=64)
    note: str | None = Field(default=None, max_length=1000)
    submit: bool = False


class AdminAssignEngineerRequest(BaseModel):
    engineer_id: str


class ApproveForSurveyRequest(BaseModel):
    admin_note: str | None = Field(default=None, max_length=1000)


class EngineerTimelineItem(BaseModel):
    id: str
    report_id: str
    engineer_id: str | None = None
    engineer_name: str | None = None
    action_type: str
    action_payload_json: dict | None = None
    created_at: str


class EngineerTimelineResponse(BaseModel):
    items: list[EngineerTimelineItem]


class NearbyReportItem(BaseModel):
    id: str
    damage_type: str | None = None
    latitude: float
    longitude: float
    distance_meters: float
    status: str
    road_name: str | None = None
    ward: str | None = None
    district: str | None = None
    formatted_address: str | None = None
    created_at: str


class NearbyReportsResponse(BaseModel):
    items: list[NearbyReportItem]
    total: int
    center_latitude: float
    center_longitude: float
    radius_meters: float


class DamageClusterItem(BaseModel):
    cluster_id: int
    center_latitude: float
    center_longitude: float
    count: int
    dominant_status: str
    report_ids: list[str]


class DamageClustersResponse(BaseModel):
    clusters: list[DamageClusterItem]
    unclustered: list[NearbyReportItem]
    total_reports: int
    total_clusters: int
