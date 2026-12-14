import math
from typing import Any, Literal

from pydantic import BaseModel, field_validator, model_validator

from app.modules.gis.road_routing import _parse_iso_datetime
from app.modules.reports.priority_calculator import PriorityAssessment


def _require_non_blank_text(value: str, field_label: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_label} không được để trống hoặc chỉ chứa khoảng trắng")
    return cleaned


def _validate_latitude_value(value: float, field_name: str = "latitude") -> float:
    num = float(value)
    if not math.isfinite(num) or num < -90.0 or num > 90.0:
        raise ValueError(f"{field_name} phải là số thực hữu hạn trong khoảng [-90, 90]")
    return num


def _validate_longitude_value(value: float, field_name: str = "longitude") -> float:
    num = float(value)
    if not math.isfinite(num) or num < -180.0 or num > 180.0:
        raise ValueError(f"{field_name} phải là số thực hữu hạn trong khoảng [-180, 180]")
    return num


def _validate_coordinates_list(
    coords: list[tuple[float, float]] | None,
) -> list[tuple[float, float]] | None:
    if coords is None:
        return None
    validated: list[tuple[float, float]] = []
    for idx, pair in enumerate(coords):
        lng = _validate_longitude_value(pair[0], f"coordinates[{idx}].longitude")
        lat = _validate_latitude_value(pair[1], f"coordinates[{idx}].latitude")
        validated.append((lng, lat))
    return validated


def _validate_optional_iso_date(
    value: str | None,
    *,
    field_name: str,
    end_of_day_if_date: bool = False,
):
    if value is None:
        return None, None
    cleaned = value.strip()
    if not cleaned:
        return None, None
    parsed = _parse_iso_datetime(cleaned, end_of_day_if_date=end_of_day_if_date)
    if parsed is None:
        raise ValueError(f"{field_name} không đúng định dạng ngày giờ ISO 8601")
    return cleaned, parsed


class GeoJsonPointGeometry(BaseModel):
    type: Literal["Point"] = "Point"
    coordinates: tuple[float, float]


class GeoJsonBBox(BaseModel):
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float


class ReportGeoJsonProperties(BaseModel):
    id: str
    image_url: str
    thumbnail_url: str | None = None
    user_id: str | None = None
    status: str
    ai_status: str | None = None
    note: str | None = None
    gps_accuracy: float | None = None
    location_source: str | None = None
    location_recorded_at: str | None = None
    damage_type: str | None = None
    damage_label: str | None = None
    corrected_damage_type: str | None = None
    road_name: str | None = None
    ward: str | None = None
    district: str | None = None
    province: str | None = None
    formatted_address: str | None = None
    is_ai_overridden: bool = False
    confidence: float | None = None
    field_priority: str | None = None
    priority_assessment: PriorityAssessment | None = None
    created_at: str
    updated_at: str


class ReportGeoJsonFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    id: str
    geometry: GeoJsonPointGeometry
    properties: ReportGeoJsonProperties


class ReportGeoJsonFeatureCollection(BaseModel):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[ReportGeoJsonFeature]
    bbox: tuple[float, float, float, float] | None = None
    query_bbox: tuple[float, float, float, float] | None = None
    matched_total: int = 0
    pending_count: int = 0
    processing_count: int = 0
    repaired_count: int = 0
    top_damage_type: str | None = None
    top_damage_label: str | None = None


class DistrictHierarchyItem(BaseModel):
    name: str
    wards: list[str] = []
    roads: list[str] = []
    total_reports: int = 0


class ProvinceHierarchyItem(BaseModel):
    name: str
    districts: list[DistrictHierarchyItem] = []


class AdministrativeHierarchyResponse(BaseModel):
    provinces: list[ProvinceHierarchyItem]


class NoisePointItem(BaseModel):
    id: str
    status: str
    latitude: float | None = None
    longitude: float | None = None
    damage_type: str | None = None


class GisReportClusterItem(BaseModel):
    cluster_id: int | None = None
    count: int
    centroid_geojson: dict[str, Any] | None = None
    center_latitude: float | None = None
    center_longitude: float | None = None
    noise_points: list[dict[str, Any]] | None = None
    items: list[dict[str, Any]] | None = None


class RoadRestrictionCreate(BaseModel):
    road_name: str
    province: str
    district: str | None = None
    ward: str | None = None
    start_latitude: float
    start_longitude: float
    end_latitude: float
    end_longitude: float
    coordinates: list[tuple[float, float]] | None = None
    route_distance_meters: float | None = None
    restriction_type: str = "under_maintenance"
    severity: str = "warning"
    reason: str
    start_date: str | None = None
    end_date: str | None = None
    is_active: bool = True

    @field_validator("road_name")
    @classmethod
    def validate_road_name(cls, v: str) -> str:
        return _require_non_blank_text(v, "road_name")

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, v: str) -> str:
        return _require_non_blank_text(v, "reason")

    @field_validator("province", "district", "ward")
    @classmethod
    def strip_optional_admin_fields(cls, v: str | None) -> str | None:
        return v.strip() if isinstance(v, str) else v

    @field_validator("start_latitude", "end_latitude")
    @classmethod
    def validate_latitudes(cls, v: float, info) -> float:
        return _validate_latitude_value(v, info.field_name)

    @field_validator("start_longitude", "end_longitude")
    @classmethod
    def validate_longitudes(cls, v: float, info) -> float:
        return _validate_longitude_value(v, info.field_name)

    @field_validator("coordinates")
    @classmethod
    def validate_coordinates(
        cls, v: list[tuple[float, float]] | None
    ) -> list[tuple[float, float]] | None:
        return _validate_coordinates_list(v)

    @field_validator("route_distance_meters")
    @classmethod
    def validate_route_distance(cls, v: float | None) -> float | None:
        if v is None:
            return None
        num = float(v)
        if not math.isfinite(num) or num < 0:
            raise ValueError("route_distance_meters phải là số không âm hữu hạn")
        return num

    @model_validator(mode="after")
    def validate_date_range(self) -> "RoadRestrictionCreate":
        start_clean, start_dt = _validate_optional_iso_date(
            self.start_date, field_name="start_date", end_of_day_if_date=False
        )
        end_clean, end_dt = _validate_optional_iso_date(
            self.end_date, field_name="end_date", end_of_day_if_date=True
        )
        self.start_date = start_clean
        self.end_date = end_clean
        if start_dt is not None and end_dt is not None and start_dt > end_dt:
            raise ValueError("start_date không được lớn hơn end_date")
        return self


class RoadRestrictionUpdate(BaseModel):
    road_name: str | None = None
    province: str | None = None
    district: str | None = None
    ward: str | None = None
    start_latitude: float | None = None
    start_longitude: float | None = None
    end_latitude: float | None = None
    end_longitude: float | None = None
    coordinates: list[tuple[float, float]] | None = None
    route_distance_meters: float | None = None
    restriction_type: str | None = None
    severity: str | None = None
    reason: str | None = None
    start_date: str | None = None
    end_date: str | None = None
    is_active: bool | None = None

    @field_validator("road_name")
    @classmethod
    def validate_road_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _require_non_blank_text(v, "road_name")

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _require_non_blank_text(v, "reason")

    @field_validator("province", "district", "ward")
    @classmethod
    def strip_optional_admin_fields(cls, v: str | None) -> str | None:
        return v.strip() if isinstance(v, str) else v

    @field_validator("start_latitude", "end_latitude")
    @classmethod
    def validate_latitudes(cls, v: float | None, info) -> float | None:
        if v is None:
            return None
        return _validate_latitude_value(v, info.field_name)

    @field_validator("start_longitude", "end_longitude")
    @classmethod
    def validate_longitudes(cls, v: float | None, info) -> float | None:
        if v is None:
            return None
        return _validate_longitude_value(v, info.field_name)

    @field_validator("coordinates")
    @classmethod
    def validate_coordinates(
        cls, v: list[tuple[float, float]] | None
    ) -> list[tuple[float, float]] | None:
        return _validate_coordinates_list(v)

    @field_validator("route_distance_meters")
    @classmethod
    def validate_route_distance(cls, v: float | None) -> float | None:
        if v is None:
            return None
        num = float(v)
        if not math.isfinite(num) or num < 0:
            raise ValueError("route_distance_meters phải là số không âm hữu hạn")
        return num

    @model_validator(mode="after")
    def validate_date_range(self) -> "RoadRestrictionUpdate":
        start_clean, start_dt = _validate_optional_iso_date(
            self.start_date, field_name="start_date", end_of_day_if_date=False
        )
        end_clean, end_dt = _validate_optional_iso_date(
            self.end_date, field_name="end_date", end_of_day_if_date=True
        )
        self.start_date = start_clean
        self.end_date = end_clean
        if start_dt is not None and end_dt is not None and start_dt > end_dt:
            raise ValueError("start_date không được lớn hơn end_date")
        return self


class RoadRestrictionStatusUpdate(BaseModel):
    is_active: bool


class RoadSnapRequest(BaseModel):
    latitude: float
    longitude: float

    @field_validator("latitude")
    @classmethod
    def validate_latitude(cls, v: float) -> float:
        return _validate_latitude_value(v, "latitude")

    @field_validator("longitude")
    @classmethod
    def validate_longitude(cls, v: float) -> float:
        return _validate_longitude_value(v, "longitude")


class RoadSnapResponse(BaseModel):
    snapped_latitude: float
    snapped_longitude: float
    road_name: str | None = None
    province: str | None = None
    district: str | None = None
    ward: str | None = None
    snapped: bool = True
    distance_to_road_meters: float | None = None


class RoadRoutePreviewRequest(BaseModel):
    start_latitude: float
    start_longitude: float
    end_latitude: float
    end_longitude: float

    @field_validator("start_latitude", "end_latitude")
    @classmethod
    def validate_latitudes(cls, v: float, info) -> float:
        return _validate_latitude_value(v, info.field_name)

    @field_validator("start_longitude", "end_longitude")
    @classmethod
    def validate_longitudes(cls, v: float, info) -> float:
        return _validate_longitude_value(v, info.field_name)


class RoadRoutePreviewResponse(BaseModel):
    start_latitude: float
    start_longitude: float
    end_latitude: float
    end_longitude: float
    coordinates: list[tuple[float, float]]
    distance_meters: float
    road_name: str | None = None
    province: str | None = None
    district: str | None = None
    ward: str | None = None
    snapped: bool = True
    snap_source: str = "osrm"


class RoadRestrictionItem(BaseModel):
    id: str
    road_name: str
    province: str
    district: str | None = None
    ward: str | None = None
    start_latitude: float
    start_longitude: float
    end_latitude: float
    end_longitude: float
    coordinates: list[tuple[float, float]] = []
    route_distance_meters: float | None = None
    restriction_type: str
    severity: str
    reason: str
    start_date: str
    end_date: str | None = None
    is_active: bool
    is_currently_effective: bool = True
    schedule_status: Literal["active", "scheduled", "expired", "inactive"] = "active"
    created_by_user_id: str | None = None
    created_at: str
    updated_at: str


class RoadRestrictionListResponse(BaseModel):
    total: int
    items: list[RoadRestrictionItem]


class RestrictedZoneMatch(BaseModel):
    id: str
    road_name: str
    province: str
    district: str | None = None
    restriction_type: str
    restriction_type_label: str
    severity: str
    reason: str
    distance_meters: float
    start_date: str
    end_date: str | None = None


class RestrictedZoneCheckResponse(BaseModel):
    is_restricted: bool
    radius_meters: float
    message: str | None = None
    matched_restriction: RestrictedZoneMatch | None = None
    notification_id: int | None = None

