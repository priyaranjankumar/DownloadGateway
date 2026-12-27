"""Download / aria2 schemas."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class DownloadInfo(BaseModel):
    """Rich status of a single aria2 download."""

    gid: str
    status: str
    name: str | None = None
    total_length: int = 0
    completed_length: int = 0
    download_speed: int = 0
    upload_speed: int = 0
    connections: int = 0
    num_seeders: int | None = None
    dir: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    added_at: str | None = None
    completed_at: str | None = None
    info_hash: str | None = None
    is_torrent: bool = False


class AddDownloadRequest(BaseModel):
    """Payload to add a new download.

    * *uris* — one or more HTTP/FTP/magnet URIs.
    * *torrent* — base64-encoded ``.torrent`` file content.
    * *options* — aria2 per-download options (``dir``, ``out``, …).
    """

    uris: list[str] | None = None
    torrent: str | None = None
    options: dict[str, str | list[str]] | None = None


class GlobalStats(BaseModel):
    """Aggregate aria2 statistics."""

    download_speed: int = 0
    upload_speed: int = 0
    num_active: int = 0
    num_waiting: int = 0
    num_stopped: int = 0


class MoveRequest(BaseModel):
    """Reposition a download in the waiting queue."""

    gid: str
    position: int
    how: str = "POS_SET"


class DownloadHistoryItem(BaseModel):
    """One row from the download_history table."""

    id: int
    gid: str
    name: str
    size: int
    status: str
    download_speed: int
    completed_at: str
    uri: str | None = None


class BulkDownloadRequest(BaseModel):
    """Bulk queue action request."""

    action: Literal["pause", "resume", "remove", "move"]
    gids: list[str] = Field(..., min_length=1, max_length=200)
    delete_files: bool = False
    dir: str | None = None
    create_dir: bool = True

    @field_validator("gids")
    @classmethod
    def _dedupe_gids(cls, value: list[str]) -> list[str]:
        seen: set[str] = set()
        deduped: list[str] = []
        for raw in value:
            gid = raw.strip()
            if not gid:
                raise ValueError("GID values must not be empty")
            if gid not in seen:
                seen.add(gid)
                deduped.append(gid)
        if not deduped:
            raise ValueError("At least one GID is required")
        return deduped


class BulkItemResult(BaseModel):
    """Outcome for a single download GID in a bulk operation."""

    gid: str
    ok: bool
    status: str | None = None
    error: str | None = None
    moved_to: str | None = None


class BulkDownloadResponse(BaseModel):
    """Aggregated outcome for a bulk queue operation."""

    action: str
    total: int
    succeeded: int
    failed: int
    results: list[BulkItemResult]


class ClearStoppedRequest(BaseModel):
    """Request to clear entries from aria2's stopped result list."""

    statuses: list[Literal["complete", "error", "removed"]] | None = None


class ClearStoppedResponse(BaseModel):
    """Result of clearing aria2's stopped list."""

    cleared: int
    failed: int
    mode: Literal["purge", "selective"]


class BatchDownloadItem(BaseModel):
    """One download task inside a batch add request."""

    uris: list[str] = Field(..., min_length=1, max_length=10)
    options: dict[str, str | list[str]] | None = None


class BatchDownloadRequest(BaseModel):
    """Batch queue request (Link Grabber / multi-URL UI add)."""

    items: list[BatchDownloadItem] = Field(..., min_length=1, max_length=100)
    options: dict[str, str | list[str]] | None = None
    skip_duplicates: bool = False


class BatchItemResult(BaseModel):
    """Outcome for one item in a batch add request."""

    index: int
    uri: str
    ok: bool
    skipped: bool = False
    gid: str | None = None
    error: str | None = None


class BatchDownloadResponse(BaseModel):
    """Aggregated outcome for a batch add request."""

    total: int
    succeeded: int
    skipped: int
    failed: int
    results: list[BatchItemResult]
