import logging

import httpx

from app.config import Settings
from app.modules.reports.schemas import AiDetectionResult


class AiServiceError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        error_code: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code


logger = logging.getLogger(__name__)

_SHARED_HTTP_CLIENTS: dict[float, httpx.AsyncClient] = {}


def _get_shared_ai_client(timeout_seconds: float) -> httpx.AsyncClient:
    key = round(float(timeout_seconds), 2)
    client = _SHARED_HTTP_CLIENTS.get(key)
    if client is None or client.is_closed:
        timeout = httpx.Timeout(
            timeout=timeout_seconds,
            connect=min(5.0, timeout_seconds),
        )
        limits = httpx.Limits(max_connections=20, max_keepalive_connections=10, keepalive_expiry=30.0)
        client = httpx.AsyncClient(timeout=timeout, limits=limits)
        _SHARED_HTTP_CLIENTS[key] = client
    return client


async def close_shared_ai_clients() -> None:
    clients = list(_SHARED_HTTP_CLIENTS.values())
    _SHARED_HTTP_CLIENTS.clear()
    for client in clients:
        if not client.is_closed:
            await client.aclose()


class AiServiceClient:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    async def detect_road_damage(
        self,
        image_bytes: bytes,
        filename: str,
        content_type: str,
    ) -> AiDetectionResult:
        try:
            client = _get_shared_ai_client(self.settings.ai_timeout_seconds)
            response = await client.post(
                self.settings.ai_detect_url,
                files={
                    "image": (
                        filename,
                        image_bytes,
                        content_type,
                    )
                },
                headers={"Accept": "application/json"},
            )

            if response.status_code >= 400:
                message, error_code = self._extract_error_payload(response)
                logger.warning(
                    "AI Service returned %s for file %s (%s bytes): %s",
                    response.status_code,
                    filename,
                    len(image_bytes),
                    message,
                )
                raise AiServiceError(
                    message,
                    status_code=response.status_code,
                    error_code=error_code,
                )

            return AiDetectionResult.model_validate(response.json())
        except httpx.TimeoutException as exc:
            logger.warning("AI Service timeout after %ss", self.settings.ai_timeout_seconds)
            raise AiServiceError("AI Service phản hồi quá thời gian cho phép.") from exc
        except httpx.RequestError as exc:
            logger.warning("AI Service request error: %s", exc)
            raise AiServiceError("Không thể kết nối AI Service.") from exc
        except Exception as exc:
            if isinstance(exc, AiServiceError):
                raise
            logger.exception("Unexpected AI Service error")
            raise AiServiceError("AI Service gặp sự cố tạm thời khi phân tích ảnh.") from exc

    def _extract_error_payload(
        self,
        response: httpx.Response,
    ) -> tuple[str, str | None]:
        try:
            payload = response.json()
        except ValueError:
            return (
                f"AI Service lỗi {response.status_code}.",
                None,
            )

        if isinstance(payload, dict):
            message = payload.get("message") or payload.get("detail")
            error_code = payload.get("error_code")
            if isinstance(message, str) and message.strip():
                return message.strip(), error_code if isinstance(error_code, str) else None

        return f"AI Service lỗi {response.status_code}.", None
