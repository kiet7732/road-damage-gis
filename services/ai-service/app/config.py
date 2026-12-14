from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[1]
try:
    REPO_ROOT = Path(__file__).resolve().parents[3]
except IndexError:
    REPO_ROOT = BASE_DIR
ROOT_ENV_FILE = REPO_ROOT / ".env"
SERVICE_ENV_FILE = BASE_DIR / ".env"

load_dotenv(ROOT_ENV_FILE, override=False)
load_dotenv(SERVICE_ENV_FILE, override=True)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_ENV_FILE, SERVICE_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Road Damage GIS AI Service"
    service_host: str = Field(default="127.0.0.1", alias="AI_SERVICE_HOST")
    service_port: int = Field(default=8001, alias="AI_SERVICE_PORT")
    service_url: str = Field(default="http://localhost:8001", alias="AI_SERVICE_URL")
    api_prefix: str = Field(default="/api/ai", alias="AI_API_PREFIX")
    model_path: str = Field(
        default="./models/best_26s_rdd_vn.pt",
        alias="AI_MODEL_PATH",
    )
    image_size: int = Field(default=960, ge=64, le=2048, alias="AI_IMAGE_SIZE")
    secondary_image_size: int = Field(default=640, ge=0, le=2048, alias="AI_SECONDARY_IMAGE_SIZE")
    confidence_threshold: float = Field(default=0.20, ge=0.0, le=1.0, alias="AI_CONFIDENCE_THRESHOLD")
    consensus_confidence_threshold: float = Field(
        default=0.14, ge=0.0, le=1.0, alias="AI_CONSENSUS_CONFIDENCE_THRESHOLD"
    )
    consensus_iou_threshold: float = Field(
        default=0.30, ge=0.0, le=1.0, alias="AI_CONSENSUS_IOU_THRESHOLD"
    )
    enable_flip_fallback: bool = Field(default=True, alias="AI_ENABLE_FLIP_FALLBACK")
    flip_fallback_trigger_conf: float = Field(
        default=0.35, ge=0.0, le=1.0, alias="AI_FLIP_FALLBACK_TRIGGER_CONF"
    )
    iou_threshold: float = Field(default=0.35, ge=0.0, le=1.0, alias="AI_IOU_THRESHOLD")
    agnostic_nms: bool = Field(default=True, alias="AI_AGNOSTIC_NMS")
    containment_threshold: float = Field(default=0.70, ge=0.0, le=1.0, alias="AI_CONTAINMENT_THRESHOLD")
    min_box_area_ratio: float = Field(default=0.0008, ge=0.0, le=0.5, alias="AI_MIN_BOX_AREA_RATIO")
    max_detections: int = Field(default=5, ge=1, le=50, alias="AI_MAX_DETECTIONS")
    device: str = Field(default="auto", alias="AI_DEVICE")
    inference_timeout_seconds: float = Field(default=25, gt=0.0, le=120.0, alias="AI_INFERENCE_TIMEOUT_SECONDS")
    max_upload_size_mb: int = Field(default=15, alias="AI_MAX_UPLOAD_SIZE_MB")
    max_image_dimension: int = Field(default=1600, alias="AI_MAX_IMAGE_DIMENSION")
    max_image_pixels: int = Field(default=25_000_000, alias="AI_MAX_IMAGE_PIXELS")
    cors_allowed_origins: str = Field(default="*", alias="AI_CORS_ALLOWED_ORIGINS")

    @field_validator("secondary_image_size")
    @classmethod
    def validate_secondary_image_size(cls, value: int) -> int:
        if value != 0 and value < 64:
            raise ValueError("AI_SECONDARY_IMAGE_SIZE phải bằng 0 (tắt) hoặc trong khoảng 64..2048")
        return value

    @property
    def resolved_model_path(self) -> Path:
        raw_path = Path(self.model_path).expanduser()
        if raw_path.is_absolute():
            return raw_path.resolve()

        return (BASE_DIR / raw_path).resolve()

    @property
    def yolo_device(self) -> str | None:
        return None if self.device.lower() == "auto" else self.device

    @property
    def max_upload_size_bytes(self) -> int:
        return self.max_upload_size_mb * 1024 * 1024

    @property
    def normalized_service_url(self) -> str:
        return self.service_url.rstrip("/")

    @property
    def cors_origins_list(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.cors_allowed_origins.split(",")
            if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
