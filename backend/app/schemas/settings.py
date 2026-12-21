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

    # Automation, safety & external alerts
    history_retention_days: int | None = Field(default=None, ge=0, le=3650)
    pause_on_vpn_drop: bool | None = None
    auto_disconnect_when_idle: bool | None = None
    disk_guard_min_free_gb: int | None = Field(default=None, ge=0, le=10000)
    watch_folder_enabled: bool | None = None
    watch_folder_path: str | None = None
    webhook_url: str | None = None
    webhook_provider: str | None = None             # "generic"|"discord"|"slack"|"ntfy"|"telegram"
    webhook_chat_id: str | None = None
    webhook_token: str | None = None                # write-only secret
    webhook_token_set: bool | None = None           # read-only indicator
    jellyfin_webhook_url: str | None = None
    media_server_type: str | None = None            # "auto"|"jellyfin"|"plex"
    media_server_token: str | None = None           # write-only secret (X-Plex-Token / X-Emby-Token)
    media_server_token_set: bool | None = None      # read-only indicator
    auto_extract_archives: bool | None = None
    delete_archive_after_extract: bool | None = None
    accent_color: str | None = None                 # "indigo"|"emerald"|"cyan"|"rose"|"amber"

    @field_validator("bw_day_start", "bw_day_end")
    @classmethod
    def _validate_time_hhmm(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if not _TIME_RE.fullmatch(value):
            raise ValueError("Expected time in HH:MM (24-hour) format")
        return value

    @field_validator("theme")
    @classmethod
    def _validate_theme(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if value not in {"light", "dark", "system"}:
            raise ValueError("theme must be 'light', 'dark', or 'system'")
        return value

    @field_validator("accent_color")
    @classmethod
    def _validate_accent(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if value not in {"indigo", "emerald", "cyan", "rose", "amber"}:
            raise ValueError("Invalid accent_color")
        return value

    @field_validator("webhook_provider")
    @classmethod
    def _validate_webhook_provider(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if value not in {"generic", "discord", "slack", "ntfy", "telegram"}:
            raise ValueError("Invalid webhook_provider")
        return value

    @field_validator("media_server_type")
    @classmethod
    def _validate_media_server_type(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        if value not in {"auto", "jellyfin", "plex"}:
            raise ValueError("media_server_type must be 'auto', 'jellyfin', or 'plex'")
        return value
