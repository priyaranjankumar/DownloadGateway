"""Regression tests for aria2 WebSocket event logging, tracebacks, and metrics push."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app import main as main_mod
from app.services.aria2 import Aria2EventListener
from app.services.metrics_history import MetricsHistoryService
from app.services.system import SystemService
from app.utils.logging import setup_logging


class Aria2EventAndMetricsTests(unittest.IsolatedAsyncioTestCase):
    async def test_on_aria2_event_logs_and_broadcasts_without_type_error(self) -> None:
        buf = io.StringIO()
        with patch.object(main_mod.manager, "broadcast", new_callable=AsyncMock) as broadcast, \
             patch.object(sys, "stdout", buf):
            setup_logging()
            await main_mod.on_aria2_event("onDownloadStart", {"gid": "abc123"})

        broadcast.assert_awaited_once_with("download:started", {"gid": "abc123"})
        lines = [json.loads(line) for line in buf.getvalue().splitlines() if line.strip()]
        match = [entry for entry in lines if entry.get("event") == "aria2_event_received"]
        self.assertEqual(len(match), 1)
        self.assertEqual(match[0]["aria2_event"], "onDownloadStart")
        self.assertEqual(match[0]["gid"], "abc123")

    async def test_dispatch_callback_error_does_not_escape_or_hit_type_error(self) -> None:
        listener = Aria2EventListener("ws://127.0.0.1:6800/jsonrpc")

        async def boom(_event: str, _data: dict) -> None:
            raise RuntimeError("callback boom")

        listener.register(boom)

        buf = io.StringIO()
        with patch.object(sys, "stdout", buf):
            setup_logging()
            await listener._dispatch(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "method": "aria2.onDownloadComplete",
                        "params": [{"gid": "deadbeef"}],
                    }
                )
            )

        lines = [json.loads(line) for line in buf.getvalue().splitlines() if line.strip()]
        match = [entry for entry in lines if entry.get("event") == "aria2_event_callback_error"]
        self.assertEqual(len(match), 1)
        self.assertEqual(match[0]["aria2_event"], "onDownloadComplete")
        self.assertIn("RuntimeError: callback boom", match[0].get("exception", ""))
        self.assertNotIn("exc_info", match[0])

    def test_system_service_uses_non_blocking_cpu_percent(self) -> None:
        with patch("app.services.system.psutil.cpu_percent", return_value=12.5) as cpu_mock:
            svc = SystemService()
            cpu_mock.assert_called_with(interval=None)
            cpu_mock.reset_mock()
            stats = svc.get_stats()
            cpu_mock.assert_called_once_with(interval=None)
            self.assertEqual(stats.cpu_percent, 12.5)

    async def test_metrics_history_broadcasts_ws_stats_on_sample(self) -> None:
        aria2 = SimpleNamespace(
            get_global_stat=AsyncMock(
                return_value={
                    "download_speed": 1024,
                    "upload_speed": 256,
                    "num_active": 1,
                    "num_waiting": 2,
                    "num_stopped": 0,
                }
            )
        )
        fake_stats = SimpleNamespace(
            cpu_percent=14.2,
            ram_percent=38.5,
            model_dump=lambda mode="json": {
                "cpu_percent": 14.2,
                "ram_percent": 38.5,
            },
        )
        sys_svc = SimpleNamespace(get_stats=lambda: fake_stats)
        ws = SimpleNamespace(broadcast=AsyncMock())
        svc = MetricsHistoryService()

        async def stop_after_first(_delay: float) -> None:
            raise asyncio.CancelledError

        with patch("app.services.metrics_history.asyncio.sleep", side_effect=stop_after_first):
            await svc._loop(aria2, sys_svc, ws_manager=ws)

        self.assertEqual(ws.broadcast.await_count, 2)
        ws.broadcast.assert_any_await(
            "download:stats",
            {
                "download_speed": 1024,
                "upload_speed": 256,
                "num_active": 1,
                "num_waiting": 2,
                "num_stopped": 0,
            },
        )
        ws.broadcast.assert_any_await(
            "system:stats",
            {"cpu_percent": 14.2, "ram_percent": 38.5},
        )
        history = svc.get_history("5m")
        self.assertEqual(len(history["samples"]), 1)
        self.assertEqual(history["samples"][0]["download"], 1024)

    def tearDown(self) -> None:
        # Leave stdlib root logger clean for subsequent tests
        logging.getLogger().handlers.clear()


if __name__ == "__main__":
    unittest.main()
