from collections.abc import Generator
from datetime import datetime, timezone
import math
from pathlib import Path
import re
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, Form, HTTPException, Query, UploadFile, status

from app.config import Settings, get_settings
from app.database import get_connection
from app.modules.auth.dependencies import (
    enforce_spatial_district_access,
    enforce_spatial_province_access,
    enforce_web_only_role_restriction,
    get_admin_user,
    get_current_user,
    get_engineer_user,
    get_user_managed_province,
    is_system_admin,
    is_user_province_restricted,
    verify_report_spatial_access,
)
from app.provinces_data import (
    infer_province_from_address,
    infer_province_from_coordinates,
    is_supported_canonical_province,
    normalize_province_name,
)
from app.modules.auth.schemas import AuthUser
from app.modules.auth.repository import AuthRepository
from app.modules.notifications.repository import NotificationRepository
from app.modules.reports.ai_client import AiServiceClient, AiServiceError
from app.modules.reports.exif_service import extract_gis_exif, inject_gis_exif
from app.modules.reports.repository import (
    CHECKIN_MAX_ACCURACY_METERS,
    CHECKIN_NEAR_THRESHOLD_METERS,
    ReportRepository,
)
from app.modules.reports.priority_calculator import PRIORITY_LEVEL_METADATA
from app.modules.reports.schemas import (
    AdminAssignEngineerRequest,
    AdminDashboardResponse,
    AdminReportListResponse,
    AdminReportResponse,
    AdministrativeStatsResponse,
    AiDetectionResult,
    AiPreviewDetectionResult,
    ApproveForSurveyRequest,
    DamageClustersResponse,
    EngineerCheckInRequest,
    EngineerReportListResponse,
    EngineerReportResponse,
    EngineerSurveyRequest,
    EngineerTimelineResponse,
    NearbyReportsResponse,
    ReporterReportListResponse,
    ReporterReportResponse,
    UpdateReportDamageTypeRequest,
    UpdateReportPriorityRequest,
    UpdateReportStatusRequest,
)
from app.modules.reports.service import ReportService, validate_and_read_image_upload


router = APIRouter(tags=["reports"])


def get_report_service(
    settings: Settings = Depends(get_settings),
) -> Generator[ReportService, None, None]:
    connection = get_connection()
    try:
        repository = ReportRepository(connection)
        ai_client = AiServiceClient(settings)

        yield ReportService(
            settings=settings,
            repository=repository,
            ai_client=ai_client,
        )
    finally:
        connection.close()


@router.post("/reports", response_model=ReporterReportResponse, status_code=status.HTTP_201_CREATED)
async def create_report(
    background_tasks: BackgroundTasks,
    image: UploadFile = File(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
    gps_accuracy: float = Form(...),
    location_source: str | None = Form(default="camera_gps"),
    location_recorded_at: str | None = Form(default=None),
    altitude: float | None = Form(default=None),
    heading: float | None = Form(default=None),
    image_source: str | None = Form(default="camera_live"),
    note: str | None = Form(default=None),
    preview_token: str | None = Form(default=None),
    service: ReportService = Depends(get_report_service),
    current_user: AuthUser = Depends(get_current_user),
 ) -> ReporterReportResponse:
    enforce_web_only_role_restriction(current_user)
    try:
        return await service.create_report(
            current_user=current_user,
            image=image,
            latitude=latitude,
            longitude=longitude,
            gps_accuracy=gps_accuracy,
            location_source=location_source,
            location_recorded_at=location_recorded_at,
            altitude=altitude,
            heading=heading,
            image_source=image_source,
            note=note,
            preview_token=preview_token,
            background_tasks=background_tasks,
        )
    finally:
        await image.close()


@router.post("/reports/preview-ai", response_model=AiPreviewDetectionResult)
async def preview_report_ai(
    image: UploadFile = File(...),
    service: ReportService = Depends(get_report_service),
    current_user: AuthUser = Depends(get_current_user),
) -> AiPreviewDetectionResult:
    enforce_web_only_role_restriction(current_user)
    try:
        return await service.preview_ai_result(image=image)
    finally:
        await image.close()


@router.get("/reports/history", response_model=ReporterReportListResponse)
def list_report_history(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: AuthUser = Depends(get_current_user),
) -> ReporterReportListResponse:
    enforce_web_only_role_restriction(current_user)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_reports(
            limit=limit,
            offset=offset,
            user_id=current_user.id,
        )

    return ReporterReportListResponse(items=items, total=total)


@router.get("/engineer/reports/nearby", response_model=NearbyReportsResponse)
@router.get("/reports/nearby", response_model=NearbyReportsResponse)
def get_nearby_reports(
    latitude: float = Query(..., ge=-90.0, le=90.0),
    longitude: float = Query(..., ge=-180.0, le=180.0),
    radius_meters: float = Query(default=200.0, ge=10.0, le=5000.0),
    status_query: str | None = Query(default=None, alias="status"),
    exclude_repaired: bool = Query(default=True),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: AuthUser = Depends(get_current_user),
) -> NearbyReportsResponse:
    if not all(math.isfinite(val) for val in (latitude, longitude, radius_meters)):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Tọa độ hoặc bán kính tìm kiếm không hợp lệ.",
        )
    role = (current_user.role or "").strip().lower()
    engineer_id = current_user.id if role == "field_engineer" else None
    managed_province = (
        get_user_managed_province(current_user)
        if (role == "field_engineer" or is_user_province_restricted(current_user))
        else None
    )
    with get_connection() as connection:
        items = ReportRepository(connection).list_nearby_reports(
            latitude=latitude,
            longitude=longitude,
            radius_meters=radius_meters,
            status=status_query,
            exclude_repaired=exclude_repaired,
            engineer_id=engineer_id,
            province=managed_province,
            limit=limit,
        )
    return NearbyReportsResponse(
        items=items,
        total=len(items),
        center_latitude=latitude,
        center_longitude=longitude,
        radius_meters=radius_meters,
    )


@router.get("/reports/clusters", response_model=DamageClustersResponse, deprecated=True)
def get_damage_clusters(
    eps: float = Query(default=0.001, gt=0.0, le=0.05),
    min_points: int = Query(default=3, ge=2, le=50),
    status: str | None = Query(default=None),
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_current_user),
) -> DamageClustersResponse:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    with get_connection() as connection:
        return ReportRepository(connection).get_damage_clusters(
            eps=eps,
            min_points=min_points,
            status=status,
            province=effective_province,
            district=effective_district,
            ward=ward,
        )


@router.get("/admin/reports/clusters", response_model=DamageClustersResponse, deprecated=True)
def get_admin_damage_clusters(
    eps: float = Query(default=0.001, gt=0.0, le=0.05),
    min_points: int = Query(default=3, ge=2, le=50),
    status: str | None = Query(default=None),
    province: str | None = Query(default=None),
    district: str | None = Query(default=None),
    ward: str | None = Query(default=None),
    current_user: AuthUser = Depends(get_admin_user),
) -> DamageClustersResponse:
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    with get_connection() as connection:
        return ReportRepository(connection).get_damage_clusters(
            eps=eps,
            min_points=min_points,
            status=status,
            province=effective_province,
            district=effective_district,
            ward=ward,
        )


@router.get("/reports/{report_id}", response_model=ReporterReportResponse)
def get_report(
    report_id: str,
    current_user: AuthUser = Depends(get_current_user),
) -> ReporterReportResponse:
    role = (current_user.role or "").strip().lower()
    with get_connection() as connection:
        repo = ReportRepository(connection)
        admin_report = repo.get_report(report_id, include_admin_fields=True)
        if admin_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            admin_report.district,
            report_province=admin_report.province,
            report_latitude=admin_report.latitude,
            report_longitude=admin_report.longitude,
            report_formatted_address=admin_report.formatted_address,
            action_description="truy cập",
        )

        if role in {"reporter", "citizen", "user"} and admin_report.user_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền truy cập chi tiết phản ánh của người dùng khác.",
            )

        if role == "field_engineer":
            engineer_report = repo.get_engineer_report(
                report_id,
                engineer_id=current_user.id,
                engineer_province=get_user_managed_province(current_user),
                expire_claims=False,
            )
            if engineer_report is None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Kỹ sư chỉ được xem báo cáo được phân công hoặc điểm tự kiểm tra trong vùng phụ trách.",
                )

        report = repo.get_report(report_id)

    if report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phản ánh.",
        )

    return report


def _validate_optional_date_range(from_date: str | None, to_date: str | None) -> None:
    def _parse_bound(raw: str, *, end_of_day: bool, field_name: str) -> datetime:
        text = raw.strip()
        normalized = f"{text[:-1]}+00:00" if text.endswith("Z") else text
        try:
            parsed = datetime.fromisoformat(normalized)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"{field_name} không đúng định dạng ngày/giờ ISO-8601.",
            ) from exc
        if end_of_day and len(text) == 10 and "T" not in text and " " not in text:
            parsed = parsed.replace(hour=23, minute=59, second=59, microsecond=999999)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)

    start_dt = _parse_bound(from_date, end_of_day=False, field_name="from_date") if (from_date and from_date.strip()) else None
    end_dt = _parse_bound(to_date, end_of_day=True, field_name="to_date") if (to_date and to_date.strip()) else None
    if start_dt is not None and end_dt is not None and start_dt > end_dt:
        raise HTTPException(
            status_code=422,
            detail="from_date không được lớn hơn to_date.",
        )


@router.get("/admin/reports", response_model=AdminReportListResponse)
def list_admin_reports(
    limit: int = Query(default=10, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
    status: str | None = None,
    status_filter: str | None = None,
    damage_type: str | None = None,
    priority_level: str | None = None,
    search: str | None = None,
    ai_status: str | None = None,
    has_damage_detected: bool | None = None,
    admin_approved_for_survey: bool | None = None,
    province: str | None = None,
    district: str | None = None,
    ward: str | None = None,
    road_name: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminReportListResponse:
    _validate_optional_date_range(from_date, to_date)
    effective_status = status or status_filter
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_reports(
            limit=limit,
            offset=offset,
            status=effective_status,
            damage_type=damage_type,
            priority_level=priority_level,
            search=search,
            ai_status=ai_status,
            has_damage_detected=has_damage_detected,
            admin_approved_for_survey=admin_approved_for_survey,
            province=effective_province,
            district=effective_district,
            ward=ward,
            road_name=road_name,
            from_date=from_date,
            to_date=to_date,
            include_admin_fields=True,
        )

    return AdminReportListResponse(items=items, total=total)


@router.get("/admin/dashboard", response_model=AdminDashboardResponse)
def get_admin_dashboard(
    province: str | None = None,
    district: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminDashboardResponse:
    _validate_optional_date_range(from_date, to_date)
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    with get_connection() as connection:
        return ReportRepository(connection).get_admin_dashboard(
            province=effective_province,
            district=effective_district,
            from_date=from_date,
            to_date=to_date,
        )


@router.get("/admin/dashboard/administrative-stats", response_model=AdministrativeStatsResponse)
def get_admin_dashboard_administrative_stats(
    province: str | None = None,
    district: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    current_user: AuthUser = Depends(get_admin_user),
) -> AdministrativeStatsResponse:
    _validate_optional_date_range(from_date, to_date)
    effective_province = enforce_spatial_province_access(current_user, province)
    effective_district = enforce_spatial_district_access(current_user, district)
    with get_connection() as connection:
        return ReportRepository(connection).get_administrative_stats(
            province=effective_province,
            district=effective_district,
            from_date=from_date,
            to_date=to_date,
        )


@router.get("/admin/reports/{report_id}", response_model=AdminReportResponse)
def get_admin_report(
    report_id: str,
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminReportResponse:
    with get_connection() as connection:
        report = ReportRepository(connection).get_report(report_id, include_admin_fields=True)

    if report is None:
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


def _delete_upload_file_safely(upload_dir: Path, raw_path: str | None) -> None:
    if not raw_path or not isinstance(raw_path, str):
        return
    normalized = raw_path.strip().replace("\\", "/")
    if not normalized:
        return
    if "/uploads/" in normalized:
        normalized = normalized.split("/uploads/", 1)[1]
    normalized = normalized.lstrip("/")
    if not normalized:
        return

    resolved_upload_dir = upload_dir.resolve()
    uploads_root = resolved_upload_dir.parent.resolve()
    candidates: list[tuple[Path, Path]] = [(uploads_root, uploads_root / normalized)]
    if normalized.startswith("reports/"):
        rel_in_reports = normalized[len("reports/"):]
        if rel_in_reports:
            candidates.append((resolved_upload_dir, resolved_upload_dir / rel_in_reports))
    else:
        candidates.append((resolved_upload_dir, resolved_upload_dir / normalized))

    for allowed_root, raw_candidate in candidates:
        try:
            candidate = raw_candidate.resolve()
            candidate.relative_to(allowed_root)
        except (ValueError, OSError):
            continue
        try:
            if candidate.is_file():
                candidate.unlink()
        except OSError:
            pass


@router.delete("/admin/reports/{report_id}")
def delete_admin_report(
    report_id: str,
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    if not (is_system_admin(current_user) or is_user_province_restricted(current_user)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên hệ thống và Quản lý vùng mới có quyền xóa phản ánh.",
        )

    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)
        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="xóa",
        )

        deleted_meta = repository.delete_report(report_id)
        if deleted_meta is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

    upload_dir = settings.resolved_upload_dir.resolve()
    _delete_upload_file_safely(upload_dir, deleted_meta.get("image_path"))
    thumb_path = upload_dir / "thumbs" / f"{report_id}.jpg"
    try:
        resolved_thumb = thumb_path.resolve()
        resolved_thumb.relative_to(upload_dir)
        if resolved_thumb.is_file():
            resolved_thumb.unlink()
    except (ValueError, OSError):
        pass
    for attachment_path in deleted_meta.get("attachment_paths") or []:
        _delete_upload_file_safely(upload_dir, attachment_path)

    return {
        "success": True,
        "deleted_id": report_id,
        "message": "Đã xóa phản ánh thành công.",
    }


def _report_location_label(report: AdminReportResponse) -> str:
    return (
        report.formatted_address
        or ", ".join(part for part in (report.road_name, report.ward, report.district, report.province) if part)
        or f"#{report.id[:8]}"
    )


def _create_report_notification(
    connection,
    settings: Settings,
    *,
    user_id: str | None,
    notification_type: str,
    title: str,
    message: str,
    report_id: str,
    extra_metadata: dict | None = None,
) -> None:
    if not user_id or not user_id.strip():
        return
    metadata = {"report_id": report_id, **(extra_metadata or {})}
    try:
        NotificationRepository(connection, settings).create_notification(
            user_id=user_id,
            notification_type=notification_type,
            title=title,
            message=message,
            metadata=metadata,
            deduplicate_window_seconds=60,
            deduplicate_key=f"{notification_type}:{report_id}:{user_id}",
        )
    except Exception:
        # Non-blocking notification failure must not break core workflow state transitions.
        pass


@router.patch("/admin/reports/{report_id}/status", response_model=AdminReportResponse)
def update_admin_report_status(
    report_id: str,
    payload: UpdateReportStatusRequest = Body(...),
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> AdminReportResponse:
    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)

        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="thao tác trên",
        )

        resolved_admin_note = (
            ((payload.admin_note or "").strip() or None)
            if "admin_note" in payload.model_fields_set
            else existing_report.admin_note
        )
        now_iso = datetime.now(timezone.utc).isoformat()
        updated_report = repository.update_report_status(
            report_id,
            status=payload.status,
            admin_note=resolved_admin_note,
            updated_at=now_iso,
            include_admin_fields=True,
        )

        if updated_report is not None and updated_report.status != existing_report.status:
            status_labels = {
                "pending": "Chờ xác minh",
                "processing": "Đang xử lý",
                "repaired": "Đã sửa chữa",
                "rejected": "Từ chối",
            }
            next_label = status_labels.get(updated_report.status, updated_report.status)
            _create_report_notification(
                connection,
                settings,
                user_id=existing_report.user_id,
                notification_type="report_status_updated",
                title=f"Phản ánh chuyển trạng thái: {next_label}",
                message=f"Phản ánh tại {_report_location_label(existing_report)} đã được cập nhật sang trạng thái {next_label}.",
                report_id=report_id,
                extra_metadata={"status": updated_report.status},
            )
            if updated_report.status in {"repaired", "rejected"}:
                affected_engineers = {
                    eng_id
                    for eng_id in (existing_report.assigned_engineer_id, existing_report.claimed_by_engineer_id)
                    if eng_id and eng_id != existing_report.user_id
                }
                for eng_id in affected_engineers:
                    _create_report_notification(
                        connection,
                        settings,
                        user_id=eng_id,
                        notification_type="report_status_updated",
                        title=f"Hồ sơ đã đóng: {next_label}",
                        message=f"Phản ánh tại {_report_location_label(existing_report)} đã được Quản trị viên chuyển sang trạng thái {next_label}.",
                        report_id=report_id,
                        extra_metadata={"status": updated_report.status},
                    )

    if updated_report is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể cập nhật trạng thái báo cáo.",
        )

    return updated_report


def _resolve_upload_file_safely(upload_dir: Path, stored_path: str | None) -> Path | None:
    if not stored_path:
        return None
    normalized = str(stored_path).strip().replace("\\", "/")
    if not normalized:
        return None
    if "/uploads/" in normalized:
        normalized = normalized.split("/uploads/", 1)[1]
    normalized = normalized.lstrip("/")
    if not normalized:
        return None

    resolved_upload_dir = upload_dir.resolve()
    uploads_root = resolved_upload_dir.parent.resolve()
    candidates: list[tuple[Path, Path]] = [(uploads_root, uploads_root / normalized)]
    if normalized.startswith("reports/"):
        rel_in_reports = normalized[len("reports/"):]
        if rel_in_reports:
            candidates.append((resolved_upload_dir, resolved_upload_dir / rel_in_reports))
    else:
        candidates.append((resolved_upload_dir, resolved_upload_dir / normalized))

    for allowed_root, raw_candidate in candidates:
        try:
            candidate = raw_candidate.resolve()
            candidate.relative_to(allowed_root)
        except (ValueError, OSError):
            continue
        if candidate.is_file():
            return candidate
    return None


@router.post("/admin/reports/{report_id}/reverify-ai", response_model=AdminReportResponse)
async def reverify_admin_report_ai(
    report_id: str,
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> AdminReportResponse:
    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)

        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="xác minh lại AI cho",
        )

    image_file = _resolve_upload_file_safely(
        settings.resolved_upload_dir,
        existing_report.image_path or existing_report.image_url,
    )
    if image_file is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy tệp ảnh hiện trường trên máy chủ để AI xác minh lại.",
        )

    try:
        image_bytes = image_file.read_bytes()
    except OSError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể đọc tệp ảnh hiện trường.",
        ) from exc

    suffix = image_file.suffix.lower()
    content_type = (
        "image/png"
        if suffix == ".png"
        else "image/webp"
        if suffix == ".webp"
        else "image/jpeg"
    )

    ai_client = AiServiceClient(settings)
    try:
        ai_result = await ai_client.detect_road_damage(
            image_bytes=image_bytes,
            filename=image_file.name,
            content_type=content_type,
        )
    except AiServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc) or "AI Service tạm thời không phản hồi. Vui lòng thử lại sau.",
        ) from exc

    if not ai_result.success:
        next_ai_status = "manual_review_required"
    elif ai_result.detections_count > 0:
        next_ai_status = "success"
    else:
        next_ai_status = "no_damage_detected"
    now_iso = datetime.now(timezone.utc).isoformat()

    with get_connection() as connection:
        repository = ReportRepository(connection)
        updated_report = repository.update_report_ai_result(
            report_id,
            ai_status=next_ai_status,
            ai_result=ai_result,
            updated_at=now_iso,
            actor_id=current_user.id,
            include_admin_fields=True,
        )

    if updated_report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Phản ánh không tồn tại hoặc đã bị xóa trong quá trình xác minh AI.",
        )

    return updated_report


@router.patch("/admin/reports/{report_id}/priority", response_model=AdminReportResponse)
def update_admin_report_priority(
    report_id: str,
    payload: UpdateReportPriorityRequest = Body(...),
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminReportResponse:
    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)

        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="cập nhật mức độ ưu tiên cho",
        )

        next_field_priority = (
            None
            if payload.priority_level == "auto"
            else PRIORITY_LEVEL_METADATA[payload.priority_level]["level_label"]
        )

        updated_report = repository.update_report_priority(
            report_id,
            field_priority=next_field_priority,
            updated_at=datetime.now(timezone.utc).isoformat(),
            actor_id=current_user.id,
            include_admin_fields=True,
        )

    if updated_report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Phản ánh không tồn tại hoặc đã bị xóa.",
        )

    return updated_report


@router.patch("/admin/reports/{report_id}/damage-type", response_model=AdminReportResponse)
def update_admin_report_damage_type(
    report_id: str,
    payload: UpdateReportDamageTypeRequest = Body(...),
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminReportResponse:
    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)

        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="thao tác trên",
        )

        updated_report = repository.update_report_damage_type(
            report_id,
            corrected_damage_type=payload.corrected_damage_type,
            is_ai_overridden=payload.is_ai_overridden,
            updated_at=datetime.now(timezone.utc).isoformat(),
            include_admin_fields=True,
        )

    if updated_report is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể cập nhật loại hư hỏng.",
        )

    return updated_report


@router.post("/admin/reports/{report_id}/approve-for-survey", response_model=AdminReportResponse, deprecated=True)
def approve_report_for_survey(
    report_id: str,
    payload: ApproveForSurveyRequest | None = None,
    current_user: AuthUser = Depends(get_admin_user),
) -> AdminReportResponse:
    with get_connection() as connection:
        repository = ReportRepository(connection)
        existing_report = repository.get_report(report_id, include_admin_fields=True)

        if existing_report is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy phản ánh.",
            )

        if (existing_report.status or "").strip().lower() in {"rejected", "repaired", "resolved", "done"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Không thể mở khảo sát cho báo cáo đã hoàn tất hoặc bị từ chối.",
            )

        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="thao tác trên",
        )

        updated_report = repository.approve_for_survey(
            report_id,
            actor_id=current_user.id,
            admin_note=payload.admin_note if payload else None,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )

    if updated_report is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Không thể xác nhận cho kiểm tra báo cáo.",
        )

    return updated_report


@router.get("/engineer/reports/available", response_model=EngineerReportListResponse)
def list_engineer_available_reports(
    limit: int = 50,
    offset: int = 0,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportListResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_engineer_reports(
            scope="available",
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            limit=limit,
            offset=offset,
        )
    return EngineerReportListResponse(items=items, total=total)


@router.get("/engineer/reports/assigned", response_model=EngineerReportListResponse)
def list_engineer_assigned_reports(
    limit: int = 50,
    offset: int = 0,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportListResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_engineer_reports(
            scope="assigned",
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            limit=limit,
            offset=offset,
        )
    return EngineerReportListResponse(items=items, total=total)


@router.get("/engineer/reports/in-progress", response_model=EngineerReportListResponse)
def list_engineer_in_progress_reports(
    limit: int = 50,
    offset: int = 0,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportListResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_engineer_reports(
            scope="in-progress",
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            limit=limit,
            offset=offset,
        )
    return EngineerReportListResponse(items=items, total=total)


@router.get("/engineer/reports/history", response_model=EngineerReportListResponse)
def list_engineer_history_reports(
    limit: int = 50,
    offset: int = 0,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportListResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        items, total = ReportRepository(connection).list_engineer_reports(
            scope="history",
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            limit=limit,
            offset=offset,
        )
    return EngineerReportListResponse(items=items, total=total)


@router.get("/engineer/reports/{report_id}", response_model=EngineerReportResponse)
def get_engineer_report_detail(
    report_id: str,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        report = ReportRepository(connection).get_engineer_report(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
        )
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
    return report


@router.post("/engineer/reports/{report_id}/claim", response_model=EngineerReportResponse)
def claim_engineer_report(
    report_id: str,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        report = ReportRepository(connection).claim_engineer_report(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
    if report is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Điểm này đã có người giữ, không thuộc vùng phụ trách hoặc không còn khả dụng.")
    return report


@router.post("/engineer/reports/{report_id}/release-claim", response_model=EngineerReportResponse)
def release_engineer_claim(
    report_id: str,
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportResponse:
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        report = ReportRepository(connection).release_engineer_claim(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
    if report is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Không thể hủy nhận kiểm tra ở trạng thái hiện tại.")
    return report


@router.post("/engineer/reports/{report_id}/check-in", response_model=EngineerReportResponse)
@router.post("/engineer/tasks/{report_id}/check-in", response_model=EngineerReportResponse)
def check_in_engineer_report(
    report_id: str,
    payload: EngineerCheckInRequest = Body(...),
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportResponse:
    if not all(
        math.isfinite(val)
        for val in (payload.latitude, payload.longitude, payload.gps_accuracy)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Tọa độ hoặc độ chính xác GPS check-in không hợp lệ.",
        )
    engineer_province = get_user_managed_province(current_user)
    with get_connection() as connection:
        repo = ReportRepository(connection)
        existing_engineer_report = repo.get_engineer_report(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
        )
        if existing_engineer_report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh trong vùng phụ trách.")
        if (existing_engineer_report.status or "").strip().lower() in {"repaired", "rejected"}:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Báo cáo đã đóng, không thể check-in.")
        if existing_engineer_report.survey_completed_at:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Báo cáo đã hoàn tất khảo sát, không thể check-in lại.")

        if payload.is_mocked:
            repo.log_rejected_check_in(
                report_id=report_id,
                engineer_id=current_user.id,
                reason="mock_location_detected",
                payload=payload.model_dump(),
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Phát hiện tọa độ giả lập (Mock Location). Yêu cầu tắt các ứng dụng can thiệp GPS.",
            )

        if payload.location_recorded_at and payload.location_recorded_at.strip():
            raw_recorded = payload.location_recorded_at.strip()
            try:
                recorded_dt = datetime.fromisoformat(raw_recorded.replace("Z", "+00:00"))
                if recorded_dt.tzinfo is None:
                    recorded_dt = recorded_dt.replace(tzinfo=timezone.utc)
                age_seconds = (datetime.now(timezone.utc) - recorded_dt.astimezone(timezone.utc)).total_seconds()
            except ValueError as exc:
                raise HTTPException(
                    status_code=422,
                    detail="Thời gian ghi nhận GPS check-in không hợp lệ.",
                ) from exc
            if age_seconds > 120 or age_seconds < -30:
                repo.log_rejected_check_in(
                    report_id=report_id,
                    engineer_id=current_user.id,
                    reason="stale_gps_timestamp",
                    payload={**payload.model_dump(), "gps_age_seconds": round(age_seconds, 1)},
                )
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Tọa độ GPS check-in đã quá cũ (> 120 giây) hoặc thời gian thiết bị không hợp lệ. Vui lòng cập nhật lại vị trí.",
                )

        server_distance = repo.calculate_report_distance(
            report_id=report_id,
            latitude=payload.latitude,
            longitude=payload.longitude,
        )
        if server_distance is not None and server_distance > CHECKIN_NEAR_THRESHOLD_METERS:
            repo.log_rejected_check_in(
                report_id=report_id,
                engineer_id=current_user.id,
                reason="distance_exceeded",
                payload={
                    **payload.model_dump(),
                    "server_distance_meters": server_distance,
                },
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Từ chối check-in: Cự ly hiện tại ({round(server_distance, 1)}m) vượt quá bán kính tiếp cận cho phép (30m).",
            )
        if payload.gps_accuracy > CHECKIN_MAX_ACCURACY_METERS:
            repo.log_rejected_check_in(
                report_id=report_id,
                engineer_id=current_user.id,
                reason="accuracy_too_low",
                payload=payload.model_dump(),
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Từ chối check-in: Độ chính xác GPS (±{round(payload.gps_accuracy, 1)}m) "
                    f"vượt ngưỡng cho phép (±{int(CHECKIN_MAX_ACCURACY_METERS)}m)."
                ),
            )

        report = repo.check_in_engineer_report(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            latitude=payload.latitude,
            longitude=payload.longitude,
            gps_accuracy=payload.gps_accuracy,
            source=payload.source,
            is_mocked=payload.is_mocked,
            client_distance_meters=payload.distance_meters,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
    if report is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Bạn chưa giữ quyền kiểm tra cho điểm này.")
    return report


@router.patch("/engineer/reports/{report_id}/survey", response_model=EngineerReportResponse)
def update_engineer_survey(
    report_id: str,
    payload: EngineerSurveyRequest = Body(...),
    current_user: AuthUser = Depends(get_engineer_user),
) -> EngineerReportResponse:
    engineer_province = get_user_managed_province(current_user)
    if payload.submit and not (payload.verified_damage_type and payload.severity and payload.priority):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Gửi khảo sát hoàn chỉnh cần đủ loại hư hỏng, mức độ và ưu tiên.")
    clean_note = (
        re.sub(r"\s+", " ", re.sub(r"[\u0000-\u001F\u007F]", " ", payload.note or "")).strip()[:1000] or None
        if "note" in payload.model_fields_set
        else None
    )
    with get_connection() as connection:
        repo = ReportRepository(connection)
        report = repo.get_engineer_report(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
        )
        if report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
        if (report.status or "").strip().lower() in {"repaired", "rejected"}:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Báo cáo đã đóng, không thể cập nhật khảo sát.")
        if report.claimed_by_engineer_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Bạn không còn giữ quyền kiểm tra cho điểm này.")
        if report.survey_completed_at:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Khảo sát cho phản ánh này đã được nộp hoàn tất.")
        if payload.submit and not report.field_checked_in_at:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Bạn cần check-in hiện trường trước khi gửi khảo sát hoàn chỉnh.")
        updated = repo.update_engineer_survey(
            report_id,
            engineer_id=current_user.id,
            engineer_province=engineer_province,
            verified_damage_type=payload.verified_damage_type,
            severity=(payload.severity or "").strip() or None,
            priority=(payload.priority or "").strip() or None,
            note=clean_note,
            update_note="note" in payload.model_fields_set,
            submit=payload.submit,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Không thể cập nhật khảo sát ở trạng thái hiện tại.")
    return updated


@router.post("/engineer/reports/{report_id}/survey-attachments")
async def upload_engineer_survey_attachments(
    report_id: str,
    files: list[UploadFile] = File(...),
    note: str | None = Form(default=None),
    image_source: str | None = Form(default="camera_live"),
    captured_at: str | None = Form(default=None),
    current_user: AuthUser = Depends(get_engineer_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, list[dict]]:
    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng chọn ít nhất một ảnh khảo sát.",
        )
    max_attachments = 10
    if len(files) > max_attachments:
        for extra_file in files:
            await extra_file.close()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Chỉ cho phép tải lên tối đa {max_attachments} ảnh trong một lần.",
        )

    upload_dir = settings.resolved_upload_dir.parent / "engineer-survey"
    upload_dir.mkdir(parents=True, exist_ok=True)
    created_at = datetime.now(timezone.utc).isoformat()
    items: list[dict] = []
    written_paths: list[Path] = []
    prepared_uploads: list[tuple[UploadFile, bytes, str, str]] = []
    engineer_province = get_user_managed_province(current_user)
    try:
        with get_connection() as connection:
            repository = ReportRepository(connection)
            report = repository.get_engineer_report(
                report_id,
                engineer_id=current_user.id,
                engineer_province=engineer_province,
            )
            if report is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
            if (report.status or "").strip().lower() in {"repaired", "rejected"}:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Báo cáo đã đóng, không thể tải thêm ảnh khảo sát.")
            if report.claimed_by_engineer_id != current_user.id and report.assigned_engineer_id != current_user.id:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Bạn cần nhận kiểm tra điểm này trước khi tải ảnh khảo sát.")

            # Xác thực và chuẩn bị toàn bộ ảnh trong batch trước khi ghi đĩa hoặc chèn DB
            for file in files:
                try:
                    raw_bytes, suffix = await validate_and_read_image_upload(
                        file,
                        settings,
                        field_label="Ảnh khảo sát",
                    )
                    # Kiểm tra và nhúng EXIF chuẩn GIS vào ảnh khảo sát của kỹ sư (fallback sang check-in/tọa độ báo cáo nếu thiếu)
                    exif_data = extract_gis_exif(raw_bytes)
                    if exif_data is not None:
                        save_bytes = inject_gis_exif(
                            raw_bytes,
                            latitude=exif_data.latitude,
                            longitude=exif_data.longitude,
                            gps_accuracy=exif_data.accuracy,
                            altitude=exif_data.altitude,
                            heading=exif_data.heading,
                            recorded_at=exif_data.recorded_at or captured_at or created_at,
                            custom_metadata={
                                **(exif_data.raw_metadata if isinstance(exif_data.raw_metadata, dict) else {}),
                                "report_id": report_id,
                                "engineer_id": current_user.id,
                                "type": "engineer_survey_attachment",
                                "exif_source": "camera_exif",
                            },
                        )
                    else:
                        fallback_lat = report.field_checked_in_latitude or report.latitude
                        fallback_lng = report.field_checked_in_longitude or report.longitude
                        fallback_acc = report.field_checked_in_accuracy or report.gps_accuracy
                        save_bytes = inject_gis_exif(
                            raw_bytes,
                            latitude=float(fallback_lat),
                            longitude=float(fallback_lng),
                            gps_accuracy=fallback_acc,
                            recorded_at=captured_at or created_at,
                            custom_metadata={
                                "report_id": report_id,
                                "engineer_id": current_user.id,
                                "type": "engineer_survey_attachment",
                                "exif_source": "checkin_fallback"
                                if report.field_checked_in_latitude is not None
                                else "report_fallback",
                            },
                        )

                    effective_suffix = ".jpg" if (save_bytes[:3] == b"\xff\xd8\xff" and suffix not in {".jpg", ".jpeg"}) else suffix
                    stored_name = f"{report_id}-{uuid4()}{effective_suffix}"
                    prepared_uploads.append((file, save_bytes, stored_name, file.content_type or "image/jpeg"))
                finally:
                    await file.close()

            clean_attachment_note = (
                re.sub(r"\s+", " ", re.sub(r"[\u0000-\u001F\u007F]", " ", note or "")).strip()[
                    : settings.max_note_length
                ]
                or None
            )
            try:
                for orig_file, save_bytes, stored_name, content_type in prepared_uploads:
                    stored_path = upload_dir / stored_name
                    stored_path.write_bytes(save_bytes)
                    written_paths.append(stored_path)
                    relative_path = stored_path.relative_to(settings.resolved_upload_dir.parent).as_posix()
                    safe_original_name = Path(orig_file.filename).name if orig_file.filename else None
                    attachment = repository.add_engineer_attachment(
                        report_id,
                        engineer_id=current_user.id,
                        file_url=settings.build_public_upload_url(relative_path),
                        original_filename=safe_original_name,
                        content_type=content_type,
                        note=clean_attachment_note,
                        created_at=created_at,
                        commit=False,
                    )
                    items.append(attachment.model_dump())
                connection.commit()
            except Exception:
                connection.rollback()
                raise
    except Exception:
        for written_path in written_paths:
            written_path.unlink(missing_ok=True)
        for remaining_file in files:
            try:
                await remaining_file.close()
            except Exception:
                pass
        raise
    return {"items": items}


@router.patch("/admin/reports/{report_id}/assign-engineer", response_model=EngineerReportResponse)
def assign_engineer_to_report(
    report_id: str,
    payload: AdminAssignEngineerRequest = Body(...),
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> EngineerReportResponse:
    with get_connection() as connection:
        report_repo = ReportRepository(connection)
        existing_report = report_repo.get_report(report_id, include_admin_fields=True)
        if existing_report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
        if (existing_report.status or "").strip().lower() in {"repaired", "rejected", "resolved", "done"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Báo cáo đã hoàn thành hoặc bị từ chối, không thể phân công kỹ sư.",
            )
        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="phân công xử lý",
        )

        auth_repository = AuthRepository(connection)
        engineer_row = auth_repository.get_user_by_id(payload.engineer_id)
        if engineer_row is None or engineer_row["role"].strip().lower() != "field_engineer":
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Kỹ sư hiện trường không hợp lệ.")
        engineer_keys = engineer_row.keys() if hasattr(engineer_row, "keys") else []
        if "is_active" in engineer_keys and not engineer_row["is_active"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Tài khoản kỹ sư hiện trường đang bị khóa.")

        eng_province = normalize_province_name(
            engineer_row["managed_province"] if "managed_province" in engineer_keys else None
        )
        if not eng_province or not is_supported_canonical_province(eng_province):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Kỹ sư hiện trường chưa được phân vùng Tỉnh/Thành phố phụ trách.",
            )

        report_province = (
            normalize_province_name(existing_report.province)
            or infer_province_from_address(existing_report.formatted_address)
            or infer_province_from_coordinates(existing_report.latitude, existing_report.longitude)
        )
        if report_province and eng_province.lower() != report_province.lower():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Kỹ sư phụ trách {eng_province}, không cùng vùng với phản ánh ({report_province}).",
            )

        previous_engineer_ids = {
            eng_id
            for eng_id in (existing_report.assigned_engineer_id, existing_report.claimed_by_engineer_id)
            if eng_id and eng_id != payload.engineer_id
        }
        updated = report_repo.assign_engineer(
            report_id,
            engineer_id=payload.engineer_id,
            actor_id=current_user.id,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        if updated is not None:
            location_label = _report_location_label(existing_report)
            _create_report_notification(
                connection,
                settings,
                user_id=payload.engineer_id,
                notification_type="engineer_assigned",
                title="Được phân công kiểm tra hiện trường",
                message=f"Bạn được giao kiểm tra sự cố tại {location_label}.",
                report_id=report_id,
                extra_metadata={"action": "assign", "province": report_province},
            )
            for prev_eng_id in previous_engineer_ids:
                _create_report_notification(
                    connection,
                    settings,
                    user_id=prev_eng_id,
                    notification_type="engineer_revoked",
                    title="Đã điều chuyển nhiệm vụ kiểm tra",
                    message=f"Nhiệm vụ kiểm tra tại {location_label} đã được chuyển cho kỹ sư khác.",
                    report_id=report_id,
                    extra_metadata={"action": "reassign", "province": report_province},
                )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
    return updated


@router.patch("/admin/reports/{report_id}/reassign-engineer", response_model=EngineerReportResponse)
def reassign_engineer_to_report(
    report_id: str,
    payload: AdminAssignEngineerRequest = Body(...),
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> EngineerReportResponse:
    return assign_engineer_to_report(report_id, payload, current_user, settings)


@router.patch("/admin/reports/{report_id}/revoke-engineer")
def revoke_engineer_from_report(
    report_id: str,
    current_user: AuthUser = Depends(get_admin_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, bool]:
    with get_connection() as connection:
        report_repo = ReportRepository(connection)
        existing_report = report_repo.get_report(report_id, include_admin_fields=True)
        if existing_report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
        if (existing_report.status or "").strip().lower() in {"repaired", "rejected", "resolved", "done"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Báo cáo đã hoàn thành hoặc bị từ chối, không thể thu hồi phân công.",
            )
        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="thu hồi phân công",
        )
        previous_engineer_ids = {
            eng_id
            for eng_id in (existing_report.assigned_engineer_id, existing_report.claimed_by_engineer_id)
            if eng_id
        }
        report_repo.revoke_engineer(
            report_id,
            actor_id=current_user.id,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        location_label = _report_location_label(existing_report)
        for prev_eng_id in previous_engineer_ids:
            _create_report_notification(
                connection,
                settings,
                user_id=prev_eng_id,
                notification_type="engineer_revoked",
                title="Thu hồi phân công kiểm tra",
                message=f"Quản lý đã thu hồi phân công kiểm tra sự cố tại {location_label}.",
                report_id=report_id,
                extra_metadata={"action": "revoke"},
            )
    return {"success": True}


@router.get("/admin/reports/{report_id}/engineer-timeline", response_model=EngineerTimelineResponse)
def get_admin_engineer_timeline(
    report_id: str,
    current_user: AuthUser = Depends(get_admin_user),
) -> EngineerTimelineResponse:
    with get_connection() as connection:
        report_repo = ReportRepository(connection)
        existing_report = report_repo.get_report(report_id, include_admin_fields=True)
        if existing_report is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy phản ánh.")
        verify_report_spatial_access(
            current_user,
            existing_report.district,
            report_province=existing_report.province,
            report_latitude=existing_report.latitude,
            report_longitude=existing_report.longitude,
            report_formatted_address=existing_report.formatted_address,
            action_description="truy cập lịch sử kỹ sư",
        )
        items = report_repo.list_engineer_timeline(report_id)
    return EngineerTimelineResponse(items=items)
