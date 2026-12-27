"""Scheduled download schemas."""

from __future__ import annotations

from pydantic import BaseModel, field_validator

from app.services.download_options import format_schedule_at_utc, parse_schedule_at_utc


class CreateScheduleRequest(BaseModel):
    """Payload to create a scheduled download."""

    uris: list[str] | None = None
    torrent: str | None = None
    options: dict[str, str | list[str]] | None = None
    schedule_at: str  # Timezone-aware ISO8601 timestamp, normalized to UTC

    @field_validator("schedule_at")
    @classmethod
    def _normalize_schedule_at(cls, value: str) -> str:
        return format_schedule_at_utc(parse_schedule_at_utc(value))


class ScheduledDownload(BaseModel):
    """A scheduled download record."""

    id: int
    uris: str
    torrent_b64: str | None = None
    options: str | None = None
    schedule_at: str
    status: str  # pending | dispatched | failed | cancelled
    created_at: str
    dispatched_at: str | None = None
    error_message: str | None = None
