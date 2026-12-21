"""Bandwidth scheduling service — applies speed limits based on time-of-day."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Any

import structlog

from app.database import fetch_all
from app.services.aria2 import Aria2Client
from app.services.roots import parse_nonneg_int

log = structlog.get_logger(__name__)


def evaluate_bandwidth_target(
    settings_map: dict[str, Any],
    now: datetime | None = None,
) -> tuple[str, int, bool]:
    """Return ``(window_name, limit_bytes_per_sec, schedule_active)``."""
    day_start = settings_map.get("bw_day_start") or "08:00"
    day_end = settings_map.get("bw_day_end") or "00:00"
    day_limit = parse_nonneg_int(settings_map.get("bw_day_limit"), default=0) or 0
    night_limit = parse_nonneg_int(settings_map.get("bw_night_limit"), default=0) or 0
    base_limit = parse_nonneg_int(settings_map.get("max_download_speed"), default=0) or 0

    if day_limit == 0 and night_limit == 0:
        return "default", base_limit, False

    current_time = (now or datetime.now()).strftime("%H:%M")
    if day_end > day_start:
        is_day = day_start <= current_time < day_end
    else:
        # Overnight wrap (e.g., 08:00 -> 00:00) or equal start/end
        is_day = current_time >= day_start or current_time < day_end

    if is_day:
        return "day", day_limit, True
    return "night", night_limit, True


class BandwidthScheduler:
    """Checks current time against configured bandwidth windows and applies limits."""

    def __init__(self, aria2: Aria2Client) -> None:
        self._aria2 = aria2
        self._task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()
        # Tracks (window_name, applied_limit_bytes_per_sec)
        self._last_state: tuple[str, int] | None = None

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._tick_loop())
            log.info("bandwidth_scheduler_started")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            log.info("bandwidth_scheduler_stopped")

    def record_applied(self, window_name: str, limit: int) -> None:
        """Record an already-applied download limit so the next tick won't duplicate it."""
        self._last_state = (window_name, limit)

    async def apply_now(self, force: bool = False) -> None:
        """Immediately evaluate settings and update aria2 if needed."""
        async with self._lock:
            await self._apply_current_window(force=force)

    async def _tick_loop(self) -> None:
        while True:
            try:
                await self.apply_now()
            except asyncio.CancelledError:
                return
            except Exception:
                log.error("bandwidth_tick_failed", exc_info=True)
            try:
                await asyncio.sleep(60)  # Check every minute
            except asyncio.CancelledError:
                return

    async def _apply_current_window(self, force: bool = False) -> None:
        """Read settings, determine active window, apply speed limits."""
        rows = await fetch_all("SELECT key, value FROM settings")
        settings_map = {r["key"]: r["value"] for r in rows}

        window_name, limit, schedule_active = evaluate_bandwidth_target(settings_map)
        has_base_limit = settings_map.get("max_download_speed") not in (None, "")

        if not schedule_active and not has_base_limit:
            # Leave aria2.conf untouched when neither schedule nor base limit
            # is configured (including on reconnect), unless clearing a prior
            # schedule window back to unlimited.
            if self._last_state is None or self._last_state[0] == "default":
                return

        target_state = (window_name, limit)
        if not force and target_state == self._last_state:
            return

        limit_str = str(limit)
        try:
            await self._aria2.change_global_option(
                {"max-overall-download-limit": limit_str}
            )
            self._last_state = target_state
            log.info(
                "bandwidth_limit_applied",
                window=window_name,
                limit=limit_str,
            )
        except Exception:
            log.error("bandwidth_limit_apply_failed", exc_info=True)
            raise
