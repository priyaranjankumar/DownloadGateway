"""Background download scheduler service."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Any, Callable, Coroutine

import structlog

from app.database import execute_query, fetch_all, fetch_one
from app.services.aria2 import Aria2Client
from app.services.download_options import (
    format_schedule_at_utc,
    parse_schedule_at_utc,
    validate_task_options,
    validate_torrent_b64,
    validate_uri,
)
from app.services.roots import check_disk_space, parse_nonneg_int

log = structlog.get_logger(__name__)

ScheduleCallback = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]


class SchedulerService:
    """Background task that checks for due scheduled downloads every 30 seconds."""

    def __init__(self, aria2: Aria2Client) -> None:
        self._aria2 = aria2
        self._task: asyncio.Task[None] | None = None
        self._callbacks: list[ScheduleCallback] = []

    def register(self, callback: ScheduleCallback) -> None:
        self._callbacks.append(callback)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._tick_loop())
            log.info("scheduler_started")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            log.info("scheduler_stopped")

    async def _tick_loop(self) -> None:
        while True:
            try:
                await self._process_due()
            except asyncio.CancelledError:
                return
            except Exception:
                log.error("scheduler_tick_failed", exc_info=True)
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                return

    async def _process_due(self) -> None:
        now_dt = datetime.now(timezone.utc)
        now_str = format_schedule_at_utc(now_dt)
        rows = await fetch_all(
            "SELECT * FROM scheduled_downloads WHERE status = 'pending'"
        )
        for row in rows:
            try:
                due_dt = parse_schedule_at_utc(row["schedule_at"])
            except ValueError as exc:
                await execute_query(
                    "UPDATE scheduled_downloads SET status = 'failed', error_message = ? WHERE id = ?",
                    (f"Invalid schedule_at timestamp: {exc}", row["id"]),
                )
                log.error("scheduled_download_invalid_timestamp", id=row["id"], error=str(exc))
                continue
            if due_dt <= now_dt:
                await self._dispatch(row, now_str)

    async def _dispatch(self, row: dict[str, Any], now: str) -> None:
        try:
            is_torrent = bool(row["torrent_b64"])
            raw_uris = json.loads(row["uris"]) if row["uris"] else []
            raw_options = json.loads(row["options"]) if row["options"] else {}
            options = validate_task_options(raw_options, is_torrent=is_torrent)

            torrent_b64: str | None = None
            uris: list[str] = []
            if is_torrent:
                torrent_b64 = validate_torrent_b64(row["torrent_b64"])
            else:
                uris = [validate_uri(u) for u in raw_uris]
                if not uris:
                    raise ValueError("Scheduled download has no valid URIs")

            guard_row = await fetch_one(
                "SELECT value FROM settings WHERE key = 'disk_guard_min_free_gb'"
            )
            min_free_gb = parse_nonneg_int(guard_row["value"], default=0) if guard_row else 0
            if min_free_gb and min_free_gb > 0:
                ok, free_gb = check_disk_space(
                    str(options["dir"]) if options.get("dir") else None,
                    min_free_gb,
                )
                if not ok:
                    raise RuntimeError(
                        f"Insufficient disk space ({free_gb} GB free, minimum {min_free_gb} GB required)"
                    )

            if torrent_b64 is not None:
                gid = await self._aria2.add_torrent(torrent_b64, options)
            else:
                gid = await self._aria2.add_uri(uris, options)

            await execute_query(
                "UPDATE scheduled_downloads SET status = 'dispatched', dispatched_at = ? WHERE id = ?",
                (now, row["id"]),
            )
            log.info("scheduled_download_dispatched", id=row["id"], gid=gid)

            # Notify callbacks
            for cb in self._callbacks:
                try:
                    await cb({"id": row["id"], "gid": gid, "uris": uris})
                except Exception:
                    log.error("schedule_callback_error", exc_info=True)

        except Exception as e:
            await execute_query(
                "UPDATE scheduled_downloads SET status = 'failed', error_message = ? WHERE id = ?",
                (str(e), row["id"]),
            )
            log.error("scheduled_download_failed", id=row["id"], error=str(e))
