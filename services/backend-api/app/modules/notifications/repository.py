from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from app.config import Settings
from app.modules.notifications.schemas import (
    UserNotificationItem,
    UserNotificationListResponse,
)


class NotificationRepository:
    def __init__(self, connection: Any, settings: Settings) -> None:
        self.connection = connection
        self.settings = settings

    @property
    def _is_postgis(self) -> bool:
        return self.settings.gis_backend == "postgis"

    def create_notification(
        self,
        *,
        user_id: str,
        notification_type: str,
        title: str,
        message: str,
        metadata: dict[str, Any] | None = None,
        deduplicate_window_seconds: int = 0,
        deduplicate_key: str | None = None,
        commit: bool = True,
    ) -> UserNotificationItem:
        now_utc = datetime.now(timezone.utc)
        now_iso = now_utc.isoformat()
        payload = dict(metadata or {})
        if deduplicate_key is not None and "deduplicate_key" not in payload:
            payload["deduplicate_key"] = str(deduplicate_key)

        if deduplicate_window_seconds > 0:
            existing = self._find_recent_duplicate(
                user_id=user_id,
                notification_type=notification_type,
                since_dt=now_utc - timedelta(seconds=deduplicate_window_seconds),
                deduplicate_key=deduplicate_key,
            )
            if existing is not None:
                return existing

        metadata_json = json.dumps(payload, ensure_ascii=False)
        initial_is_read: bool | int = False if self._is_postgis else 0

        if self._is_postgis:
            row = self.connection.execute(
                """
                INSERT INTO user_notifications (
                    user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                RETURNING id, user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
                """,
                (
                    user_id,
                    notification_type,
                    title,
                    message,
                    metadata_json,
                    initial_is_read,
                    now_iso,
                ),
            ).fetchone()
        else:
            cursor = self.connection.execute(
                """
                INSERT INTO user_notifications (
                    user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                """,
                (
                    user_id,
                    notification_type,
                    title,
                    message,
                    metadata_json,
                    initial_is_read,
                    now_iso,
                ),
            )
            row_id = int(cursor.lastrowid)
            row = self.connection.execute(
                """
                SELECT id, user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
                FROM user_notifications
                WHERE id = ?
                """,
                (row_id,),
            ).fetchone()

        if commit:
            self.connection.commit()

        return self._row_to_item(row)

    def _find_recent_duplicate(
        self,
        *,
        user_id: str,
        notification_type: str,
        since_dt: datetime,
        deduplicate_key: str | None,
    ) -> UserNotificationItem | None:
        rows = self.connection.execute(
            """
            SELECT id, user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
            FROM user_notifications
            WHERE user_id = ? AND notification_type = ?
            ORDER BY id DESC
            LIMIT 10
            """,
            (user_id, notification_type),
        ).fetchall()

        for row in rows:
            item = self._row_to_item(row)
            created_dt = _parse_utc_datetime(item.created_at)
            if created_dt is None or created_dt < since_dt:
                continue
            if deduplicate_key is not None:
                row_key = str(
                    item.metadata.get("deduplicate_key")
                    or item.metadata.get("restriction_id")
                    or ""
                )
                if row_key != str(deduplicate_key):
                    continue
            return item
        return None

    def list_for_user(self, user_id: str, limit: int = 50) -> UserNotificationListResponse:
        rows = self.connection.execute(
            """
            SELECT id, user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
            FROM user_notifications
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()

        unread_filter = "NOT is_read" if self._is_postgis else "is_read = 0"
        counts_row = self.connection.execute(
            f"""
            SELECT
                COUNT(*) AS total_count,
                COALESCE(SUM(CASE WHEN {unread_filter} THEN 1 ELSE 0 END), 0) AS unread_count
            FROM user_notifications
            WHERE user_id = ?
            """,
            (user_id,),
        ).fetchone()

        total_count = int(counts_row["total_count"] or 0) if counts_row is not None else 0
        unread_count = int(counts_row["unread_count"] or 0) if counts_row is not None else 0
        return UserNotificationListResponse(
            items=[self._row_to_item(row) for row in rows],
            total_count=total_count,
            unread_count=unread_count,
        )

    def mark_read(self, user_id: str, notification_id: int) -> UserNotificationItem | None:
        now_iso = datetime.now(timezone.utc).isoformat()
        read_val: bool | int = True if self._is_postgis else 1
        self.connection.execute(
            """
            UPDATE user_notifications
            SET is_read = ?, read_at = COALESCE(read_at, ?)
            WHERE id = ? AND user_id = ?
            """,
            (read_val, now_iso, notification_id, user_id),
        )
        self.connection.commit()

        row = self.connection.execute(
            """
            SELECT id, user_id, notification_type, title, message, metadata_json, is_read, created_at, read_at
            FROM user_notifications
            WHERE id = ? AND user_id = ?
            """,
            (notification_id, user_id),
        ).fetchone()
        return self._row_to_item(row) if row is not None else None

    def mark_all_read(self, user_id: str) -> int:
        now_iso = datetime.now(timezone.utc).isoformat()
        read_val: bool | int = True if self._is_postgis else 1
        unread_val: bool | int = False if self._is_postgis else 0
        cursor = self.connection.execute(
            """
            UPDATE user_notifications
            SET is_read = ?, read_at = COALESCE(read_at, ?)
            WHERE user_id = ? AND is_read = ?
            """,
            (read_val, now_iso, user_id, unread_val),
        )
        self.connection.commit()
        return int(cursor.rowcount or 0)

    def _row_to_item(self, row: Any) -> UserNotificationItem:
        raw_meta = row["metadata_json"]
        metadata: dict[str, Any] = {}
        if raw_meta:
            try:
                parsed = json.loads(raw_meta) if isinstance(raw_meta, str) else raw_meta
                if isinstance(parsed, dict):
                    metadata = parsed
            except (TypeError, ValueError, json.JSONDecodeError):
                metadata = {}

        return UserNotificationItem(
            id=int(row["id"]),
            user_id=str(row["user_id"]),
            notification_type=str(row["notification_type"]),
            title=str(row["title"]),
            message=str(row["message"]),
            metadata=metadata,
            is_read=bool(row["is_read"]),
            created_at=str(row["created_at"]),
            read_at=str(row["read_at"]) if row["read_at"] is not None else None,
        )


def _parse_utc_datetime(raw: str | None) -> datetime | None:
    if not raw:
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed
