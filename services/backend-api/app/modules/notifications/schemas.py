from typing import Any

from pydantic import BaseModel, Field


class UserNotificationItem(BaseModel):
    id: int
    user_id: str
    notification_type: str
    title: str
    message: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    is_read: bool
    created_at: str
    read_at: str | None = None


class UserNotificationListResponse(BaseModel):
    items: list[UserNotificationItem]
    total_count: int
    unread_count: int


class MarkNotificationsReadResponse(BaseModel):
    updated_count: int
