from pathlib import Path
from typing import Any, Literal, Self
from urllib.parse import urlsplit

from dotenv import dotenv_values
from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from .paths import API_DIR, DEFAULT_DATA_DIR

GPU_RESOURCES = {"gpu_count": 1, "gpu_use": 1, "cpu_count": 0}


def _same_origin(first: str, second: str) -> bool:
    a, b = urlsplit(first.strip()), urlsplit(second.strip())
    return bool(a.scheme and a.netloc) and (a.scheme.lower(), a.netloc.lower()) == (
        b.scheme.lower(),
        b.netloc.lower(),
    )


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="NOVELU_",
        env_file=API_DIR / ".env",
        env_file_encoding="utf-8-sig",
        extra="ignore",
        populate_by_name=True,
        hide_input_in_errors=True,
    )

    ai_provider: Literal["gpstation", "mock"] = "gpstation"
    gpstation_api_url: str = ""
    gpstation_api_token: str = Field("", repr=False)
    caemble_client_env: str = r"E:\caemble\public\config\client.env"
    rtc_ice_servers_json: str = Field("", repr=False)
    keep_warm_sessions: bool = True
    session_idle_ttl_seconds: int = Field(900, ge=0)
    llm_resources: dict[str, Any] = Field(
        GPU_RESOURCES, validation_alias="NOVELU_LLM_RESOURCES_JSON"
    )
    image_resources: dict[str, Any] = Field(
        GPU_RESOURCES, validation_alias="NOVELU_IMAGE_RESOURCES_JSON"
    )
    default_llm_model: str = ""
    default_image_model: str = ""
    default_image_width: int = 1280
    default_image_height: int = 736
    llm_think: bool = False
    llm_thinking_effort: Literal["default", "low"] = "low"
    llm_max_tokens: int = 4096
    llm_temperature: float = 0.75
    llm_timeout_seconds: float = 300.0
    image_timeout_seconds: float = 300.0
    catalog_timeout_seconds: float = 90.0
    cors_origins: list[str] = ["http://127.0.0.1:5176", "http://localhost:5176"]
    data_dir: Path = DEFAULT_DATA_DIR

    @model_validator(mode="after")
    def load_client_env(self) -> Self:
        path = Path(self.caemble_client_env)
        if not (self.gpstation_configured and self.rtc_ice_servers_json) and path.is_file():
            values = dotenv_values(path, encoding="utf-8-sig", interpolate=False)
            explicit_url = self.gpstation_api_url.strip()
            fallback_url = (values.get("CAEMBLE_API_URL") or "").strip()
            self.gpstation_api_url = explicit_url or fallback_url
            if not self.gpstation_api_token and (
                not explicit_url or _same_origin(explicit_url, fallback_url)
            ):
                self.gpstation_api_token = values.get("CAEMBLE_API_TOKEN") or ""
            self.rtc_ice_servers_json = (
                self.rtc_ice_servers_json or values.get("CAEMBLE_RTC_ICE_SERVERS_JSON") or ""
            )
        return self

    @property
    def gpstation_configured(self) -> bool:
        return bool(self.gpstation_api_url and self.gpstation_api_token)
