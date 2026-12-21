"""User-facing application settings schema."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator
import re

from app.services.roots import MAX_CONCURRENT_DOWNLOADS, MIN_CONCURRENT_DOWNLOADS

_TIME_RE = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")


class AppSettings(BaseModel):
    """All user-configurable application settings.

    Persisted in the ``settings`` table as key/value pairs.
    """

    download_dir: str | None = None
    max_concurrent_downloads: int | None = Field(
        default=None, ge=MIN_CONCURRENT_DOWNLOADS, le=MAX_CONCURRENT_DOWNLOADS
    )
    max_download_speed: int | None = Field(default=None, ge=0)          # bytes/sec, 0 = unlimited
    max_upload_speed: int | None = Field(default=None, ge=0)            # bytes/sec, 0 = unlimited
    aria2_rpc_secret: str | None = None             # write-only; never returned unmasked
    aria2_rpc_secret_set: bool | None = None        # read-only indicator
    vpn_auto_connect: bool | None = None
    vpn_auto_connect_server: str | None = None
    killswitch_auto_enable: bool | None = None
    ip_check_interval: int | None = Field(default=None, ge=5)
    theme: str | None = None                        # "light" / "dark" / "system"
    notification_download_complete: bool | None = None
    notification_download_error: bool | None = None
    notification_vpn_disconnect: bool | None = None

    # Bandwidth scheduling
    bw_day_start: str | None = None                 # "HH:MM" e.g. "08:00"
    bw_day_end: str | None = None                   # "HH:MM" e.g. "00:00"
    bw_day_limit: int | None = Field(default=None, ge=0)                # bytes/sec, 0 = unlimited
    bw_night_limit: int | None = Field(default=None, ge=0)              # bytes/sec, 0 = unlimited

    @field_validator("bw_day_start", "bw_day_end")
    @classmethod
    def _validate_time_hhmm(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if not _TIME_RE.fullmatch(value):
            raise ValueError("Expected time in HH:MM (24-hour) format")
        return value
