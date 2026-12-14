from collections.abc import Generator

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.config import Settings, get_settings
from app.database import get_connection
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.schemas import AuthUser
from app.modules.notifications.repository import NotificationRepository
from app.modules.notifications.schemas import (
    MarkNotificationsReadResponse,
    UserNotificationItem,
    UserNotificationListResponse,
)


router = APIRouter(prefix="/notifications", tags=["notifications"])


def get_notification_repository(
    settings: Settings = Depends(get_settings),
) -> Generator[NotificationRepository, None, None]:
    connection = get_connection()
    try:
        yield NotificationRepository(connection, settings)
    finally:
        connection.close()


@router.get("", response_model=UserNotificationListResponse)
def list_notifications(
    limit: int = Query(default=50, ge=1, le=200),
    current_user: AuthUser = Depends(get_current_user),
    repository: NotificationRepository = Depends(get_notification_repository),
) -> UserNotificationListResponse:
    return repository.list_for_user(current_user.id, limit=limit)


@router.patch("/{notification_id}/read", response_model=UserNotificationItem)
def mark_notification_read(
    notification_id: int,
    current_user: AuthUser = Depends(get_current_user),
    repository: NotificationRepository = Depends(get_notification_repository),
) -> UserNotificationItem:
    item = repository.mark_read(current_user.id, notification_id)
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy thông báo.",
        )
    return item


@router.post("/read-all", response_model=MarkNotificationsReadResponse)
@router.patch("/read-all", response_model=MarkNotificationsReadResponse)
def mark_all_notifications_read(
    current_user: AuthUser = Depends(get_current_user),
    repository: NotificationRepository = Depends(get_notification_repository),
) -> MarkNotificationsReadResponse:
    updated_count = repository.mark_all_read(current_user.id)
    return MarkNotificationsReadResponse(updated_count=updated_count)
