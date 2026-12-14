import json
import sqlite3
from datetime import datetime, timezone
from uuid import uuid4

from app.provinces_data import build_province_sql_clause
from app.modules.reports.repository_constants import (
    AUTO_RELEASE_WINDOW,
    CHECKIN_MAX_ACCURACY_METERS,
    CHECKIN_NEAR_THRESHOLD_METERS,
    CLAIM_STATUS_ACTIVE,
    CLAIM_STATUS_EXPIRED,
    CLAIM_STATUS_RELEASED,
    CLAIM_STATUS_REVOKED,
    FIELD_STATUS_AVAILABLE,
    FIELD_STATUS_CLAIMED,
    FIELD_STATUS_COMPLETED,
    FIELD_STATUS_IN_PROGRESS,
    FIELD_STATUS_IN_PROGRESS_VARIANTS,
    FIELD_STATUS_SURVEY_COMPLETED,
    FIELD_STATUS_SURVEYED_VARIANTS,
    SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION,
    SQL_PRIMARY_CONFIDENCE_EXPRESSION,
    SQL_STATUS_EXPRESSION,
    normalize_field_status,
    parse_detections_json,
)
from app.modules.reports.schemas import (
    AiDetectionResult,
    EngineerAttachmentResponse,
    EngineerReportResponse,
    EngineerTimelineItem,
)


class ReportEngineerMixin:
    """Field engineer assignment, claims, check-in, survey, and timeline operations."""

    @staticmethod
    def _sql_non_terminal_report_clause(table_prefix: str = "reports.") -> str:
        return (
            f"LOWER(TRIM(COALESCE({table_prefix}status, ''))) "
            "NOT IN ('rejected', 'repaired', 'resolved', 'done')"
        )

    def _sql_no_ai_damage_clause(self, table_prefix: str = "reports.") -> str:
        if getattr(self, "settings", None) and self.settings.gis_backend == "postgis":
            detections_count_expr = f"COALESCE(({table_prefix}detections_json->>'detections_count')::int, 0) = 0"
        else:
            detections_count_expr = (
                f"COALESCE(CAST(json_extract({table_prefix}detections_json, '$.detections_count') AS INTEGER), 0) = 0"
            )

        return f"""(
            LOWER(TRIM(COALESCE({table_prefix}ai_status, ''))) = 'no_damage_detected'
            OR {detections_count_expr}
        )"""

    def _sql_survey_eligible_clause(self, table_prefix: str = "reports.") -> str:
        return f"({self._sql_non_terminal_report_clause(table_prefix)} AND {self._sql_no_ai_damage_clause(table_prefix)})"

    def _sql_engineer_report_access_clause(
        self,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        table_alias: str = "reports",
        allow_terminal_for_history: bool = False,
    ) -> tuple[str, list[object]]:
        prefix = f"{table_alias}." if table_alias else ""
        clauses: list[str] = []
        params: list[object] = []

        if engineer_province and engineer_province.strip():
            prov_clause, prov_params = build_province_sql_clause(
                engineer_province,
                table_alias=table_alias,
            )
            if prov_clause:
                clauses.append(prov_clause)
                params.extend(prov_params)

        non_terminal = self._sql_non_terminal_report_clause(prefix)
        no_ai_damage = self._sql_no_ai_damage_clause(prefix)

        history_action_clause = f"""(
            {prefix}claimed_by_engineer_id = ?
            OR EXISTS (
                SELECT 1
                FROM report_engineer_actions rea
                WHERE rea.report_id = {prefix}id
                  AND (
                    (rea.engineer_id = ? AND rea.action_type IN ('claim', 'check_in', 'save_survey_draft', 'submit_survey', 'release_claim'))
                    OR (rea.action_type = 'admin_revoke' AND CAST(rea.action_payload_json AS TEXT) LIKE ?)
                  )
            )
        )"""
        revoked_payload_pattern = f'%"{engineer_id}"%'

        if allow_terminal_for_history:
            clauses.append(
                f"""(
                    {history_action_clause}
                    OR ({non_terminal} AND ({prefix}assigned_engineer_id = ? OR ({prefix}assigned_engineer_id IS NULL AND {no_ai_damage})))
                )"""
            )
            params.extend([engineer_id, engineer_id, revoked_payload_pattern, engineer_id])
        else:
            clauses.append(non_terminal)
            clauses.append(
                f"""(
                    {prefix}assigned_engineer_id = ?
                    OR ({prefix}assigned_engineer_id IS NULL AND {no_ai_damage})
                )"""
            )
            params.append(engineer_id)

        return " AND ".join(clauses), params

    def list_engineer_reports(
        self,
        *,
        scope: str,
        engineer_id: str,
        engineer_province: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[EngineerReportResponse], int]:
        self.expire_stale_claims(updated_at=datetime.now(timezone.utc).isoformat())
        where_clauses: list[str] = []
        params: list[object] = []
        normalized_scope = scope.strip().lower()

        if engineer_province and engineer_province.strip():
            prov_clause, prov_params = build_province_sql_clause(
                engineer_province,
                table_alias="reports",
            )
            if prov_clause:
                where_clauses.append(prov_clause)
                params.extend(prov_params)

        if normalized_scope == "available":
            where_clauses.append(self._sql_non_terminal_report_clause("reports."))
            where_clauses.append(self._sql_no_ai_damage_clause("reports."))
            where_clauses.append("reports.survey_completed_at IS NULL")
            where_clauses.append(
                """
                LOWER(TRIM(COALESCE(reports.field_status, ''))) IN ('', 'available', ?) AND
                (
                    reports.claimed_by_engineer_id IS NULL OR
                    reports.claim_status IS NULL OR
                    LOWER(TRIM(reports.claim_status)) NOT IN (?, 'claimed')
                ) AND
                (
                    reports.assigned_engineer_id IS NULL OR
                    reports.assigned_engineer_id = ?
                )
                """.strip()
            )
            params.extend([FIELD_STATUS_AVAILABLE, CLAIM_STATUS_ACTIVE, engineer_id])
        elif normalized_scope == "assigned":
            excluded_assigned_statuses = tuple(
                {FIELD_STATUS_IN_PROGRESS, "in_progress", *FIELD_STATUS_SURVEYED_VARIANTS}
            )
            placeholders = ", ".join(["?"] * len(excluded_assigned_statuses))
            where_clauses.append(self._sql_non_terminal_report_clause("reports."))
            where_clauses.append("reports.assigned_engineer_id = ?")
            params.append(engineer_id)
            where_clauses.append("reports.survey_completed_at IS NULL")
            where_clauses.append(
                f"LOWER(TRIM(COALESCE(reports.field_status, ?))) NOT IN ({placeholders})"
            )
            params.extend([FIELD_STATUS_AVAILABLE, *excluded_assigned_statuses])
        elif normalized_scope in {"in-progress", "in_progress"}:
            placeholders = ", ".join(["?"] * len(FIELD_STATUS_IN_PROGRESS_VARIANTS))
            where_clauses.append(self._sql_non_terminal_report_clause("reports."))
            where_clauses.append("reports.claimed_by_engineer_id = ?")
            params.append(engineer_id)
            where_clauses.append("reports.survey_completed_at IS NULL")
            where_clauses.append(
                f"LOWER(TRIM(COALESCE(reports.field_status, ?))) IN ({placeholders})"
            )
            params.extend([FIELD_STATUS_AVAILABLE, *FIELD_STATUS_IN_PROGRESS_VARIANTS])
        elif normalized_scope == "history":
            where_clauses.append(
                """
                (
                    (
                        reports.claimed_by_engineer_id = ? AND (
                            reports.survey_completed_at IS NOT NULL OR
                            LOWER(TRIM(COALESCE(reports.claim_status, ''))) IN (?, ?)
                        )
                    )
                    OR EXISTS (
                        SELECT 1
                        FROM report_engineer_actions rea
                        WHERE rea.report_id = reports.id
                          AND (
                            (rea.engineer_id = ? AND rea.action_type IN ('claim', 'check_in', 'save_survey_draft', 'submit_survey', 'release_claim'))
                            OR (rea.action_type = 'admin_revoke' AND CAST(rea.action_payload_json AS TEXT) LIKE ?)
                          )
                    )
                )
                """.strip()
            )
            params.extend([engineer_id, CLAIM_STATUS_REVOKED, CLAIM_STATUS_RELEASED, engineer_id, f'%"{engineer_id}"%'])
        else:
            raise ValueError(f"Unsupported engineer scope: {scope}")

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        total_row = self.connection.execute(
            f"SELECT COUNT(*) AS total FROM reports {where_sql}",
            params,
        ).fetchone()
        rows = self.connection.execute(
            f"""
            {self._engineer_report_select_sql()}
            {where_sql}
            ORDER BY reports.updated_at DESC, reports.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
        return [self._row_to_engineer_report(row, engineer_id=engineer_id, scope=normalized_scope) for row in rows], int(total_row["total"] if total_row else 0)

    def get_engineer_report(
        self,
        report_id: str,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        expire_claims: bool = True,
    ) -> EngineerReportResponse | None:
        if expire_claims:
            self.expire_stale_claims(updated_at=datetime.now(timezone.utc).isoformat())
        access_clause, access_params = self._sql_engineer_report_access_clause(
            engineer_id=engineer_id,
            engineer_province=engineer_province,
            table_alias="reports",
            allow_terminal_for_history=True,
        )
        row = self.connection.execute(
            f"""
            {self._engineer_report_select_sql()}
            WHERE reports.id = ?
              AND {access_clause}
            LIMIT 1
            """,
            (report_id, *access_params),
        ).fetchone()
        if row is None:
            return None
        return self._row_to_engineer_report(row, engineer_id=engineer_id, scope=None)

    def assign_engineer(
        self,
        report_id: str,
        *,
        engineer_id: str,
        actor_id: str,
        updated_at: str,
    ) -> EngineerReportResponse | None:
        existing = self.connection.execute(
            "SELECT claimed_by_engineer_id, assigned_engineer_id, status FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if existing is None:
            return None
        existing_status = (existing["status"] or "").strip().lower()
        if existing_status in {"rejected", "repaired", "resolved", "done"}:
            return None

        previous_claimer = existing["claimed_by_engineer_id"]
        previous_assignee = existing["assigned_engineer_id"]
        had_other_engineer = bool(
            (previous_claimer and previous_claimer != engineer_id)
            or (previous_assignee and previous_assignee != engineer_id)
        )
        reset_flag = 1 if had_other_engineer else 0
        coord_reset_sql = (
            "field_checked_in_geom = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_geom END,"
            if getattr(self, "settings", None) and self.settings.gis_backend == "postgis"
            else (
                "field_checked_in_latitude = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_latitude END,\n"
                "                field_checked_in_longitude = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_longitude END,"
            )
        )
        coord_reset_params: tuple[int, ...] = (reset_flag,) if getattr(self, "settings", None) and self.settings.gis_backend == "postgis" else (reset_flag, reset_flag)

        cursor = self.connection.execute(
            f"""
            UPDATE reports
            SET assigned_engineer_id = ?,
                admin_approved_for_survey = 1,
                claim_source = 'admin_assignment',
                claimed_by_engineer_id = CASE WHEN ? = 1 THEN NULL ELSE claimed_by_engineer_id END,
                claimed_at = CASE WHEN ? = 1 THEN NULL ELSE claimed_at END,
                claim_expires_at = CASE WHEN ? = 1 THEN NULL ELSE claim_expires_at END,
                claim_status = CASE WHEN ? = 1 THEN NULL ELSE claim_status END,
                field_status = CASE WHEN ? = 1 THEN ? ELSE field_status END,
                {coord_reset_sql}
                field_checked_in_accuracy = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_accuracy END,
                field_checked_in_distance_meters = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_distance_meters END,
                field_checked_in_at = CASE WHEN ? = 1 THEN NULL ELSE field_checked_in_at END,
                survey_started_at = CASE WHEN ? = 1 THEN NULL ELSE survey_started_at END,
                survey_completed_at = CASE WHEN ? = 1 THEN NULL ELSE survey_completed_at END,
                field_verified_damage_type = CASE WHEN ? = 1 THEN NULL ELSE field_verified_damage_type END,
                field_severity = CASE WHEN ? = 1 THEN NULL ELSE field_severity END,
                field_priority = CASE WHEN ? = 1 THEN NULL ELSE field_priority END,
                field_note = CASE WHEN ? = 1 THEN NULL ELSE field_note END,
                updated_at = ?
            WHERE id = ?
              AND {self._sql_non_terminal_report_clause("")}
            """,
            (
                engineer_id,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                FIELD_STATUS_AVAILABLE,
                *coord_reset_params,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                reset_flag,
                updated_at,
                report_id,
            ),
        )
        if cursor.rowcount <= 0:
            return None
        if had_other_engineer and (previous_claimer or previous_assignee):
            self._insert_engineer_action(
                report_id=report_id,
                engineer_id=actor_id,
                action_type="admin_revoke",
                payload={
                    "previous_engineer_id": previous_claimer,
                    "previous_assigned_engineer_id": previous_assignee,
                    "reason": "reassigned",
                },
                created_at=updated_at,
            )
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=actor_id,
            action_type="admin_assign",
            payload={
                "assigned_engineer_id": engineer_id,
                "cleared_previous_claimer_id": previous_claimer if had_other_engineer else None,
                "previous_assigned_engineer_id": previous_assignee if had_other_engineer else None,
            },
            created_at=updated_at,
        )
        self.connection.commit()
        return self.get_engineer_report(report_id, engineer_id=engineer_id)

    def revoke_engineer(self, report_id: str, *, actor_id: str, updated_at: str) -> None:
        report = self.connection.execute(
            "SELECT claimed_by_engineer_id, assigned_engineer_id FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        coord_reset_sql = (
            "field_checked_in_geom = NULL,"
            if getattr(self, "settings", None) and self.settings.gis_backend == "postgis"
            else (
                "field_checked_in_latitude = NULL,\n"
                "                field_checked_in_longitude = NULL,"
            )
        )
        self.connection.execute(
            f"""
            UPDATE reports
            SET assigned_engineer_id = NULL,
                claimed_by_engineer_id = NULL,
                claimed_at = NULL,
                claim_expires_at = NULL,
                claim_status = ?,
                field_status = ?,
                {coord_reset_sql}
                field_checked_in_accuracy = NULL,
                field_checked_in_distance_meters = NULL,
                field_checked_in_at = NULL,
                survey_started_at = NULL,
                survey_completed_at = NULL,
                field_verified_damage_type = NULL,
                field_severity = NULL,
                field_priority = NULL,
                field_note = NULL,
                updated_at = ?
            WHERE id = ?
            """,
            (CLAIM_STATUS_REVOKED, FIELD_STATUS_AVAILABLE, updated_at, report_id),
        )
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=actor_id,
            action_type="admin_revoke",
            payload={
                "previous_engineer_id": report["claimed_by_engineer_id"] if report else None,
                "previous_assigned_engineer_id": report["assigned_engineer_id"] if report else None,
            },
            created_at=updated_at,
        )
        self.connection.commit()

    def claim_engineer_report(
        self,
        report_id: str,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        updated_at: str,
    ) -> EngineerReportResponse | None:
        self.expire_stale_claims(updated_at=updated_at)
        claim_expires_at = (datetime.fromisoformat(updated_at.replace("Z", "+00:00")) + AUTO_RELEASE_WINDOW).isoformat()
        access_clause, access_params = self._sql_engineer_report_access_clause(
            engineer_id=engineer_id,
            engineer_province=engineer_province,
            table_alias="",
            allow_terminal_for_history=False,
        )
        is_postgis = getattr(self, "settings", None) and self.settings.gis_backend == "postgis"
        # Clear any leftover check-in / survey state from a revoked or previous claim so the new claim starts cleanly.
        stale_reset_condition = "claimed_by_engineer_id IS NULL OR claimed_by_engineer_id != ? OR LOWER(TRIM(COALESCE(claim_status, ''))) IN (?, ?, ?)"
        stale_coord_sql = (
            f"field_checked_in_geom = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_geom END,"
            if is_postgis
            else (
                f"field_checked_in_latitude = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_latitude END,\n"
                f"                field_checked_in_longitude = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_longitude END,"
            )
        )
        stale_reset_params_single = (
            engineer_id,
            CLAIM_STATUS_REVOKED,
            CLAIM_STATUS_RELEASED,
            CLAIM_STATUS_EXPIRED,
        )
        coord_params = stale_reset_params_single if is_postgis else (*stale_reset_params_single, *stale_reset_params_single)

        cursor = self.connection.execute(
            f"""
            UPDATE reports
            SET claimed_by_engineer_id = ?,
                claimed_at = ?,
                claim_expires_at = ?,
                claim_status = ?,
                claim_source = CASE
                    WHEN assigned_engineer_id = ? THEN 'admin_assignment'
                    ELSE 'self_claim'
                END,
                field_status = ?,
                {stale_coord_sql}
                field_checked_in_accuracy = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_accuracy END,
                field_checked_in_distance_meters = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_distance_meters END,
                field_checked_in_at = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE field_checked_in_at END,
                survey_started_at = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE survey_started_at END,
                survey_completed_at = CASE WHEN ({stale_reset_condition}) THEN NULL ELSE survey_completed_at END,
                updated_at = ?
            WHERE id = ?
              AND (
                  claimed_by_engineer_id IS NULL OR
                  claimed_by_engineer_id = ? OR
                  LOWER(TRIM(COALESCE(claim_status, ''))) NOT IN (?, 'claimed')
              )
              AND {access_clause}
            """,
            (
                engineer_id,
                updated_at,
                claim_expires_at,
                CLAIM_STATUS_ACTIVE,
                engineer_id,
                FIELD_STATUS_CLAIMED,
                *coord_params,
                *stale_reset_params_single,
                *stale_reset_params_single,
                *stale_reset_params_single,
                *stale_reset_params_single,
                *stale_reset_params_single,
                updated_at,
                report_id,
                engineer_id,
                CLAIM_STATUS_ACTIVE,
                *access_params,
            ),
        )
        if cursor.rowcount <= 0:
            return None
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="claim",
            payload={"claim_expires_at": claim_expires_at},
            created_at=updated_at,
        )
        self.connection.commit()
        return self.get_engineer_report(
            report_id,
            engineer_id=engineer_id,
            engineer_province=engineer_province,
        )

    def release_engineer_claim(
        self,
        report_id: str,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        updated_at: str,
    ) -> EngineerReportResponse | None:
        prov_where = ""
        prov_params: list[object] = []
        if engineer_province and engineer_province.strip():
            prov_clause, prov_params = build_province_sql_clause(
                engineer_province,
                table_alias="",
            )
            if prov_clause:
                prov_where = f" AND {prov_clause}"

        cursor = self.connection.execute(
            f"""
            UPDATE reports
            SET claimed_by_engineer_id = NULL,
                claimed_at = NULL,
                claim_expires_at = NULL,
                claim_status = ?,
                field_status = ?,
                updated_at = ?
            WHERE id = ?
              AND claimed_by_engineer_id = ?
              AND field_checked_in_at IS NULL
              AND survey_started_at IS NULL
              AND survey_completed_at IS NULL
              AND {self._sql_non_terminal_report_clause("")}
              {prov_where}
            """,
            (CLAIM_STATUS_RELEASED, FIELD_STATUS_AVAILABLE, updated_at, report_id, engineer_id, *prov_params),
        )
        if cursor.rowcount <= 0:
            return None
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="release_claim",
            payload=None,
            created_at=updated_at,
        )
        self.connection.commit()
        return self.get_engineer_report(
            report_id,
            engineer_id=engineer_id,
            engineer_province=engineer_province,
        )

    def log_rejected_check_in(
        self,
        *,
        report_id: str,
        engineer_id: str,
        reason: str,
        payload: dict,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="check_in_rejected",
            payload={
                **payload,
                "rejection_reason": reason,
            },
            created_at=now,
        )
        self.connection.commit()

    def check_in_engineer_report(
        self,
        report_id: str,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        latitude: float,
        longitude: float,
        gps_accuracy: float,
        source: str | None,
        is_mocked: bool = False,
        client_distance_meters: float | None = None,
        updated_at: str,
    ) -> EngineerReportResponse | None:
        access_clause, access_params = self._sql_engineer_report_access_clause(
            engineer_id=engineer_id,
            engineer_province=engineer_province,
            table_alias="",
            allow_terminal_for_history=False,
        )
        report = self.connection.execute(
            f"""
            SELECT latitude,
                   longitude,
                   claimed_by_engineer_id,
                   assigned_engineer_id
            FROM reports
            WHERE id = ?
              AND {access_clause}
            """,
            (report_id, *access_params),
        ).fetchone()
        if report is None:
            return None
        claimed_by_engineer_id = report["claimed_by_engineer_id"]
        assigned_engineer_id = report["assigned_engineer_id"]
        if claimed_by_engineer_id and claimed_by_engineer_id != engineer_id:
            return None
        if claimed_by_engineer_id is None and assigned_engineer_id not in (None, engineer_id):
            return None

        distance = self.calculate_report_distance(report_id, latitude, longitude)
        if distance is None:
            distance = self._distance_meters(latitude, longitude, float(report["latitude"]), float(report["longitude"]))

        fallback_claim_source = "admin_assignment" if assigned_engineer_id == engineer_id else "self_claim"

        if self.settings.gis_backend == "postgis":
            cursor = self.connection.execute(
                f"""
                UPDATE reports
                SET claimed_by_engineer_id = COALESCE(claimed_by_engineer_id, ?),
                    claimed_at = COALESCE(claimed_at, ?),
                    claim_status = ?,
                    claim_source = COALESCE(NULLIF(claim_source, ''), ?),
                    field_checked_in_geom = ST_SetSRID(ST_MakePoint(?, ?), 4326),
                    field_checked_in_accuracy = ?,
                    field_checked_in_distance_meters = ?,
                    field_checked_in_at = ?,
                    field_status = ?,
                    survey_started_at = COALESCE(survey_started_at, ?),
                    updated_at = ?
                WHERE id = ?
                  AND survey_completed_at IS NULL
                  AND {access_clause}
                  AND (
                        claimed_by_engineer_id = ? OR
                        (claimed_by_engineer_id IS NULL AND (assigned_engineer_id IS NULL OR assigned_engineer_id = ?))
                  )
                """,
                (
                    engineer_id,
                    updated_at,
                    CLAIM_STATUS_ACTIVE,
                    fallback_claim_source,
                    longitude,
                    latitude,
                    gps_accuracy,
                    distance,
                    updated_at,
                    FIELD_STATUS_IN_PROGRESS,
                    updated_at,
                    updated_at,
                    report_id,
                    *access_params,
                    engineer_id,
                    engineer_id,
                ),
            )
        else:
            cursor = self.connection.execute(
                f"""
                UPDATE reports
                SET claimed_by_engineer_id = COALESCE(claimed_by_engineer_id, ?),
                    claimed_at = COALESCE(claimed_at, ?),
                    claim_status = ?,
                    claim_source = COALESCE(NULLIF(claim_source, ''), ?),
                    field_checked_in_latitude = ?,
                    field_checked_in_longitude = ?,
                    field_checked_in_accuracy = ?,
                    field_checked_in_distance_meters = ?,
                    field_checked_in_at = ?,
                    field_status = ?,
                    survey_started_at = COALESCE(survey_started_at, ?),
                    updated_at = ?
                WHERE id = ?
                  AND survey_completed_at IS NULL
                  AND {access_clause}
                  AND (
                        claimed_by_engineer_id = ? OR
                        (claimed_by_engineer_id IS NULL AND (assigned_engineer_id IS NULL OR assigned_engineer_id = ?))
                  )
                """,
                (
                    engineer_id,
                    updated_at,
                    CLAIM_STATUS_ACTIVE,
                    fallback_claim_source,
                    latitude,
                    longitude,
                    gps_accuracy,
                    distance,
                    updated_at,
                    FIELD_STATUS_IN_PROGRESS,
                    updated_at,
                    updated_at,
                    report_id,
                    *access_params,
                    engineer_id,
                    engineer_id,
                ),
            )
        if cursor.rowcount <= 0:
            return None
        quality = self._checkin_quality(distance, gps_accuracy)
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="check_in",
            payload={
                "latitude": latitude,
                "longitude": longitude,
                "gps_accuracy": gps_accuracy,
                "distance_meters": distance,
                "client_distance_meters": client_distance_meters,
                "is_mocked": is_mocked,
                "source": source,
                "quality": quality,
            },
            created_at=updated_at,
        )
        self.connection.commit()
        return self.get_engineer_report(
            report_id,
            engineer_id=engineer_id,
            engineer_province=engineer_province,
        )

    def update_engineer_survey(
        self,
        report_id: str,
        *,
        engineer_id: str,
        engineer_province: str | None = None,
        verified_damage_type: str | None,
        severity: str | None,
        priority: str | None,
        note: str | None,
        update_note: bool = False,
        submit: bool,
        updated_at: str,
    ) -> EngineerReportResponse | None:
        prov_where = ""
        prov_params: list[object] = []
        if engineer_province and engineer_province.strip():
            prov_clause, prov_params = build_province_sql_clause(
                engineer_province,
                table_alias="",
            )
            if prov_clause:
                prov_where = f" AND {prov_clause}"

        note_sql = "field_note = ?," if update_note else "field_note = COALESCE(?, field_note),"
        cursor = self.connection.execute(
            f"""
            UPDATE reports
            SET field_verified_damage_type = COALESCE(?, field_verified_damage_type),
                field_severity = COALESCE(?, field_severity),
                field_priority = COALESCE(?, field_priority),
                {note_sql}
                field_status = CASE
                    WHEN ? = 1 THEN ?
                    WHEN field_checked_in_at IS NOT NULL THEN ?
                    ELSE field_status
                END,
                survey_started_at = CASE
                    WHEN field_checked_in_at IS NOT NULL THEN COALESCE(survey_started_at, ?)
                    ELSE survey_started_at
                END,
                survey_completed_at = CASE WHEN ? = 1 THEN ? ELSE survey_completed_at END,
                updated_at = ?
            WHERE id = ?
              AND claimed_by_engineer_id = ?
              AND survey_completed_at IS NULL
              AND {self._sql_non_terminal_report_clause("")}
              {prov_where}
            """,
            (
                verified_damage_type,
                severity,
                priority,
                note,
                1 if submit else 0,
                FIELD_STATUS_SURVEY_COMPLETED,
                FIELD_STATUS_IN_PROGRESS,
                updated_at,
                1 if submit else 0,
                updated_at,
                updated_at,
                report_id,
                engineer_id,
                *prov_params,
            ),
        )
        if cursor.rowcount <= 0:
            return None
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="submit_survey" if submit else "save_survey_draft",
            payload={
                "verified_damage_type": verified_damage_type,
                "severity": severity,
                "priority": priority,
                "note": note,
            },
            created_at=updated_at,
        )
        self.connection.commit()
        return self.get_engineer_report(
            report_id,
            engineer_id=engineer_id,
            engineer_province=engineer_province,
        )

    def add_engineer_attachment(
        self,
        report_id: str,
        *,
        engineer_id: str,
        file_url: str,
        original_filename: str | None,
        content_type: str | None,
        note: str | None,
        created_at: str,
        commit: bool = True,
    ) -> EngineerAttachmentResponse:
        attachment_id = str(uuid4())
        payload = {
            "attachment_id": attachment_id,
            "file_url": file_url,
            "original_filename": original_filename,
            "content_type": content_type,
            "note": note,
        }
        self._insert_engineer_action(
            report_id=report_id,
            engineer_id=engineer_id,
            action_type="upload_attachment",
            payload=payload,
            created_at=created_at,
            action_id=attachment_id,
        )
        if commit:
            self.connection.commit()
        return EngineerAttachmentResponse(
            id=attachment_id,
            file_url=file_url,
            original_filename=original_filename,
            content_type=content_type,
            note=note,
            created_at=created_at,
        )

    def list_engineer_timeline(self, report_id: str) -> list[EngineerTimelineItem]:
        rows = self.connection.execute(
            """
            SELECT actions.*, users.full_name AS engineer_name
            FROM report_engineer_actions AS actions
            LEFT JOIN users ON users.id = actions.engineer_id
            WHERE actions.report_id = ?
            ORDER BY actions.created_at DESC
            """,
            (report_id,),
        ).fetchall()
        items: list[EngineerTimelineItem] = []
        for row in rows:
            payload = None
            if row["action_payload_json"]:
                if isinstance(row["action_payload_json"], dict):
                    payload = row["action_payload_json"]
                else:
                    try:
                        payload = json.loads(row["action_payload_json"])
                    except json.JSONDecodeError:
                        payload = None
            items.append(
                EngineerTimelineItem(
                    id=row["id"],
                    report_id=row["report_id"],
                    engineer_id=row["engineer_id"],
                    engineer_name=row["engineer_name"],
                    action_type=row["action_type"],
                    action_payload_json=payload,
                    created_at=row["created_at"],
                )
            )
        return items

    @staticmethod
    def _parse_iso_utc(raw: str | None) -> datetime | None:
        if not raw:
            return None
        text = str(raw).strip()
        if not text:
            return None
        if text.endswith("Z"):
            text = f"{text[:-1]}+00:00"
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            return None
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)

    def expire_stale_claims(self, *, updated_at: str) -> int:
        current_dt = self._parse_iso_utc(updated_at) or datetime.now(timezone.utc)
        rows = self.connection.execute(
            """
            SELECT id, claim_expires_at
            FROM reports
            WHERE claim_expires_at IS NOT NULL
              AND field_checked_in_at IS NULL
              AND survey_started_at IS NULL
              AND survey_completed_at IS NULL
              AND LOWER(TRIM(COALESCE(claim_status, ''))) = ?
            """,
            (CLAIM_STATUS_ACTIVE,),
        ).fetchall()

        expired_pairs = [
            (str(row["id"]), str(row["claim_expires_at"]))
            for row in rows
            if (exp_dt := self._parse_iso_utc(row["claim_expires_at"])) is not None and exp_dt < current_dt
        ]
        if not expired_pairs:
            return 0

        total_updated = 0
        for exp_id, exp_ts in expired_pairs:
            cursor = self.connection.execute(
                """
                UPDATE reports
                SET claimed_by_engineer_id = NULL,
                    claimed_at = NULL,
                    claim_expires_at = NULL,
                    claim_status = ?,
                    field_status = ?,
                    updated_at = ?
                WHERE id = ?
                  AND claim_expires_at = ?
                  AND field_checked_in_at IS NULL
                  AND survey_started_at IS NULL
                  AND survey_completed_at IS NULL
                  AND LOWER(TRIM(COALESCE(claim_status, ''))) = ?
                """,
                (CLAIM_STATUS_EXPIRED, FIELD_STATUS_AVAILABLE, updated_at, exp_id, exp_ts, CLAIM_STATUS_ACTIVE),
            )
            total_updated += int(cursor.rowcount)
        if total_updated > 0:
            self.connection.commit()
        return total_updated

    def _row_to_engineer_report(
        self,
        row: sqlite3.Row,
        *,
        engineer_id: str,
        scope: str | None,
    ) -> EngineerReportResponse:
        raw_ai_result = parse_detections_json(row["detections_json"])
        row_keys = row.keys() if hasattr(row, "keys") else ()
        attachments = self._list_engineer_attachments(row["id"])
        field_status = normalize_field_status(row["field_status"])
        normalized_status = row["normalized_status"] or self._normalize_status(row["status"])
        is_terminal = normalized_status in {"repaired", "rejected"}
        claimed_by_me = row["claimed_by_engineer_id"] == engineer_id
        assigned_to_me = row["assigned_engineer_id"] == engineer_id
        is_survey_done = bool(row["survey_completed_at"]) or field_status in {
            FIELD_STATUS_SURVEY_COMPLETED,
            FIELD_STATUS_COMPLETED,
        }
        can_claim = (
            not is_terminal
            and not is_survey_done
            and field_status == FIELD_STATUS_AVAILABLE
            and (row["claimed_by_engineer_id"] is None or claimed_by_me)
            and (row["assigned_engineer_id"] is None or assigned_to_me)
        )
        can_release_claim = (
            not is_terminal
            and claimed_by_me
            and row["field_checked_in_at"] is None
            and row["survey_started_at"] is None
            and not is_survey_done
        )
        can_check_in = (
            not is_terminal
            and claimed_by_me
            and row["field_checked_in_at"] is None
            and not is_survey_done
        )
        can_submit_survey = not is_terminal and claimed_by_me and row["field_checked_in_at"] is not None
        history_bucket = None
        history_at = None
        if row["survey_completed_at"]:
            history_bucket = "submitted"
            history_at = row["survey_completed_at"]
        elif (row["claim_status"] or "").strip().lower() in {CLAIM_STATUS_REVOKED, CLAIM_STATUS_RELEASED, CLAIM_STATUS_EXPIRED} or (scope or "").strip().lower() == "history":
            history_bucket = "revoked"
            history_at = row["updated_at"]

        payload = {
            "id": row["id"],
            "image_url": self.settings.build_public_upload_url(row["image_path"]),
            "thumbnail_url": self.settings.build_public_thumbnail_url(row["image_path"]),
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "gps_accuracy": row["gps_accuracy"],
            "location_source": row["location_source"],
            "location_recorded_at": row["location_recorded_at"],
            "note": row["note"],
            "corrected_damage_type": row["corrected_damage_type"],
            "road_name": row["road_name"] if "road_name" in row_keys else None,
            "ward": row["ward"] if "ward" in row_keys else None,
            "district": row["district"] if "district" in row_keys else None,
            "province": row["province"] if "province" in row_keys else None,
            "formatted_address": row["formatted_address"] if "formatted_address" in row_keys else None,
            "ai_status": row["ai_status"],
            "status": row["normalized_status"] or self._normalize_status(row["status"]),
            "ai_result": AiDetectionResult.model_validate(raw_ai_result),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "assigned_engineer_id": row["assigned_engineer_id"],
            "assigned_engineer_name": row["assigned_engineer_name"],
            "claimed_by_engineer_id": row["claimed_by_engineer_id"],
            "claimed_by_engineer_name": row["claimed_by_engineer_name"],
            "claimed_at": row["claimed_at"],
            "claim_expires_at": row["claim_expires_at"],
            "claim_status": row["claim_status"],
            "claim_source": row["claim_source"],
            "field_status": field_status,
            "survey_started_at": row["survey_started_at"],
            "survey_completed_at": row["survey_completed_at"],
            "field_verified_damage_type": row["field_verified_damage_type"],
            "field_severity": row["field_severity"],
            "field_priority": row["field_priority"],
            "field_note": row["field_note"],
            "field_checked_in_latitude": row["field_checked_in_latitude"],
            "field_checked_in_longitude": row["field_checked_in_longitude"],
            "field_checked_in_accuracy": row["field_checked_in_accuracy"],
            "field_checked_in_distance_meters": row["field_checked_in_distance_meters"],
            "field_checked_in_at": row["field_checked_in_at"],
            "field_checkin_quality": self._checkin_quality(row["field_checked_in_distance_meters"], row["field_checked_in_accuracy"]),
            "field_checkin_warning_code": self._checkin_warning_code(row["field_checked_in_distance_meters"], row["field_checked_in_accuracy"]),
            "history_bucket": history_bucket,
            "history_at": history_at,
            "can_claim": can_claim,
            "can_release_claim": can_release_claim,
            "can_check_in": can_check_in,
            "can_submit_survey": can_submit_survey,
            "attachments": attachments,
        }
        return EngineerReportResponse(**payload)

    def _engineer_report_select_sql(self) -> str:
        return f"""
        SELECT
            reports.*,
            {SQL_STATUS_EXPRESSION} AS normalized_status,
            {SQL_EFFECTIVE_DAMAGE_TYPE_EXPRESSION} AS effective_damage_type,
            {SQL_PRIMARY_CONFIDENCE_EXPRESSION} AS primary_confidence,
            assigned_user.full_name AS assigned_engineer_name,
            claimed_user.full_name AS claimed_by_engineer_name
        FROM reports
        LEFT JOIN users AS assigned_user ON assigned_user.id = reports.assigned_engineer_id
        LEFT JOIN users AS claimed_user ON claimed_user.id = reports.claimed_by_engineer_id
        """.strip()

    def _insert_engineer_action(
        self,
        *,
        report_id: str,
        engineer_id: str | None,
        action_type: str,
        payload: dict | None,
        created_at: str,
        action_id: str | None = None,
    ) -> None:
        payload_str = json.dumps(payload, ensure_ascii=False) if payload is not None else None
        if self.settings.gis_backend == "postgis":
            self.connection.execute(
                """
                INSERT INTO report_engineer_actions (
                    id, report_id, engineer_id, action_type, action_payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?::jsonb, ?)
                """,
                (
                    action_id or str(uuid4()),
                    report_id,
                    engineer_id,
                    action_type,
                    payload_str,
                    created_at,
                ),
            )
        else:
            self.connection.execute(
                """
                INSERT INTO report_engineer_actions (
                    id, report_id, engineer_id, action_type, action_payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    action_id or str(uuid4()),
                    report_id,
                    engineer_id,
                    action_type,
                    payload_str,
                    created_at,
                ),
            )

    def _list_engineer_attachments(self, report_id: str) -> list[EngineerAttachmentResponse]:
        rows = self.connection.execute(
            """
            SELECT *
            FROM report_engineer_actions
            WHERE report_id = ?
              AND action_type = 'upload_attachment'
            ORDER BY created_at ASC
            """,
            (report_id,),
        ).fetchall()
        items: list[EngineerAttachmentResponse] = []
        for row in rows:
            if isinstance(row["action_payload_json"], dict):
                payload = row["action_payload_json"]
            else:
                try:
                    payload = json.loads(row["action_payload_json"] or "{}")
                except json.JSONDecodeError:
                    payload = {}
            items.append(
                EngineerAttachmentResponse(
                    id=payload.get("attachment_id") or row["id"],
                    file_url=payload.get("file_url", ""),
                    original_filename=payload.get("original_filename"),
                    content_type=payload.get("content_type"),
                    note=payload.get("note"),
                    created_at=row["created_at"],
                )
            )
        return items

    @staticmethod
    def _checkin_quality(distance_meters: float | None, accuracy_meters: float | None) -> str | None:
        if distance_meters is None or accuracy_meters is None:
            return None
        if accuracy_meters > CHECKIN_MAX_ACCURACY_METERS:
            return "invalid"
        if distance_meters <= CHECKIN_NEAR_THRESHOLD_METERS:
            return "valid"
        return "invalid"

    @classmethod
    def _checkin_warning_code(cls, distance_meters: float | None, accuracy_meters: float | None) -> str | None:
        quality = cls._checkin_quality(distance_meters, accuracy_meters)
        if quality == "invalid":
            return "too_far" if distance_meters and distance_meters > CHECKIN_NEAR_THRESHOLD_METERS else "accuracy_too_low"
        return None
