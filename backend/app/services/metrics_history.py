"""In-memory ring buffer for throughput & system metrics history."""

from __future__ import annotations

import asyncio
from collections import deque
from datetime import datetime, timezone
from typing import Any

import structlog

log = structlog.get_logger(__name__)


class MetricsHistoryService:
    """Tracks short/medium/long samples and timeline event markers in memory."""

    def __init__(self) -> None:
        # 5s cadence -> 60 samples = 5 minutes
        self._short: deque[dict[str, Any]] = deque(maxlen=60)
        # 30s cadence -> 120 samples = 1 hour
        self._hour: deque[dict[str, Any]] = deque(maxlen=120)
        # 60s cadence -> 1440 samples = 24 hours
        self._day: deque[dict[str, Any]] = deque(maxlen=1440)
        self._markers: deque[dict[str, Any]] = deque(maxlen=200)
        self._tick = 0
        self._task: asyncio.Task[None] | None = None

    def record_sample(
        self,
        download_speed: int,
        upload_speed: int,
        cpu_percent: float = 0.0,
        ram_percent: float = 0.0,
        ts: str | None = None,
    ) -> None:
        point = {
            "ts": ts or datetime.now(timezone.utc).isoformat(),
            "download": max(0, int(download_speed)),
            "upload": max(0, int(upload_speed)),
            "cpu": round(float(cpu_percent), 1),
            "ram": round(float(ram_percent), 1),
        }
        self._short.append(point)
        if self._tick % 6 == 0:
            self._hour.append(point)
        if self._tick % 12 == 0:
            self._day.append(point)
        self._tick += 1

    def record_marker(self, kind: str, label: str) -> None:
        self._markers.append(
            {
                "ts": datetime.now(timezone.utc).isoformat(),
                "kind": kind,
                "label": label,
            }
        )

    def get_history(self, window: str = "5m") -> dict[str, Any]:
        if window == "24h":
            samples = list(self._day)
        elif window == "1h":
            samples = list(self._hour)
        else:
            window = "5m"
            samples = list(self._short)
        cutoff = samples[0]["ts"] if samples else ""
        markers = [m for m in self._markers if not cutoff or m["ts"] >= cutoff]
        return {"range": window, "samples": samples, "markers": markers}

    def start(self, aria2: Any, system_service: Any, ws_manager: Any = None) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(aria2, system_service, ws_manager))
            log.info("metrics_history_started")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self, aria2: Any, system_service: Any, ws_manager: Any = None) -> None:
        while True:
            try:
                dl = ul = 0
                dl_stat: dict[str, Any] | None = None
                try:
                    dl_stat = await aria2.get_global_stat()
                    dl = int(dl_stat.get("download_speed", 0))
                    ul = int(dl_stat.get("upload_speed", 0))
                except Exception:
                    pass
                cpu = ram = 0.0
                sys_stat: Any = None
                try:
                    sys_stat = await asyncio.to_thread(system_service.get_stats)
                    cpu = sys_stat.cpu_percent
                    ram = sys_stat.ram_percent
                except Exception:
                    pass
                self.record_sample(dl, ul, cpu, ram)
                if ws_manager is not None:
                    if dl_stat is not None:
                        try:
                            await ws_manager.broadcast("download:stats", dl_stat)
                        except Exception:
                            log.debug("ws_download_stats_broadcast_error", exc_info=True)
                    if sys_stat is not None:
                        try:
                            payload = (
                                sys_stat.model_dump(mode="json")
                                if hasattr(sys_stat, "model_dump")
                                else sys_stat
                            )
                            await ws_manager.broadcast("system:stats", payload)
                        except Exception:
                            log.debug("ws_system_stats_broadcast_error", exc_info=True)
            except asyncio.CancelledError:
                return
            except Exception:
                log.debug("metrics_history_sample_error", exc_info=True)
            try:
                await asyncio.sleep(5)
            except asyncio.CancelledError:
                return
