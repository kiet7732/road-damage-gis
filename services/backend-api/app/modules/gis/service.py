import uuid
from app.modules.auth.schemas import AuthUser
from app.modules.gis.road_routing import (
    RESTRICTED_CORRIDOR_RADIUS_METERS,
    preview_best_road_route,
    snap_point_to_road,
)
from app.modules.gis.schemas import (
    AdministrativeHierarchyResponse,
    GisReportClusterItem,
    ReportGeoJsonFeatureCollection,
    RestrictedZoneCheckResponse,
    RestrictedZoneMatch,
    RoadRestrictionCreate,
    RoadRestrictionItem,
    RoadRestrictionListResponse,
    RoadRestrictionUpdate,
    RoadRoutePreviewRequest,
    RoadRoutePreviewResponse,
    RoadSnapRequest,
    RoadSnapResponse,
)
from app.modules.gis.repository import (
    GisRepository,
    build_restricted_report_block_message,
    get_restriction_type_label,
)
from app.modules.notifications.repository import NotificationRepository
from app.modules.reports.schemas import ReportMapListResponse


class GisService:
    def __init__(self, repository: GisRepository) -> None:
        self.repository = repository

    def search_report_features(
        self,
        *,
        user_id: str | None = None,
        status: str | None = None,
        damage_type: str | None = None,
        province: str | None = None,
        district: str | None = None,
        ward: str | None = None,
        road_name: str | None = None,
        period_days: int | None = None,
        exclude_repaired: bool = False,
        exclude_rejected: bool = False,
        bbox: tuple[float, float, float, float] | None = None,
        limit: int = 500,
    ) -> ReportGeoJsonFeatureCollection:
        return self.repository.search_report_features(
            user_id=user_id,
            status=status,
            damage_type=damage_type,
            province=province,
            district=district,
            ward=ward,
            road_name=road_name,
            period_days=period_days,
            exclude_repaired=exclude_repaired,
            exclude_rejected=exclude_rejected,
            bbox=bbox,
            limit=limit,
        )

    def get_administrative_hierarchy(
        self,
        *,
        province: str | None = None,
        district: str | None = None,
    ) -> AdministrativeHierarchyResponse:
        return self.repository.get_administrative_hierarchy(
            province=province,
            district=district,
        )

    def get_map_points(
        self,
        *,
        province: str | None = None,
        district: str | None = None,
        ward: str | None = None,
        road_name: str | None = None,
        status: str | None = None,
        damage_type: str | None = None,
        limit: int = 1500,
    ) -> ReportMapListResponse:
        return self.repository.get_map_points(
            province=province,
            district=district,
            ward=ward,
            road_name=road_name,
            status=status,
            damage_type=damage_type,
            limit=limit,
        )

    def get_report_clusters(
        self,
        *,
        eps: float = 0.001,
        min_points: int = 5,
        status: str | None = None,
        damage_type: str | None = None,
        period_days: int | None = None,
        province: str | None = None,
        district: str | None = None,
        ward: str | None = None,
        road_name: str | None = None,
    ) -> list[GisReportClusterItem]:
        return self.repository.get_report_clusters_dbscan(
            eps=eps,
            min_points=min_points,
            status=status,
            damage_type=damage_type,
            period_days=period_days,
            province=province,
            district=district,
            ward=ward,
            road_name=road_name,
        )

    def get_road_restrictions(
        self,
        *,
        province: str | None = None,
        district: str | None = None,
        is_active: bool | None = None,
        currently_effective: bool | None = None,
        restriction_type: str | None = None,
    ) -> RoadRestrictionListResponse:
        items = self.repository.get_road_restrictions(
            province=province,
            district=district,
            is_active=is_active,
            currently_effective=currently_effective,
            restriction_type=restriction_type,
        )
        return RoadRestrictionListResponse(total=len(items), items=items)

    def get_road_restriction_by_id(self, restriction_id: str) -> RoadRestrictionItem | None:
        return self.repository.get_road_restriction_by_id(restriction_id)

    def snap_road_point(self, data: RoadSnapRequest) -> RoadSnapResponse:
        snapped = snap_point_to_road(data.latitude, data.longitude)
        return RoadSnapResponse(**snapped)

    def preview_road_restriction_route(
        self,
        data: RoadRoutePreviewRequest,
    ) -> RoadRoutePreviewResponse:
        route = preview_best_road_route(
            data.start_latitude,
            data.start_longitude,
            data.end_latitude,
            data.end_longitude,
        )
        return RoadRoutePreviewResponse(**route)

    def create_road_restriction(
        self,
        data: RoadRestrictionCreate,
        user_id: str | None = None,
    ) -> RoadRestrictionItem:
        enriched = data
        if not data.coordinates or len(data.coordinates) < 2:
            preview = preview_best_road_route(
                data.start_latitude,
                data.start_longitude,
                data.end_latitude,
                data.end_longitude,
            )
            enriched = data.model_copy(
                update={
                    "start_latitude": preview["start_latitude"],
                    "start_longitude": preview["start_longitude"],
                    "end_latitude": preview["end_latitude"],
                    "end_longitude": preview["end_longitude"],
                    "coordinates": preview["coordinates"],
                    "route_distance_meters": preview["distance_meters"],
                    "road_name": data.road_name or preview.get("road_name") or "Đoạn đường hạn chế",
                    "province": data.province or preview.get("province") or "",
                    "district": data.district if data.district is not None else preview.get("district"),
                    "ward": data.ward if data.ward is not None else preview.get("ward"),
                }
            )
        item_id = f"restr-{uuid.uuid4().hex[:12]}"
        return self.repository.create_road_restriction(item_id=item_id, data=enriched, user_id=user_id)

    def update_road_restriction(
        self,
        restriction_id: str,
        data: RoadRestrictionUpdate,
    ) -> RoadRestrictionItem | None:
        return self.repository.update_road_restriction(restriction_id, data)

    def update_road_restriction_status(
        self,
        restriction_id: str,
        is_active: bool,
    ) -> RoadRestrictionItem | None:
        return self.repository.update_road_restriction_status(restriction_id, is_active)

    def delete_road_restriction(self, restriction_id: str) -> bool:
        return self.repository.delete_road_restriction(restriction_id)

    def check_point_in_restricted_zone(
        self,
        *,
        latitude: float,
        longitude: float,
        current_user: AuthUser,
        notify_if_restricted: bool = False,
        radius_meters: float = RESTRICTED_CORRIDOR_RADIUS_METERS,
    ) -> RestrictedZoneCheckResponse:
        matches = self.repository.find_active_restrictions_near_point(
            latitude=latitude,
            longitude=longitude,
            radius_meters=radius_meters,
        )
        if not matches:
            return RestrictedZoneCheckResponse(
                is_restricted=False,
                radius_meters=radius_meters,
            )

        restriction, distance_m = matches[0]
        type_label = get_restriction_type_label(restriction.restriction_type)
        message = build_restricted_report_block_message(restriction)

        notification_id: int | None = None
        if notify_if_restricted and (current_user.role or "").strip().lower() in {"reporter", "citizen", "user"}:
            notif_repo = NotificationRepository(self.repository.connection, self.repository.settings)
            created_notif = notif_repo.create_notification(
                user_id=current_user.id,
                notification_type="restricted_area_report_blocked",
                title="Không thể gửi báo cáo tại vùng hạn chế",
                message=message,
                metadata={
                    "restriction_id": restriction.id,
                    "road_name": restriction.road_name,
                    "restriction_type": restriction.restriction_type,
                    "restriction_type_label": type_label,
                    "severity": restriction.severity,
                    "reason": restriction.reason,
                    "distance_meters": distance_m,
                    "latitude": latitude,
                    "longitude": longitude,
                    "source": "precheck",
                },
                deduplicate_window_seconds=300,
                deduplicate_key=restriction.id,
                commit=True,
            )
            notification_id = created_notif.id

        return RestrictedZoneCheckResponse(
            is_restricted=True,
            radius_meters=radius_meters,
            message=message,
            matched_restriction=RestrictedZoneMatch(
                id=restriction.id,
                road_name=restriction.road_name,
                province=restriction.province,
                district=restriction.district,
                restriction_type=restriction.restriction_type,
                restriction_type_label=type_label,
                severity=restriction.severity,
                reason=restriction.reason,
                distance_meters=distance_m,
                start_date=restriction.start_date,
                end_date=restriction.end_date,
            ),
            notification_id=notification_id,
        )


