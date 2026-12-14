import json
import re
import sqlite3
from collections import defaultdict
from typing import Any
from datetime import datetime, timedelta, timezone

from app.config import Settings
from app.modules.auth.dependencies import _infer_province_from_district
from app.modules.gis.provinces_data import (
    PROVINCE_DISTRICT_HIERARCHY,
    build_district_sql_clause,
    build_province_sql_clause,
    infer_province_from_address,
    infer_province_from_coordinates,
    normalize_province_name,
    sync_formatted_address_with_province,
)
from app.modules.gis.road_routing import (
    RESTRICTED_CORRIDOR_RADIUS_METERS,
    compute_polyline_distance_meters,
    get_restriction_schedule_status,
    is_restriction_currently_active,
    is_restriction_expired,
    point_to_polyline_distance_meters,
)
from app.modules.gis.schemas import (
    AdministrativeHierarchyResponse,
    DistrictHierarchyItem,
    GeoJsonPointGeometry,
    GisReportClusterItem,
    ProvinceHierarchyItem,
    ReportGeoJsonFeature,
    ReportGeoJsonFeatureCollection,
    ReportGeoJsonProperties,
    RoadRestrictionCreate,
    RoadRestrictionItem,
    RoadRestrictionUpdate,
)
from app.modules.reports.priority_calculator import compute_priority_assessment
from app.modules.reports.repository_constants import parse_detections_json
from app.modules.reports.schemas import ReportMapListResponse, ReportMapPoint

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

SQL_DAMAGE_LABEL_EXPRESSION = f"""
CASE {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION}
    WHEN 'D00' THEN 'Nứt dọc'
    WHEN 'D10' THEN 'Nứt ngang'
    WHEN 'D20' THEN 'Nứt da cá sấu'
    WHEN 'D40' THEN 'Ổ gà'
    ELSE NULL
END
""".strip()

SQL_PRIMARY_CONFIDENCE_EXPRESSION = """
CAST(json_extract(reports.detections_json, '$.detections[0].confidence') AS REAL)
""".strip()

SQL_GIS_SELECT = f"""
SELECT
    reports.id,
    reports.user_id,
    reports.image_path,
    reports.latitude,
    reports.longitude,
    reports.gps_accuracy,
    reports.location_source,
    reports.location_recorded_at,
    reports.note,
    reports.ai_status,
    reports.detections_json,
    reports.corrected_damage_type,
    reports.field_verified_damage_type,
    reports.field_priority,
    reports.is_ai_overridden,
    reports.created_at,
    reports.updated_at,
    reports.road_name,
    reports.ward,
    reports.district,
    reports.province,
    reports.formatted_address,
    {SQL_STATUS_EXPRESSION} AS normalized_status,
    {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} AS effective_damage_type,
    {SQL_DAMAGE_LABEL_EXPRESSION} AS effective_damage_label,
    {SQL_PRIMARY_CONFIDENCE_EXPRESSION} AS primary_confidence
FROM reports
""".strip()


class GisRepository:
    def __init__(self, connection: Any, settings: Settings) -> None:
        self.connection = connection
        self.settings = settings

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
        where_clauses, params = self._build_search_filters(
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
        )

        if self.settings.gis_backend == "postgis":
            rows = self._search_report_features_postgis(
                where_clauses=where_clauses,
                params=params,
                bbox=bbox,
                limit=limit,
            )
        else:
            rows = self._search_report_features_sqlite(
                where_clauses=where_clauses,
                params=params,
                limit=limit,
            )

        features = [self._row_to_feature(row) for row in rows]
        if len(rows) < limit:
            aggregate = self._compute_aggregate_from_rows(rows)
        else:
            aggregate = self._get_search_aggregate(
                where_clauses=where_clauses,
                params=params,
            )
        return ReportGeoJsonFeatureCollection(
            features=features,
            bbox=aggregate["bbox"],
            query_bbox=bbox,
            matched_total=aggregate["matched_total"],
            pending_count=aggregate["pending_count"],
            processing_count=aggregate["processing_count"],
            repaired_count=aggregate["repaired_count"],
            top_damage_type=aggregate["top_damage_type"],
            top_damage_label=aggregate["top_damage_label"],
        )

    @staticmethod
    def _compute_aggregate_from_rows(rows: list[Any]) -> dict[str, object]:
        matched_total = len(rows)
        if matched_total == 0:
            return {
                "matched_total": 0,
                "pending_count": 0,
                "processing_count": 0,
                "repaired_count": 0,
                "bbox": None,
                "top_damage_type": None,
                "top_damage_label": None,
            }

        pending_count = 0
        processing_count = 0
        repaired_count = 0
        min_lng = float("inf")
        min_lat = float("inf")
        max_lng = float("-inf")
        max_lat = float("-inf")
        damage_counts: dict[tuple[str, str | None], int] = defaultdict(int)

        for row in rows:
            st = row["normalized_status"]
            if st == "pending":
                pending_count += 1
            elif st == "processing":
                processing_count += 1
            elif st == "repaired":
                repaired_count += 1

            lng = float(row["longitude"])
            lat = float(row["latitude"])
            if lng < min_lng:
                min_lng = lng
            if lng > max_lng:
                max_lng = lng
            if lat < min_lat:
                min_lat = lat
            if lat > max_lat:
                max_lat = lat

            dt = row["effective_damage_type"]
            if dt and str(dt).strip():
                damage_counts[(str(dt).strip(), row["effective_damage_label"])] += 1

        top_damage_type = None
        top_damage_label = None
        if damage_counts:
            (top_damage_type, top_damage_label), _ = min(
                damage_counts.items(),
                key=lambda item: (-item[1], item[0][0]),
            )

        return {
            "matched_total": matched_total,
            "pending_count": pending_count,
            "processing_count": processing_count,
            "repaired_count": repaired_count,
            "bbox": (min_lng, min_lat, max_lng, max_lat),
            "top_damage_type": top_damage_type,
            "top_damage_label": top_damage_label,
        }

    def _build_search_filters(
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
    ) -> tuple[list[str], list[object]]:
        where_clauses: list[str] = []
        params: list[object] = []

        if user_id:
            where_clauses.append("reports.user_id = ?")
            params.append(user_id)

        normalized_status = self._normalize_status(status)
        if normalized_status:
            where_clauses.append(f"{SQL_STATUS_EXPRESSION} = ?")
            params.append(normalized_status)

        normalized_damage_type = (damage_type or "").strip().upper()
        if normalized_damage_type:
            where_clauses.append(f"{SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} = ?")
            params.append(normalized_damage_type)

        if province and province.strip():
            prov_clause, prov_params = build_province_sql_clause(province, "reports")
            if prov_clause:
                where_clauses.append(prov_clause)
                params.extend(prov_params)

        if district and district.strip():
            dist_clause, dist_params = build_district_sql_clause(district, "reports")
            if dist_clause:
                where_clauses.append(dist_clause)
                params.extend(dist_params)

        if ward and ward.strip():
            raw_w = ward.strip()
            w = raw_w.lower()
            clean_w = w
            clean_raw_w = raw_w
            for prefix in ["phường ", "xã ", "thị trấn ", "đặc khu "]:
                if clean_w.startswith(prefix):
                    clean_w = clean_w[len(prefix):].strip()
                    clean_raw_w = raw_w[len(prefix):].strip()
                    break
            where_clauses.append(
                "(TRIM(COALESCE(reports.ward, '')) = ? "
                "OR TRIM(COALESCE(reports.ward, '')) LIKE ? "
                "OR LOWER(TRIM(COALESCE(reports.ward, ''))) = ? "
                "OR LOWER(TRIM(COALESCE(reports.ward, ''))) = ? "
                "OR LOWER(TRIM(COALESCE(reports.ward, ''))) LIKE ?)"
            )
            params.extend([raw_w, f"%{clean_raw_w}%", w, clean_w, f"%{clean_w}%"])

        if road_name and road_name.strip():
            raw_r = road_name.strip()
            r = raw_r.lower()
            clean_r = r
            clean_raw_r = raw_r
            for prefix in ["đường ", "đại lộ ", "quốc lộ ", "hẻm "]:
                if clean_r.startswith(prefix):
                    clean_r = clean_r[len(prefix):].strip()
                    clean_raw_r = raw_r[len(prefix):].strip()
                    break
            where_clauses.append(
                "(COALESCE(reports.road_name, '') LIKE ? "
                "OR COALESCE(reports.formatted_address, '') LIKE ? "
                "OR LOWER(COALESCE(reports.road_name, '')) LIKE ? "
                "OR LOWER(COALESCE(reports.road_name, '')) LIKE ? "
                "OR LOWER(COALESCE(reports.formatted_address, '')) LIKE ?)"
            )
            params.extend([f"%{clean_raw_r}%", f"%{clean_raw_r}%", f"%{r}%", f"%{clean_r}%", f"%{clean_r}%"])

        if exclude_repaired:
            where_clauses.append(f"{SQL_STATUS_EXPRESSION} <> 'repaired'")

        if exclude_rejected:
            where_clauses.append(f"{SQL_STATUS_EXPRESSION} <> 'rejected'")

        if period_days is not None:
            threshold = (datetime.now(timezone.utc) - timedelta(days=int(period_days))).isoformat()
            where_clauses.append("reports.created_at >= ?")
            params.append(threshold)

        if bbox:
            min_lng, min_lat, max_lng, max_lat = bbox
            if self.settings.gis_backend == "postgis":
                where_clauses.append(
                    f"ST_Intersects(reports.geom, ST_MakeEnvelope(?, ?, ?, ?, {self.settings.gis_srid}))"
                )
                params.extend([min_lng, min_lat, max_lng, max_lat])
            else:
                where_clauses.append("reports.longitude BETWEEN ? AND ?")
                params.extend([min_lng, max_lng])
                where_clauses.append("reports.latitude BETWEEN ? AND ?")
                params.extend([min_lat, max_lat])

        return where_clauses, params


    def _search_report_features_sqlite(
        self,
        *,
        where_clauses: list[str],
        params: list[object],
        limit: int,
    ) -> list[sqlite3.Row]:
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        return self.connection.execute(
            f"""
            {SQL_GIS_SELECT}
            {where_sql}
            ORDER BY reports.created_at DESC
            LIMIT ?
            """,
            [*params, limit],
        ).fetchall()

    def _search_report_features_postgis(
        self,
        *,
        where_clauses: list[str],
        params: list[object],
        bbox: tuple[float, float, float, float] | None,
        limit: int,
    ) -> list[sqlite3.Row]:
        # PostGIS-ready SQL path. Requires table reports.geom geometry(Point, 4326).
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        return self.connection.execute(
            f"""
            {SQL_GIS_SELECT}
            {where_sql}
            ORDER BY reports.created_at DESC
            LIMIT ?
            """,
            [*params, limit],
        ).fetchall()

    @staticmethod
    def _normalize_status(status: str | None) -> str | None:
        normalized = (status or "").strip().lower()
        if not normalized:
            return None
        if normalized in ("pending_verification", "manual_review_required"):
            return "pending"
        if normalized in ("verified", "in_progress"):
            return "processing"
        if normalized in ("resolved", "done"):
            return "repaired"
        return normalized

    def _get_search_aggregate(
        self,
        *,
        where_clauses: list[str],
        params: list[object],
    ) -> dict[str, object]:
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        aggregate_row = self.connection.execute(
            f"""
            SELECT
                COUNT(*) AS matched_total,
                SUM(CASE WHEN {SQL_STATUS_EXPRESSION} = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN {SQL_STATUS_EXPRESSION} = 'processing' THEN 1 ELSE 0 END) AS processing_count,
                SUM(CASE WHEN {SQL_STATUS_EXPRESSION} = 'repaired' THEN 1 ELSE 0 END) AS repaired_count,
                MIN(reports.longitude) AS min_longitude,
                MIN(reports.latitude) AS min_latitude,
                MAX(reports.longitude) AS max_longitude,
                MAX(reports.latitude) AS max_latitude
            FROM reports
            {where_sql}
            """,
            params,
        ).fetchone()

        bbox = None
        matched_total = int(aggregate_row["matched_total"]) if aggregate_row and aggregate_row["matched_total"] is not None else 0
        if (
            matched_total > 0
            and aggregate_row["min_longitude"] is not None
            and aggregate_row["min_latitude"] is not None
            and aggregate_row["max_longitude"] is not None
            and aggregate_row["max_latitude"] is not None
        ):
            bbox = (
                float(aggregate_row["min_longitude"]),
                float(aggregate_row["min_latitude"]),
                float(aggregate_row["max_longitude"]),
                float(aggregate_row["max_latitude"]),
            )

        top_damage_row = self.connection.execute(
            f"""
            SELECT
                {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} AS top_damage_type,
                {SQL_DAMAGE_LABEL_EXPRESSION} AS top_damage_label,
                COUNT(*) AS total_count
            FROM reports
            {where_sql}
            GROUP BY {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION}, {SQL_DAMAGE_LABEL_EXPRESSION}
            HAVING {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} IS NOT NULL
                AND TRIM({SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION}) <> ''
            ORDER BY total_count DESC, top_damage_type ASC
            LIMIT 1
            """,
            params,
        ).fetchone()

        return {
            "matched_total": matched_total,
            "pending_count": int(aggregate_row["pending_count"] or 0) if aggregate_row else 0,
            "processing_count": int(aggregate_row["processing_count"] or 0) if aggregate_row else 0,
            "repaired_count": int(aggregate_row["repaired_count"] or 0) if aggregate_row else 0,
            "bbox": bbox,
            "top_damage_type": top_damage_row["top_damage_type"] if top_damage_row else None,
            "top_damage_label": top_damage_row["top_damage_label"] if top_damage_row else None,
        }

    @staticmethod
    def _resolve_row_province_and_address(row: sqlite3.Row) -> tuple[str | None, str | None]:
        row_keys = row.keys() if hasattr(row, "keys") else ()
        raw_district = row["district"] if "district" in row_keys else None
        raw_province = row["province"] if "province" in row_keys else None
        raw_formatted_address = row["formatted_address"] if "formatted_address" in row_keys else None
        effective_province = (
            normalize_province_name(raw_province)
            or _infer_province_from_district(raw_district)
            or infer_province_from_address(raw_formatted_address)
            or infer_province_from_coordinates(row["latitude"], row["longitude"])
            or raw_province
        )
        effective_address = sync_formatted_address_with_province(
            raw_formatted_address,
            effective_province,
            previous_province=raw_province,
        )
        return effective_province, effective_address

    def _compute_row_priority_assessment(self, row: sqlite3.Row):
        row_keys = row.keys() if hasattr(row, "keys") else ()
        raw_det_json = row["detections_json"] if "detections_json" in row_keys else None
        ai_dict = parse_detections_json(raw_det_json)
        field_priority = row["field_priority"] if "field_priority" in row_keys else None
        verified_damage_type = (
            (row["corrected_damage_type"] if "corrected_damage_type" in row_keys else None)
            or (row["field_verified_damage_type"] if "field_verified_damage_type" in row_keys else None)
        )
        return field_priority, compute_priority_assessment(
            ai_dict,
            field_priority=field_priority,
            verified_damage_type=verified_damage_type,
        )

    def _row_to_feature(self, row: sqlite3.Row) -> ReportGeoJsonFeature:
        image_url = self.settings.build_public_upload_url(row["image_path"])
        thumbnail_url = self.settings.build_public_thumbnail_url(row["image_path"])
        effective_province, effective_address = self._resolve_row_province_and_address(row)
        field_priority, priority_assessment = self._compute_row_priority_assessment(row)
        return ReportGeoJsonFeature(
            id=row["id"],
            geometry=GeoJsonPointGeometry(
                coordinates=(float(row["longitude"]), float(row["latitude"])),
            ),
            properties=ReportGeoJsonProperties(
                id=row["id"],
                image_url=image_url,
                thumbnail_url=thumbnail_url,
                user_id=row["user_id"],
                status=row["normalized_status"],
                ai_status=row["ai_status"],
                note=row["note"],
                gps_accuracy=row["gps_accuracy"],
                location_source=row["location_source"],
                location_recorded_at=row["location_recorded_at"],
                damage_type=row["effective_damage_type"],
                damage_label=row["effective_damage_label"],
                road_name=row["road_name"] if "road_name" in row.keys() else None,
                ward=row["ward"] if "ward" in row.keys() else None,
                district=row["district"] if "district" in row.keys() else None,
                province=effective_province,
                formatted_address=effective_address,
                corrected_damage_type=row["corrected_damage_type"],
                is_ai_overridden=bool(row["is_ai_overridden"]),
                confidence=float(row["primary_confidence"]) if row["primary_confidence"] is not None else None,
                field_priority=field_priority,
                priority_assessment=priority_assessment,
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            ),
        )

    def _row_to_map_point(self, row: sqlite3.Row) -> ReportMapPoint:
        image_url = self.settings.build_public_upload_url(row["image_path"])
        thumbnail_url = self.settings.build_public_thumbnail_url(row["image_path"])
        effective_province, effective_address = self._resolve_row_province_and_address(row)
        field_priority, priority_assessment = self._compute_row_priority_assessment(row)
        return ReportMapPoint(
            id=row["id"],
            image_url=image_url,
            thumbnail_url=thumbnail_url,
            latitude=float(row["latitude"]),
            longitude=float(row["longitude"]),
            gps_accuracy=float(row["gps_accuracy"]) if row["gps_accuracy"] is not None else None,
            note=row["note"],
            status=row["normalized_status"],
            damage_type=row["effective_damage_type"],
            damage_label=row["effective_damage_label"],
            road_name=row["road_name"] if "road_name" in row.keys() else None,
            ward=row["ward"] if "ward" in row.keys() else None,
            district=row["district"] if "district" in row.keys() else None,
            province=effective_province,
            formatted_address=effective_address,
            corrected_damage_type=row["corrected_damage_type"],
            is_ai_overridden=bool(row["is_ai_overridden"]),
            confidence=float(row["primary_confidence"]) if row["primary_confidence"] is not None else None,
            field_priority=field_priority,
            priority_assessment=priority_assessment,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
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
        where_clauses, params = self._build_search_filters(
            province=province,
            district=district,
            ward=ward,
            road_name=road_name,
            status=status,
            damage_type=damage_type,
            exclude_repaired=True,
        )
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        rows = self.connection.execute(
            f"""
            {SQL_GIS_SELECT}
            {where_sql}
            ORDER BY reports.created_at DESC
            LIMIT ?
            """,
            [*params, limit],
        ).fetchall()

        items = [self._row_to_map_point(row) for row in rows]
        return ReportMapListResponse(items=items, total=len(items))

    def get_administrative_hierarchy(
        self,
        *,
        province: str | None = None,
        district: str | None = None,
    ) -> AdministrativeHierarchyResponse:
        where_clauses: list[str] = [
            "(TRIM(COALESCE(district, '')) <> '' OR TRIM(COALESCE(ward, '')) <> '' OR TRIM(COALESCE(road_name, '')) <> '')"
        ]
        params: list[object] = []
        if province and province.strip():
            prov_clause, prov_params = build_province_sql_clause(province, "reports")
            if prov_clause:
                where_clauses.append(prov_clause)
                params.extend(prov_params)

        if district and district.strip():
            dist_clause, dist_params = build_district_sql_clause(district, "reports")
            if dist_clause:
                where_clauses.append(dist_clause)
                params.extend(dist_params)

        where_sql = f"WHERE {' AND '.join(where_clauses)}"
        rows = self.connection.execute(
            f"""
            SELECT
                sub.prov_group AS province,
                sub.dist_group AS district,
                sub.ward_group AS ward,
                sub.road_group AS road_name,
                COUNT(*) AS cnt
            FROM (
                SELECT
                    CASE
                        WHEN TRIM(COALESCE(province, '')) <> '' THEN TRIM(province)
                        WHEN TRIM(COALESCE(district, '')) IN ('Thủ Dầu Một', 'Thuận An', 'Dĩ An', 'Bến Cát', 'Tân Uyên', 'Bắc Tân Uyên', 'Bàu Bàng', 'Phú Giáo', 'Dầu Tiếng', 'Thành phố Thủ Dầu Một', 'Thành phố Thuận An', 'Thành phố Dĩ An', 'Thị xã Bến Cát', 'Thành phố Bến Cát', 'Thành phố Tân Uyên') THEN 'TP. Hồ Chí Minh'
                        ELSE 'TP. Hồ Chí Minh'
                    END AS prov_group,
                    COALESCE(NULLIF(TRIM(district), ''), 'Cấp Phường / Xã (Trực thuộc Tỉnh/TP)') AS dist_group,
                    TRIM(ward) AS ward_group,
                    TRIM(road_name) AS road_group
                FROM reports
                {where_sql}
            ) sub
            GROUP BY sub.prov_group, sub.dist_group, sub.ward_group, sub.road_group
            ORDER BY sub.prov_group ASC, sub.dist_group ASC
            """,
            params,
        ).fetchall()

        tree: dict[str, dict[str, dict[str, Any]]] = {}
        canonical_filter_prov = normalize_province_name(province)
        if canonical_filter_prov and canonical_filter_prov in PROVINCE_DISTRICT_HIERARCHY and not district:
            tree[canonical_filter_prov] = {}

        for row in rows:
            prov = normalize_province_name(row["province"]) or row["province"]
            dist = row["district"]
            ward = row["ward"]
            road = row["road_name"]
            cnt = int(row["cnt"])

            if prov not in tree:
                tree[prov] = {}
            if dist not in tree[prov]:
                tree[prov][dist] = {
                    "wards": set(),
                    "roads": set(),
                    "total_reports": 0,
                }

            tree[prov][dist]["total_reports"] += cnt
            if ward:
                tree[prov][dist]["wards"].add(ward)
            if road:
                tree[prov][dist]["roads"].add(road)

        provinces: list[ProvinceHierarchyItem] = []
        for prov_name, dist_dict in sorted(tree.items(), key=lambda x: x[0]):
            districts: list[DistrictHierarchyItem] = []
            for dist_name, d_info in sorted(dist_dict.items(), key=lambda x: x[0]):
                districts.append(
                    DistrictHierarchyItem(
                        name=dist_name,
                        wards=sorted(list(d_info["wards"])),
                        roads=sorted(list(d_info["roads"])),
                        total_reports=d_info["total_reports"],
                    )
                )
            provinces.append(
                ProvinceHierarchyItem(
                    name=prov_name,
                    districts=districts,
                )
            )

        return AdministrativeHierarchyResponse(provinces=provinces)

    def get_report_clusters_dbscan(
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
        normalized_status = (status or "").strip().lower() or None
        normalized_damage = (damage_type or "").strip().upper() or None
        cutoff_iso: str | None = None
        if period_days is not None and period_days > 0:
            cutoff_iso = (datetime.now(timezone.utc) - timedelta(days=period_days)).isoformat()

        if self.settings.gis_backend == "postgis":
            effective_damage_expr = """COALESCE(
                NULLIF(UPPER(TRIM(COALESCE(corrected_damage_type, ''))), ''),
                NULLIF(UPPER(TRIM(COALESCE(field_verified_damage_type, ''))), ''),
                NULLIF(UPPER(TRIM(COALESCE(detections_json->'detections'->0->>'damage_type', ''))), ''),
                'unknown'
            )"""
            where_parts = [
                "reports.geom IS NOT NULL",
                "LOWER(TRIM(COALESCE(reports.status, ''))) NOT IN ('repaired', 'resolved', 'done')",
            ]
            params: list[object] = [eps, min_points]
            if normalized_status:
                if normalized_status == "processing":
                    where_parts.append("LOWER(TRIM(COALESCE(reports.status, ''))) IN ('processing', 'verified', 'in_progress')")
                elif normalized_status == "pending":
                    where_parts.append("LOWER(TRIM(COALESCE(reports.status, ''))) IN ('pending', 'pending_verification', 'manual_review_required')")
                else:
                    where_parts.append("LOWER(TRIM(COALESCE(reports.status, ''))) = ?")
                    params.append(normalized_status)
            if normalized_damage:
                where_parts.append(f"{effective_damage_expr} = ?")
                params.append(normalized_damage)
            if cutoff_iso:
                where_parts.append("reports.created_at >= ?")
                params.append(cutoff_iso)
            if province and province.strip():
                prov_clause, prov_params = build_province_sql_clause(
                    province,
                    table_alias="reports",
                    include_formatted_address=False,
                )
                if prov_clause:
                    where_parts.append(prov_clause)
                    params.extend(prov_params)
            if district and district.strip():
                dist_clause, dist_params = build_district_sql_clause(district, "reports")
                if dist_clause:
                    where_parts.append(dist_clause)
                    params.extend(dist_params)
            if ward and ward.strip():
                w = ward.strip()
                stripped_w = re.sub(r"^(phường|xã|thị trấn|đặc khu)\s+", "", w, flags=re.IGNORECASE).strip()
                where_parts.append(
                    "(TRIM(COALESCE(reports.ward, '')) = ? "
                    "OR LOWER(TRIM(COALESCE(reports.ward, ''))) = ? "
                    "OR LOWER(TRIM(COALESCE(reports.ward, ''))) LIKE ?)"
                )
                params.extend([w, w.lower(), f"%{stripped_w.lower()}%"])
            if road_name and road_name.strip():
                rn = f"%{road_name.strip().lower()}%"
                where_parts.append(
                    "(LOWER(COALESCE(reports.road_name, '')) LIKE ? OR LOWER(COALESCE(reports.formatted_address, '')) LIKE ?)"
                )
                params.extend([rn, rn])

            where_sql = " AND ".join(where_parts)
            sql = f"""
            WITH clustered_points AS (
                SELECT
                    id,
                    geom,
                    status,
                    created_at,
                    {effective_damage_expr} AS effective_damage_type,
                    ST_ClusterDBSCAN(geom, eps := ?, minpoints := ?) OVER () AS cluster_id
                FROM reports
                WHERE {where_sql}
            )
            SELECT
                cluster_id,
                COUNT(*) AS count,
                ST_AsGeoJSON(ST_Centroid(ST_Collect(geom)))::json AS centroid_geojson,
                json_agg(json_build_object(
                    'id', id,
                    'status', status,
                    'latitude', ST_Y(geom),
                    'longitude', ST_X(geom),
                    'damage_type', effective_damage_type,
                    'created_at', created_at
                )) FILTER (WHERE cluster_id IS NULL) AS noise_points,
                json_agg(json_build_object(
                    'id', id,
                    'status', status,
                    'latitude', ST_Y(geom),
                    'longitude', ST_X(geom),
                    'damage_type', effective_damage_type,
                    'created_at', created_at
                )) FILTER (WHERE cluster_id IS NOT NULL) AS cluster_items
            FROM clustered_points
            GROUP BY cluster_id
            ORDER BY count DESC;
            """
            rows = self.connection.execute(sql, tuple(params)).fetchall()

            results: list[GisReportClusterItem] = []
            for row in rows:
                cid = row["cluster_id"]
                centroid = row["centroid_geojson"]
                noise = row["noise_points"]
                cluster_items = row["cluster_items"] if "cluster_items" in row else None

                if isinstance(centroid, str):
                    try:
                        centroid = json.loads(centroid)
                    except Exception:
                        pass
                if isinstance(noise, str):
                    try:
                        noise = json.loads(noise)
                    except Exception:
                        pass
                if isinstance(cluster_items, str):
                    try:
                        cluster_items = json.loads(cluster_items)
                    except Exception:
                        pass

                center_lat = None
                center_lon = None
                if centroid and isinstance(centroid, dict) and "coordinates" in centroid:
                    coords = centroid["coordinates"]
                    if len(coords) >= 2:
                        center_lon = float(coords[0])
                        center_lat = float(coords[1])

                results.append(
                    GisReportClusterItem(
                        cluster_id=int(cid) if cid is not None else None,
                        count=int(row["count"]),
                        centroid_geojson=centroid,
                        center_latitude=center_lat,
                        center_longitude=center_lon,
                        noise_points=noise,
                        items=cluster_items,
                    )
                )
            return results
        else:
            where_clauses = [
                "reports.latitude IS NOT NULL",
                "reports.longitude IS NOT NULL",
                "LOWER(TRIM(COALESCE(reports.status, ''))) NOT IN ('repaired', 'resolved', 'done')",
            ]
            params = []
            if normalized_status:
                if normalized_status == "processing":
                    where_clauses.append("LOWER(TRIM(COALESCE(reports.status, ''))) IN ('processing', 'verified', 'in_progress')")
                elif normalized_status == "pending":
                    where_clauses.append("LOWER(TRIM(COALESCE(reports.status, ''))) IN ('pending', 'pending_verification', 'manual_review_required')")
                else:
                    where_clauses.append("LOWER(TRIM(COALESCE(reports.status, ''))) = ?")
                    params.append(normalized_status)
            if normalized_damage:
                where_clauses.append(f"{SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} = ?")
                params.append(normalized_damage)
            if cutoff_iso:
                where_clauses.append("reports.created_at >= ?")
                params.append(cutoff_iso)
            if province and province.strip():
                prov_clause, prov_params = build_province_sql_clause(
                    province,
                    table_alias="reports",
                    include_formatted_address=False,
                )
                if prov_clause:
                    where_clauses.append(prov_clause)
                    params.extend(prov_params)
            if district and district.strip():
                dist_clause, dist_params = build_district_sql_clause(district, "reports")
                if dist_clause:
                    where_clauses.append(dist_clause)
                    params.extend(dist_params)
            if ward and ward.strip():
                w = ward.strip()
                stripped_w = re.sub(r"^(phường|xã|thị trấn|đặc khu)\s+", "", w, flags=re.IGNORECASE).strip()
                where_clauses.append(
                    "(TRIM(COALESCE(reports.ward, '')) = ? "
                    "OR LOWER(TRIM(COALESCE(reports.ward, ''))) = ? "
                    "OR LOWER(TRIM(COALESCE(reports.ward, ''))) LIKE ?)"
                )
                params.extend([w, w.lower(), f"%{stripped_w.lower()}%"])
            if road_name and road_name.strip():
                rn = f"%{road_name.strip().lower()}%"
                where_clauses.append(
                    "(LOWER(COALESCE(reports.road_name, '')) LIKE ? OR LOWER(COALESCE(reports.formatted_address, '')) LIKE ?)"
                )
                params.extend([rn, rn])

            where_sql = f"WHERE {' AND '.join(where_clauses)}"
            sql = f"""
            SELECT reports.id,
                   reports.latitude,
                   reports.longitude,
                   reports.status,
                   reports.created_at,
                   {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} AS effective_damage_type
            FROM reports
            {where_sql}
            """
            rows = self.connection.execute(sql, tuple(params)).fetchall()
            points = [dict(r) for r in rows]
            if not points:
                return []

            visited: set[int] = set()
            point_cluster: dict[int, int | None] = {}
            cluster_idx = 0

            def get_neighbors(p_idx: int) -> list[int]:
                p = points[p_idx]
                lat_p, lon_p = float(p["latitude"]), float(p["longitude"])
                neighbors = []
                for j, other in enumerate(points):
                    lat_o, lon_o = float(other["latitude"]), float(other["longitude"])
                    dist_deg = ((lat_p - lat_o) ** 2 + (lon_p - lon_o) ** 2) ** 0.5
                    if dist_deg <= eps:
                        neighbors.append(j)
                return neighbors

            for i in range(len(points)):
                if i in visited:
                    continue
                visited.add(i)
                neighbors = get_neighbors(i)
                if len(neighbors) < min_points:
                    point_cluster[i] = None
                else:
                    point_cluster[i] = cluster_idx
                    queue = list(neighbors)
                    for n_idx in queue:
                        if n_idx not in visited:
                            visited.add(n_idx)
                            n_neighbors = get_neighbors(n_idx)
                            if len(n_neighbors) >= min_points:
                                for nn in n_neighbors:
                                    if nn not in queue:
                                        queue.append(nn)
                        if point_cluster.get(n_idx) is None:
                            point_cluster[n_idx] = cluster_idx
                    cluster_idx += 1

            clusters: dict[int, list[dict[str, Any]]] = defaultdict(list)
            noise: list[dict[str, Any]] = []
            for i, p in enumerate(points):
                cid = point_cluster.get(i)
                if cid is not None:
                    clusters[cid].append(p)
                else:
                    noise.append(p)

            results: list[GisReportClusterItem] = []
            for cid, c_points in clusters.items():
                mean_lat = sum(float(p["latitude"]) for p in c_points) / len(c_points)
                mean_lon = sum(float(p["longitude"]) for p in c_points) / len(c_points)
                results.append(
                    GisReportClusterItem(
                        cluster_id=cid,
                        count=len(c_points),
                        centroid_geojson={
                            "type": "Point",
                            "coordinates": [round(mean_lon, 6), round(mean_lat, 6)],
                        },
                        center_latitude=round(mean_lat, 6),
                        center_longitude=round(mean_lon, 6),
                        noise_points=None,
                        items=[
                            {
                                "id": p["id"],
                                "status": p["status"],
                                "latitude": float(p["latitude"]),
                                "longitude": float(p["longitude"]),
                                "damage_type": p["effective_damage_type"],
                                "created_at": p.get("created_at"),
                            }
                            for p in c_points
                        ],
                    )
                )

            if noise:
                mean_lat = sum(float(p["latitude"]) for p in noise) / len(noise)
                mean_lon = sum(float(p["longitude"]) for p in noise) / len(noise)
                results.append(
                    GisReportClusterItem(
                        cluster_id=None,
                        count=len(noise),
                        centroid_geojson={
                            "type": "Point",
                            "coordinates": [round(mean_lon, 6), round(mean_lat, 6)],
                        },
                        center_latitude=round(mean_lat, 6),
                        center_longitude=round(mean_lon, 6),
                        noise_points=[
                            {
                                "id": p["id"],
                                "status": p["status"],
                                "latitude": float(p["latitude"]),
                                "longitude": float(p["longitude"]),
                                "damage_type": p["effective_damage_type"],
                                "created_at": p.get("created_at"),
                            }
                            for p in noise
                        ],
                    )
                )

            results.sort(key=lambda item: item.count, reverse=True)
            return results

    def _restriction_select_columns(self) -> str:
        geom_col = (
            "ST_AsGeoJSON(geom) AS geom_geojson"
            if self.settings.gis_backend == "postgis"
            else "route_coordinates_json"
        )
        return f"""
            id,
            road_name,
            province,
            district,
            ward,
            start_latitude,
            start_longitude,
            end_latitude,
            end_longitude,
            {geom_col},
            route_distance_meters,
            restriction_type,
            severity,
            reason,
            start_date,
            end_date,
            is_active,
            created_by_user_id,
            created_at,
            updated_at
        """

    @staticmethod
    def _normalize_restriction_coords(
        raw_coords: list[Any] | None,
        start_lng: float,
        start_lat: float,
        end_lng: float,
        end_lat: float,
    ) -> list[tuple[float, float]]:
        if raw_coords and len(raw_coords) >= 2:
            cleaned: list[tuple[float, float]] = []
            for pt in raw_coords:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    cleaned.append((float(pt[0]), float(pt[1])))
            if len(cleaned) >= 2:
                return cleaned
        return [(float(start_lng), float(start_lat)), (float(end_lng), float(end_lat))]

    def deactivate_expired_road_restrictions(self, *, now: datetime | None = None) -> int:
        current = now or datetime.now(timezone.utc)
        if current.tzinfo is None:
            current = current.replace(tzinfo=timezone.utc)

        active_val = True if self.settings.gis_backend == "postgis" else 1
        rows = self.connection.execute(
            """
            SELECT id, end_date
            FROM road_restrictions
            WHERE is_active = ? AND end_date IS NOT NULL
            """,
            (active_val,),
        ).fetchall()

        expired_ids = [
            str(row["id"])
            for row in rows
            if is_restriction_expired(row["end_date"], now=current)
        ]
        if not expired_ids:
            return 0

        placeholders = ", ".join("?" for _ in expired_ids)
        if self.settings.gis_backend == "postgis":
            sql = (
                f"UPDATE road_restrictions "
                f"SET is_active = FALSE, updated_at = NOW() "
                f"WHERE id IN ({placeholders})"
            )
            params: tuple[Any, ...] = tuple(expired_ids)
        else:
            now_iso = current.isoformat()
            sql = (
                f"UPDATE road_restrictions "
                f"SET is_active = 0, updated_at = ? "
                f"WHERE id IN ({placeholders})"
            )
            params = (now_iso, *expired_ids)

        self.connection.execute(sql, params)
        self.connection.commit()
        return len(expired_ids)

    def get_road_restrictions(
        self,
        *,
        province: str | None = None,
        district: str | None = None,
        is_active: bool | None = None,
        currently_effective: bool | None = None,
        restriction_type: str | None = None,
    ) -> list[RoadRestrictionItem]:
        self.deactivate_expired_road_restrictions()

        where_clauses: list[str] = []
        params: list[Any] = []

        if province:
            clause, p_params = build_province_sql_clause(
                province,
                table_alias="road_restrictions",
                include_formatted_address=False,
            )
            where_clauses.append(clause)
            params.extend(p_params)

        if district and district.strip():
            dist_clause, dist_params = build_district_sql_clause(district, "road_restrictions")
            if dist_clause:
                where_clauses.append(dist_clause)
                params.extend(dist_params)

        if is_active is not None:
            if self.settings.gis_backend == "postgis":
                where_clauses.append("road_restrictions.is_active = ?")
                params.append(bool(is_active))
            else:
                where_clauses.append("road_restrictions.is_active = ?")
                params.append(1 if is_active else 0)

        if restriction_type:
            where_clauses.append("road_restrictions.restriction_type = ?")
            params.append(restriction_type.strip())

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        sql = f"""
        SELECT
            {self._restriction_select_columns()}
        FROM road_restrictions
        {where_sql}
        ORDER BY created_at DESC
        """
        rows = self.connection.execute(sql, tuple(params)).fetchall()
        items = [self._row_to_road_restriction(row) for row in rows]
        if currently_effective is not None:
            items = [item for item in items if item.is_currently_effective is currently_effective]
        return items

    def get_road_restriction_by_id(self, restriction_id: str) -> RoadRestrictionItem | None:
        self.deactivate_expired_road_restrictions()
        sql = f"""
        SELECT
            {self._restriction_select_columns()}
        FROM road_restrictions
        WHERE id = ?
        """
        row = self.connection.execute(sql, (restriction_id,)).fetchone()
        if not row:
            return None
        return self._row_to_road_restriction(row)

    def create_road_restriction(
        self,
        item_id: str,
        data: RoadRestrictionCreate,
        user_id: str | None = None,
    ) -> RoadRestrictionItem:
        now_iso = datetime.now(timezone.utc).isoformat()
        start_date = data.start_date or now_iso
        end_date = data.end_date
        canonical_province = normalize_province_name(data.province) or data.province
        coords = self._normalize_restriction_coords(
            data.coordinates,
            data.start_longitude,
            data.start_latitude,
            data.end_longitude,
            data.end_latitude,
        )
        route_distance_m = (
            float(data.route_distance_meters)
            if data.route_distance_meters is not None
            else compute_polyline_distance_meters(coords)
        )

        if self.settings.gis_backend == "postgis":
            geojson_str = json.dumps({"type": "LineString", "coordinates": coords})
            sql = """
            INSERT INTO road_restrictions (
                id, road_name, province, district, ward,
                start_latitude, start_longitude, end_latitude, end_longitude,
                geom, route_distance_meters, restriction_type, severity, reason,
                start_date, end_date, is_active, created_by_user_id,
                created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ST_SetSRID(ST_GeomFromGeoJSON(?), 4326),
                ?, ?, ?, ?,
                ?, ?, ?, ?,
                NOW(), NOW()
            )
            """
            params = (
                item_id, data.road_name, canonical_province, data.district, data.ward,
                data.start_latitude, data.start_longitude, data.end_latitude, data.end_longitude,
                geojson_str,
                route_distance_m, data.restriction_type, data.severity, data.reason,
                start_date, end_date, bool(data.is_active), user_id,
            )
        else:
            coords_json = json.dumps(coords)
            sql = """
            INSERT INTO road_restrictions (
                id, road_name, province, district, ward,
                start_latitude, start_longitude, end_latitude, end_longitude,
                route_coordinates_json, route_distance_meters,
                restriction_type, severity, reason,
                start_date, end_date, is_active, created_by_user_id,
                created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?
            )
            """
            params = (
                item_id, data.road_name, canonical_province, data.district, data.ward,
                data.start_latitude, data.start_longitude, data.end_latitude, data.end_longitude,
                coords_json, route_distance_m,
                data.restriction_type, data.severity, data.reason,
                start_date, end_date, 1 if data.is_active else 0, user_id,
                now_iso, now_iso,
            )

        self.connection.execute(sql, params)
        self.connection.commit()
        created = self.get_road_restriction_by_id(item_id)
        if not created:
            raise RuntimeError(f"Failed to create road restriction {item_id}")
        return created

    def update_road_restriction(
        self,
        restriction_id: str,
        data: RoadRestrictionUpdate,
    ) -> RoadRestrictionItem | None:
        existing = self.get_road_restriction_by_id(restriction_id)
        if not existing:
            return None

        updates: list[str] = []
        params: list[Any] = []

        if data.road_name is not None:
            updates.append("road_name = ?")
            params.append(data.road_name)
        if data.province is not None:
            updates.append("province = ?")
            params.append(normalize_province_name(data.province) or data.province)
        if data.district is not None:
            updates.append("district = ?")
            params.append(data.district)
        if data.ward is not None:
            updates.append("ward = ?")
            params.append(data.ward)
        if data.restriction_type is not None:
            updates.append("restriction_type = ?")
            params.append(data.restriction_type)
        if data.severity is not None:
            updates.append("severity = ?")
            params.append(data.severity)
        if data.reason is not None:
            updates.append("reason = ?")
            params.append(data.reason)
        if data.start_date is not None:
            updates.append("start_date = ?")
            params.append(data.start_date)
        if data.end_date is not None:
            updates.append("end_date = ?")
            params.append(data.end_date)
        if data.is_active is not None:
            updates.append("is_active = ?")
            params.append(bool(data.is_active) if self.settings.gis_backend == "postgis" else (1 if data.is_active else 0))

        geom_touched = any(
            v is not None
            for v in (
                data.start_latitude,
                data.start_longitude,
                data.end_latitude,
                data.end_longitude,
                data.coordinates,
            )
        )
        if geom_touched:
            s_lat = data.start_latitude if data.start_latitude is not None else existing.start_latitude
            s_lng = data.start_longitude if data.start_longitude is not None else existing.start_longitude
            e_lat = data.end_latitude if data.end_latitude is not None else existing.end_latitude
            e_lng = data.end_longitude if data.end_longitude is not None else existing.end_longitude
            coords = self._normalize_restriction_coords(
                data.coordinates if data.coordinates is not None else existing.coordinates,
                s_lng,
                s_lat,
                e_lng,
                e_lat,
            )
            dist_m = (
                float(data.route_distance_meters)
                if data.route_distance_meters is not None
                else compute_polyline_distance_meters(coords)
            )
            updates.extend(["start_latitude = ?", "start_longitude = ?", "end_latitude = ?", "end_longitude = ?"])
            params.extend([s_lat, s_lng, e_lat, e_lng])
            if self.settings.gis_backend == "postgis":
                updates.append("geom = ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)")
                params.append(json.dumps({"type": "LineString", "coordinates": coords}))
            else:
                updates.append("route_coordinates_json = ?")
                params.append(json.dumps(coords))
            updates.append("route_distance_meters = ?")
            params.append(dist_m)
        elif data.route_distance_meters is not None:
            updates.append("route_distance_meters = ?")
            params.append(float(data.route_distance_meters))

        if self.settings.gis_backend == "postgis":
            updates.append("updated_at = NOW()")
        else:
            updates.append("updated_at = ?")
            params.append(datetime.now(timezone.utc).isoformat())

        params.append(restriction_id)
        sql = f"UPDATE road_restrictions SET {', '.join(updates)} WHERE id = ?"
        self.connection.execute(sql, tuple(params))
        self.connection.commit()
        return self.get_road_restriction_by_id(restriction_id)

    def update_road_restriction_status(
        self,
        restriction_id: str,
        is_active: bool,
    ) -> RoadRestrictionItem | None:
        updates = ["is_active = ?"]
        params = [bool(is_active) if self.settings.gis_backend == "postgis" else (1 if is_active else 0)]
        if self.settings.gis_backend == "postgis":
            updates.append("updated_at = NOW()")
        else:
            updates.append("updated_at = ?")
            params.append(datetime.now(timezone.utc).isoformat())

        params.append(restriction_id)
        sql = f"UPDATE road_restrictions SET {', '.join(updates)} WHERE id = ?"
        self.connection.execute(sql, tuple(params))
        self.connection.commit()
        return self.get_road_restriction_by_id(restriction_id)

    def delete_road_restriction(self, restriction_id: str) -> bool:
        sql = "DELETE FROM road_restrictions WHERE id = ?"
        self.connection.execute(sql, (restriction_id,))
        self.connection.commit()
        return True

    def _row_to_road_restriction(self, row: Any) -> RoadRestrictionItem:
        row_keys = set(row.keys()) if hasattr(row, "keys") else set()
        start_lat = float(row["start_latitude"])
        start_lng = float(row["start_longitude"])
        end_lat = float(row["end_latitude"])
        end_lng = float(row["end_longitude"])

        raw_coords = None
        if "geom_geojson" in row_keys and row["geom_geojson"]:
            try:
                geom_obj = (
                    json.loads(row["geom_geojson"])
                    if isinstance(row["geom_geojson"], str)
                    else row["geom_geojson"]
                )
                if isinstance(geom_obj, dict) and isinstance(geom_obj.get("coordinates"), list):
                    raw_coords = geom_obj["coordinates"]
            except (TypeError, ValueError, json.JSONDecodeError):
                raw_coords = None
        elif "route_coordinates_json" in row_keys and row["route_coordinates_json"]:
            try:
                parsed = (
                    json.loads(row["route_coordinates_json"])
                    if isinstance(row["route_coordinates_json"], str)
                    else row["route_coordinates_json"]
                )
                if isinstance(parsed, list):
                    raw_coords = parsed
            except (TypeError, ValueError, json.JSONDecodeError):
                raw_coords = None

        coordinates = self._normalize_restriction_coords(
            raw_coords,
            start_lng,
            start_lat,
            end_lng,
            end_lat,
        )
        dist_raw = row["route_distance_meters"] if "route_distance_meters" in row_keys else None
        route_distance_m = (
            float(dist_raw)
            if dist_raw is not None
            else compute_polyline_distance_meters(coordinates)
        )
        raw_province = str(row["province"])
        canonical_province = normalize_province_name(raw_province) or raw_province
        start_date_str = str(row["start_date"])
        end_date_str = str(row["end_date"]) if row["end_date"] else None
        active_flag = bool(row["is_active"])
        is_effective = is_restriction_currently_active(active_flag, start_date_str, end_date_str)
        schedule_status = get_restriction_schedule_status(active_flag, start_date_str, end_date_str)

        return RoadRestrictionItem(
            id=str(row["id"]),
            road_name=str(row["road_name"]),
            province=canonical_province,
            district=str(row["district"]) if row["district"] else None,
            ward=str(row["ward"]) if row["ward"] else None,
            start_latitude=start_lat,
            start_longitude=start_lng,
            end_latitude=end_lat,
            end_longitude=end_lng,
            coordinates=coordinates,
            route_distance_meters=route_distance_m,
            restriction_type=str(row["restriction_type"]),
            severity=str(row["severity"]),
            reason=str(row["reason"]),
            start_date=start_date_str,
            end_date=end_date_str,
            is_active=active_flag,
            is_currently_effective=is_effective,
            schedule_status=schedule_status,
            created_by_user_id=str(row["created_by_user_id"]) if row["created_by_user_id"] else None,
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    def find_active_restrictions_near_point(
        self,
        latitude: float,
        longitude: float,
        radius_meters: float = RESTRICTED_CORRIDOR_RADIUS_METERS,
    ) -> list[tuple[RoadRestrictionItem, float]]:
        self.deactivate_expired_road_restrictions()
        prefilter_meters = max(float(radius_meters) * 3.0, 200.0)
        if self.settings.gis_backend == "postgis":
            sql = f"""
            SELECT
                {self._restriction_select_columns()}
            FROM road_restrictions
            WHERE road_restrictions.is_active = ?
              AND (
                  road_restrictions.geom IS NULL
                  OR ST_DWithin(
                      road_restrictions.geom::geography,
                      ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography,
                      ?
                  )
              )
            ORDER BY created_at DESC
            """
            rows = self.connection.execute(
                sql,
                (True, float(longitude), float(latitude), prefilter_meters),
            ).fetchall()
        else:
            sql = f"""
            SELECT
                {self._restriction_select_columns()}
            FROM road_restrictions
            WHERE road_restrictions.is_active = 1
            ORDER BY created_at DESC
            """
            rows = self.connection.execute(sql).fetchall()

        matches: list[tuple[RoadRestrictionItem, float]] = []
        for row in rows:
            item = self._row_to_road_restriction(row)
            if not is_restriction_currently_active(item.is_active, item.start_date, item.end_date):
                continue
            dist_m = point_to_polyline_distance_meters(latitude, longitude, item.coordinates)
            if dist_m <= radius_meters:
                matches.append((item, round(dist_m, 1)))

        matches.sort(key=lambda pair: pair[1])
        return matches


RESTRICTION_TYPE_LABELS: dict[str, str] = {
    "under_maintenance": "Đang thi công sửa chữa",
    "full_closure": "Cấm toàn bộ phương tiện",
    "heavy_vehicle_ban": "Cấm xe tải / tải trọng lớn",
    "lane_closure": "Thu hẹp làn chạy",
    "speed_limit": "Hạn chế tốc độ",
    "road_closed": "Cấm lưu thông",
    "construction": "Thi công sửa chữa",
    "flooded": "Ngập úng / sạt lở",
}


def get_restriction_type_label(restriction_type: str) -> str:
    key = str(restriction_type or "").strip()
    return RESTRICTION_TYPE_LABELS.get(key, key or "Vùng hạn chế")


def build_restricted_report_block_message(restriction: RoadRestrictionItem) -> str:
    type_label = get_restriction_type_label(restriction.restriction_type)
    reason_text = restriction.reason.strip() if restriction.reason else ""
    reason_suffix = f": {reason_text}" if reason_text else ""
    return (
        f'Không thể gửi báo cáo vì ảnh/vị trí phản ánh nằm trong vùng hạn chế '
        f'"{restriction.road_name}" ({type_label}{reason_suffix}).'
    )


