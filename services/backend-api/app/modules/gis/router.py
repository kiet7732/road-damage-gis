from collections.abc import Generator
import math

from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.config import Settings, get_settings
from app.database import get_connection
from app.modules.auth.dependencies import (
    enforce_spatial_district_access,
    enforce_spatial_province_access,
    enforce_web_only_role_restriction,
    get_admin_user,
    get_current_user,
    get_user_managed_province,
    is_system_admin,
    is_user_province_restricted,
    verify_report_spatial_access,
)
from app.modules.auth.schemas import AuthUser
from app.modules.gis.provinces_data import (
    get_province_boundary_geojson,
    get_ward_boundaries_geojson,
    list_supported_provinces,
    normalize_province_name,
)
from app.modules.gis.repository import GisRepository
from app.modules.gis.road_routing import _parse_iso_datetime, is_restriction_expired
from app.modules.gis.schemas import (
    AdministrativeHierarchyResponse,
    GisReportClusterItem,
    ReportGeoJsonFeatureCollection,
    RestrictedZoneCheckResponse,
    RoadRestrictionCreate,
    RoadRestrictionItem,
    RoadRestrictionListResponse,
    RoadRestrictionStatusUpdate,
    RoadRestrictionUpdate,
    RoadRoutePreviewRequest,
    RoadRoutePreviewResponse,
    RoadSnapRequest,
    RoadSnapResponse,
)
from app.modules.gis.service import GisService
from app.modules.reports.repository import ReportRepository
from app.modules.reports.schemas import ReportMapListResponse, ReporterReportResponse


router = APIRouter(tags=["gis"])


def _parse_validated_bbox(
    min_latitude: float | None,
    min_longitude: float | None,
    max_latitude: float | None,
    max_longitude: float | None,
) -> tuple[float, float, float, float] | None:
    """Validate and normalize optional [min_lng, min_lat, max_lng, max_lat] bounding box query parameters."""
    values = (min_latitude, min_longitude, max_latitude, max_longitude)
    if all(v is None for v in values):
        return None
    if any(v is None for v in values):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phạm vi tọa độ bbox không đầy đủ (cần cả min/max latitude và longitude).",
        )

    assert min_latitude is not None and min_longitude is not None
    assert max_latitude is not None and max_longitude is not None

    if not all(math.isfinite(val) for val in (min_latitude, min_longitude, max_latitude, max_longitude)):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phạm vi tọa độ bbox không hợp lệ.",
        )

    if (
        min_latitude < -90.0
        or max_latitude > 90.0
        or min_longitude < -180.0
        or max_longitude > 180.0
        or min_latitude > max_latitude
        or min_longitude > max_longitude
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phạm vi tọa độ bbox nằm ngoài giới hạn hợp lệ hoặc min lớn hơn max.",
        )

    return (min_longitude, min_latitude, max_longitude, max_latitude)


def get_gis_service(
    settings: Settings = Depends(get_settings),
) -> Generator[GisService, None, None]:
    connection = get_connection()
    try:
        repository = GisRepository(connection, settings)
        yield GisService(repository)
    finally:
        connection.close()


@router.get("/gis/administrative-hierarchy", response_model=AdministrativeHierarchyResponse)
def get_administrative_hierarchy(
    province: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> AdministrativeHierarchyResponse:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, None)
    return service.get_administrative_hierarchy(
        province=effective_province,
        district=effective_district,
    )


@router.get("/gis/provinces")
def get_supported_provinces() -> dict[str, Any]:
    items = list_supported_provinces()
    return {
        "total": len(items),
        "dataset_source": "Nghị quyết 202/2025/QH15 (34 Tỉnh / Thành phố sau sáp nhập)",
        "items": items,
    }


@router.get("/gis/boundaries/province")
def get_province_boundary(
    province: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    effective_province = enforce_spatial_province_access(current_user, province)
    return get_province_boundary_geojson(effective_province)


@router.get("/gis/boundaries/wards")
def get_ward_boundaries(
    province: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    effective_province = enforce_spatial_province_access(current_user, province)
    return get_ward_boundaries_geojson(effective_province, ward=ward)


@router.get("/gis/points", response_model=ReportMapListResponse)
def get_map_points(
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    road_name: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    damage_type: str | None = Query(default=None),
    limit: int = Query(default=1500, ge=1, le=5000),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> ReportMapListResponse:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    return service.get_map_points(
        province=effective_province,
        district=effective_district,
        ward=ward,
        road_name=road_name,
        status=status_filter,
        damage_type=damage_type,
        limit=limit,
    )


@router.get("/gis/search", response_model=ReportGeoJsonFeatureCollection)
def search_mobile_gis_reports(
    min_latitude: float | None = Query(default=None),
    min_longitude: float | None = Query(default=None),
    max_latitude: float | None = Query(default=None),
    max_longitude: float | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    damage_type: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    road_name: str | None = Query(default=None),
    limit: int = Query(default=500, ge=1, le=2000),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> ReportGeoJsonFeatureCollection:
    enforce_web_only_role_restriction(current_user)
    effective_province = enforce_spatial_province_access(current_user, None)
    role = (current_user.role or "").strip().lower()
    bbox = _parse_validated_bbox(
        min_latitude,
        min_longitude,
        max_latitude,
        max_longitude,
    )

    return service.search_report_features(
        status=status_filter,
        damage_type=damage_type,
        province=effective_province,
        district=district,
        ward=ward,
        road_name=road_name,
        exclude_repaired=True,
        exclude_rejected=role in {"reporter", "citizen", "user", "field_engineer"},
        bbox=bbox,
        limit=limit,
    )


@router.get("/gis/reports/clusters", response_model=list[GisReportClusterItem])
def get_gis_report_clusters(
    eps: float = Query(default=0.001, gt=0, le=0.5, description="Bán kính gom cụm theo độ (~111m)"),
    min_points: int = Query(default=5, ge=1, description="Số điểm tối thiểu để tạo cụm"),
    status_filter: str | None = Query(default=None, alias="status"),
    damage_type: str | None = Query(default=None),
    period_days: int | None = Query(default=None, ge=1, le=3650),
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    road_name: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> list[GisReportClusterItem]:
    if not math.isfinite(eps):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Tham số eps không hợp lệ.",
        )
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    return service.get_report_clusters(
        eps=eps,
        min_points=min_points,
        status=status_filter,
        damage_type=damage_type,
        period_days=period_days,
        province=effective_province,
        district=effective_district,
        ward=ward,
        road_name=road_name,
    )


@router.get("/gis/reports/{report_id}", response_model=ReporterReportResponse)
def get_community_gis_report(
    report_id: str,
    current_user: AuthUser = Depends(get_current_user),
) -> ReporterReportResponse:
    """Chi tiết công khai an toàn của một điểm hư hỏng trên bản đồ cộng đồng (không lộ user_id hay ghi chú nội bộ)."""
    enforce_web_only_role_restriction(current_user)
    role = (current_user.role or "").strip().lower()
    with get_connection() as connection:
        repo = ReportRepository(connection)
        report = repo.get_report(report_id, include_admin_fields=False)

    if report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phản ánh.",
        )

    if role in {"reporter", "citizen", "user", "field_engineer"} and (report.status or "").strip().lower() == "rejected":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phản ánh.",
        )

    verify_report_spatial_access(
        current_user,
        report.district,
        report_province=report.province,
        report_latitude=report.latitude,
        report_longitude=report.longitude,
        report_formatted_address=report.formatted_address,
        action_description="truy cập",
    )
    return report


@router.get("/admin/gis/reports", response_model=ReportGeoJsonFeatureCollection)
def search_admin_gis_reports(
    min_latitude: float | None = Query(default=None),
    min_longitude: float | None = Query(default=None),
    max_latitude: float | None = Query(default=None),
    max_longitude: float | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    damage_type: str | None = Query(default=None),
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    road_name: str | None = Query(default=None),
    period_days: int | None = Query(default=None, ge=1, le=3650),
    limit: int = Query(default=1500, ge=1, le=5000),
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> ReportGeoJsonFeatureCollection:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    bbox = _parse_validated_bbox(
        min_latitude,
        min_longitude,
        max_latitude,
        max_longitude,
    )

    return service.search_report_features(
        status=status_filter,
        damage_type=damage_type,
        province=effective_province,
        district=effective_district,
        ward=ward,
        road_name=road_name,
        period_days=period_days,
        exclude_repaired=True,
        bbox=bbox,
        limit=limit,
    )


# =============================================================================
# Road Restrictions Management Endpoints (Tuyến đường hạn chế & Điểm đầu/cuối)
# =============================================================================

@router.get("/gis/road-restrictions", response_model=RoadRestrictionListResponse)
def get_road_restrictions(
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    currently_effective: bool | None = Query(default=None),
    restriction_type: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> RoadRestrictionListResponse:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    return service.get_road_restrictions(
        province=effective_province,
        district=effective_district,
        is_active=is_active,
        currently_effective=currently_effective,
        restriction_type=restriction_type,
    )


@router.get("/gis/road-restrictions/check", response_model=RestrictedZoneCheckResponse)
def check_road_restriction_zone(
    latitude: float = Query(..., ge=-90, le=90),
    longitude: float = Query(..., ge=-180, le=180),
    notify_if_restricted: bool = Query(default=False),
    current_user: AuthUser = Depends(get_current_user),
    service: GisService = Depends(get_gis_service),
) -> RestrictedZoneCheckResponse:
    if not (math.isfinite(latitude) and math.isfinite(longitude)):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Tọa độ kiểm tra vùng hạn chế không hợp lệ.",
        )
    return service.check_point_in_restricted_zone(
        latitude=latitude,
        longitude=longitude,
        current_user=current_user,
        notify_if_restricted=notify_if_restricted,
    )


@router.post("/gis/road-restrictions/snap", response_model=RoadSnapResponse)
def snap_road_restriction_point(
    payload: RoadSnapRequest,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> RoadSnapResponse:
    return service.snap_road_point(payload)


@router.post("/gis/road-restrictions/preview-route", response_model=RoadRoutePreviewResponse)
def preview_road_restriction_route(
    payload: RoadRoutePreviewRequest,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> RoadRoutePreviewResponse:
    return service.preview_road_restriction_route(payload)


def _enforce_road_restriction_write_access(
    current_user: AuthUser,
    *,
    target_province: str | None = None,
    existing_province: str | None = None,
    coordinates_to_check: list[tuple[float, float]] | None = None,
) -> None:
    if is_system_admin(current_user):
        return

    if is_user_province_restricted(current_user):
        managed = get_user_managed_province(current_user)
        if not managed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản Quản trị viên cấp tỉnh chưa được gán vùng quản lý.",
            )
        if existing_province is not None:
            existing_norm = normalize_province_name(existing_province)
            if not existing_norm or existing_norm.lower() != managed.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Bạn không có quyền thao tác đoạn đường thuộc tỉnh {existing_province}",
                )
        if target_province is not None:
            target_norm = normalize_province_name(target_province)
            if not target_norm or target_norm.lower() != managed.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Không có quyền thao tác đoạn đường hạn chế ngoài tỉnh {managed}",
                )
        if coordinates_to_check:
            from app.provinces_data import infer_province_from_coordinates

            for lat, lng in coordinates_to_check:
                inferred = infer_province_from_coordinates(lat, lng)
                if inferred and inferred.lower() != managed.lower():
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=f"Tọa độ đoạn đường thuộc {inferred}, nằm ngoài vùng quản lý {managed}.",
                    )
        return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Chỉ Quản trị viên hệ thống hoặc Quản trị viên cấp tỉnh mới có quyền quản lý đoạn đường hạn chế.",
    )


@router.post("/gis/road-restrictions", response_model=RoadRestrictionItem, status_code=status.HTTP_201_CREATED)
def create_road_restriction(
    payload: RoadRestrictionCreate,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> RoadRestrictionItem:
    canonical_province = normalize_province_name(payload.province) or payload.province
    _enforce_road_restriction_write_access(
        current_user,
        target_province=canonical_province,
        coordinates_to_check=[
            (payload.start_latitude, payload.start_longitude),
            (payload.end_latitude, payload.end_longitude),
        ],
    )

    normalized_payload = payload.model_copy(update={"province": canonical_province})
    return service.create_road_restriction(data=normalized_payload, user_id=current_user.id)


@router.put("/gis/road-restrictions/{restriction_id}", response_model=RoadRestrictionItem)
def update_road_restriction(
    restriction_id: str,
    payload: RoadRestrictionUpdate,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> RoadRestrictionItem:
    existing = service.get_road_restriction_by_id(restriction_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đoạn đường hạn chế",
        )

    if payload.province is not None and not payload.province.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Tỉnh/Thành phố của đoạn đường hạn chế không được để trống.",
        )

    coords_to_check: list[tuple[float, float]] = []
    if payload.start_latitude is not None or payload.start_longitude is not None:
        coords_to_check.append(
            (
                payload.start_latitude if payload.start_latitude is not None else existing.start_latitude,
                payload.start_longitude if payload.start_longitude is not None else existing.start_longitude,
            )
        )
    if payload.end_latitude is not None or payload.end_longitude is not None:
        coords_to_check.append(
            (
                payload.end_latitude if payload.end_latitude is not None else existing.end_latitude,
                payload.end_longitude if payload.end_longitude is not None else existing.end_longitude,
            )
        )

    _enforce_road_restriction_write_access(
        current_user,
        existing_province=existing.province,
        target_province=payload.province if payload.province is not None else None,
        coordinates_to_check=coords_to_check or None,
    )

    if payload.start_date is not None or payload.end_date is not None:
        effective_start = payload.start_date if payload.start_date is not None else existing.start_date
        effective_end = payload.end_date if payload.end_date is not None else existing.end_date
        start_dt = _parse_iso_datetime(effective_start, end_of_day_if_date=False)
        end_dt = _parse_iso_datetime(effective_end, end_of_day_if_date=True)
        if start_dt is not None and end_dt is not None and start_dt > end_dt:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="start_date không được lớn hơn end_date",
            )

    updated = service.update_road_restriction(restriction_id, payload)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể cập nhật đoạn đường hạn chế",
        )
    return updated


@router.patch("/gis/road-restrictions/{restriction_id}/status", response_model=RoadRestrictionItem)
def update_road_restriction_status(
    restriction_id: str,
    payload: RoadRestrictionStatusUpdate,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> RoadRestrictionItem:
    existing = service.get_road_restriction_by_id(restriction_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đoạn đường hạn chế",
        )

    _enforce_road_restriction_write_access(
        current_user,
        existing_province=existing.province,
    )

    if payload.is_active and is_restriction_expired(existing.end_date):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Tuyến đường hạn chế đã quá thời gian kết thúc. Vui lòng gia hạn thời gian kết thúc trước khi kích hoạt lại.",
        )

    updated = service.update_road_restriction_status(restriction_id, payload.is_active)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể cập nhật trạng thái đoạn đường",
        )
    return updated


@router.delete("/gis/road-restrictions/{restriction_id}")
def delete_road_restriction(
    restriction_id: str,
    current_user: AuthUser = Depends(get_admin_user),
    service: GisService = Depends(get_gis_service),
) -> dict[str, Any]:
    existing = service.get_road_restriction_by_id(restriction_id)
    if not existing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đoạn đường hạn chế",
        )

    _enforce_road_restriction_write_access(
        current_user,
        existing_province=existing.province,
    )

    service.delete_road_restriction(restriction_id)
    return {
        "status": "success",
        "message": "Đã xóa đoạn đường hạn chế thành công",
        "id": restriction_id,
    }


