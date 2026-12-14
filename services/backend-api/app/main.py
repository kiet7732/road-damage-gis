import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
import logging
import sqlite3
from typing import Any
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.database import (
    check_database_health,
    check_database_ready,
    close_postgres_pool,
    get_connection,
    get_postgres_pool,
    init_database,
)
from app.modules.auth.admin_users_router import router as admin_users_router
from app.modules.auth.repository import AuthRepository
from app.modules.auth.router import router as auth_router
from app.modules.gis.repository import GisRepository
from app.modules.gis.router import router as gis_router
from app.modules.reports.ai_client import close_shared_ai_clients
from app.modules.reports.repository import ReportRepository
from app.modules.reports.router import router as reports_router
from app.schemas import build_error_response


logger = logging.getLogger(__name__)
settings = get_settings()
settings.resolved_upload_dir.parent.mkdir(parents=True, exist_ok=True)
RESTRICTION_EXPIRY_CHECK_INTERVAL_SECONDS = 60


def sync_expired_road_restrictions_once() -> int:
    current_settings = get_settings()
    try:
        with get_connection() as connection:
            repo = GisRepository(connection, current_settings)
            deactivated = repo.deactivate_expired_road_restrictions()
            if deactivated:
                logger.info("Automatically deactivated %d expired road restriction(s).", deactivated)
            return deactivated
    except sqlite3.OperationalError as exc:
        if "locked" in str(exc).lower():
            logger.warning("Skipped road restriction expiration sync due to SQLite lock.")
            return 0
        logger.exception("SQLite operational error during road restriction expiration sync.")
        return 0
    except Exception:
        logger.exception("Failed to synchronize expired road restrictions.")
        return 0


def sync_periodic_expirations_once() -> dict[str, int]:
    current_settings = get_settings()
    now_iso = datetime.now(timezone.utc).isoformat()
    result = {"restrictions": 0, "claims": 0, "otps": 0}
    try:
        with get_connection() as connection:
            result["restrictions"] = GisRepository(connection, current_settings).deactivate_expired_road_restrictions()
            result["claims"] = ReportRepository(connection).expire_stale_claims(updated_at=now_iso)
            result["otps"] = AuthRepository(connection).cleanup_expired_password_reset_otps()
            if any(result.values()):
                logger.info(
                    "Periodic cleanup completed: restrictions=%d, stale_claims=%d, otps=%d.",
                    result["restrictions"],
                    result["claims"],
                    result["otps"],
                )
    except sqlite3.OperationalError as exc:
        if "locked" in str(exc).lower():
            logger.warning("Skipped periodic expiration sync due to temporary SQLite lock.")
        else:
            logger.exception("SQLite operational error during periodic expiration sync.")
    except Exception:
        logger.exception("Failed to run periodic expiration sync.")
    return result


async def _restriction_expiry_loop() -> None:
    while True:
        await asyncio.sleep(RESTRICTION_EXPIRY_CHECK_INTERVAL_SECONDS)
        await asyncio.to_thread(sync_periodic_expirations_once)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    current_settings = get_settings()
    if current_settings.gis_backend == "postgis":
        get_postgres_pool(current_settings)
    init_database()
    current_settings.resolved_upload_dir.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(sync_periodic_expirations_once)
    expiry_task = asyncio.create_task(_restriction_expiry_loop())
    try:
        yield
    finally:
        expiry_task.cancel()
        with suppress(asyncio.CancelledError):
            await expiry_task
        await close_shared_ai_clients()
        close_postgres_pool()


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Backend API cho hệ thống GIS nhận dạng hư hỏng mặt đường.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    max_age=86400,
)
if not settings.is_production:
    app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def check_maintenance_mode(request: Request, call_next: Any) -> Any:
    current_settings = get_settings()
    if (current_settings.maintenance_mode or current_settings.read_only_mode) and request.method in (
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
    ):
        path = request.url.path
        if not (path.endswith("/ready") or path.endswith("/health")):
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={
                    "status": "maintenance",
                    "code": "MAINTENANCE_MODE",
                    "detail": "Hệ thống đang trong quá trình bảo trì chuyển đổi cơ sở dữ liệu (Database Cutover). Chức năng ghi tạm thời bị khóa trong ít phút.",
                },
            )
    return await call_next(request)


def _error_code_from_status(status_code: int) -> str:
    if status_code == status.HTTP_400_BAD_REQUEST:
        return "BAD_REQUEST"
    if status_code == status.HTTP_401_UNAUTHORIZED:
        return "UNAUTHORIZED"
    if status_code == status.HTTP_403_FORBIDDEN:
        return "FORBIDDEN"
    if status_code == status.HTTP_404_NOT_FOUND:
        return "NOT_FOUND"
    if status_code == status.HTTP_409_CONFLICT:
        return "CONFLICT"
    if status_code == status.HTTP_422_UNPROCESSABLE_ENTITY:
        return "VALIDATION_ERROR"
    if status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
        return "INTERNAL_SERVER_ERROR"

    return "API_ERROR"


def _http_error_message(status_code: int, detail: object) -> str:
    if isinstance(detail, dict):
        msg = detail.get("message")
        if isinstance(msg, str) and msg.strip():
            return msg
    if isinstance(detail, str) and detail.strip():
        return detail

    if status_code == status.HTTP_401_UNAUTHORIZED:
        return "Phiên đăng nhập không hợp lệ hoặc đã hết hạn."
    if status_code == status.HTTP_403_FORBIDDEN:
        return "Bạn không có quyền thực hiện chức năng này."
    if status_code == status.HTTP_404_NOT_FOUND:
        return "Không tìm thấy dữ liệu yêu cầu."

    return "Thông tin gửi lên chưa hợp lệ."


@app.exception_handler(RequestValidationError)
async def request_validation_exception_handler(
    request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content=build_error_response(
            error_code="VALIDATION_ERROR",
            message="Thông tin gửi lên chưa hợp lệ.",
            details=jsonable_encoder(exc.errors(), custom_encoder={Exception: str}),
        ).model_dump(),
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(
    request: Request,
    exc: HTTPException,
) -> JSONResponse:
    details = exc.detail if not isinstance(exc.detail, str) else None
    custom_error_code = (
        exc.detail.get("error_code")
        if isinstance(exc.detail, dict) and isinstance(exc.detail.get("error_code"), str)
        else None
    )

    return JSONResponse(
        status_code=exc.status_code,
        content=build_error_response(
            error_code=custom_error_code or _error_code_from_status(exc.status_code),
            message=_http_error_message(exc.status_code, exc.detail),
            details=details,
        ).model_dump(),
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    logger.exception(
        "Unhandled exception while processing %s %s",
        request.method,
        request.url.path,
        exc_info=exc,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=build_error_response(
            error_code="INTERNAL_SERVER_ERROR",
            message="Hệ thống đang tạm gián đoạn. Vui lòng thử lại sau.",
            details=None,
        ).model_dump(),
    )


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": settings.app_name}


@app.get("/health/db")
def database_health_check() -> JSONResponse:
    health = check_database_health()
    ready = bool(health.get("ready"))
    status_code = status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE
    if settings.is_production:
        return JSONResponse(
            status_code=status_code,
            content={
                "status": "ok" if ready else "degraded",
                "ready": ready,
            },
        )
    return JSONResponse(status_code=status_code, content=health)


@app.get("/ready")
def readiness_check() -> JSONResponse:
    try:
        database = check_database_ready()
        uploads_ready = settings.resolved_upload_dir.exists() and settings.resolved_upload_dir.is_dir()
        db_ready = bool(database.get("connected")) and bool(database.get("ready"))
        ready = db_ready and uploads_ready

        if settings.is_production:
            checks: dict[str, Any] = {
                "database": {"ready": db_ready},
                "uploads": {"ready": uploads_ready},
            }
        else:
            checks = {
                "database": database,
                "uploads": {
                    "ready": uploads_ready,
                    "directory": str(settings.resolved_upload_dir),
                },
            }

        return JSONResponse(
            status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "ready" if ready else "not_ready",
                "ready": ready,
                "service": settings.app_name,
                "checks": checks,
            },
        )
    except Exception:
        logger.exception("Readiness check failed")
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "not_ready",
                "ready": False,
                "service": settings.app_name,
                "checks": {
                    "database": {"ready": False},
                },
            },
        )


from app.modules.notifications.router import router as notifications_router

app.include_router(reports_router, prefix=settings.api_prefix)
app.include_router(auth_router, prefix=settings.api_prefix)
app.include_router(admin_users_router, prefix=settings.api_prefix)
app.include_router(gis_router, prefix=settings.api_prefix)
app.include_router(notifications_router, prefix=settings.api_prefix)
app.mount(
    settings.normalized_upload_url_prefix,
    StaticFiles(directory=settings.resolved_upload_dir.parent),
    name="uploads",
)
