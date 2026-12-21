"""Tests for max_concurrent_downloads validation and aria2 syncing."""

import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from app import database
from app.dependencies import get_current_user
from app.routers import settings as settings_router
from app.services.aria2 import Aria2EventListener, sync_aria2_settings
from fastapi import FastAPI
from fastapi.testclient import TestClient


def _make_fake_session():
    class FakeWS:
        def __aiter__(self):
            return self

        async def __anext__(self):
            raise StopAsyncIteration

    class FakeWSContext:
        async def __aenter__(self):
            return FakeWS()

        async def __aexit__(self, *args):
            return False

    class FakeSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def ws_connect(self, url):
            return FakeWSContext()

    return FakeSession()


class ConcurrencySettingsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = str(Path(self.tmp.name) / "gateway.db")
        self._old_db_path = database._db_path
        database._db_path = self.db_path
        self.addCleanup(self._restore_db_path)
        await database.init_db()

        self.aria2 = AsyncMock()
        self.aria2.get_secret = MagicMock(return_value="")
        self.aria2.set_secret = MagicMock()
        self.aria2.get_global_option = AsyncMock(
            return_value={"max-concurrent-downloads": "5"}
        )
        self.aria2.change_global_option = AsyncMock(return_value="OK")

        self.app = FastAPI()
        self.app.state.aria2 = self.aria2
        self.app.include_router(settings_router.router, prefix="/api")
        self.app.dependency_overrides[get_current_user] = lambda: "test"
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def _restore_db_path(self):
        database._db_path = self._old_db_path

    def test_get_falls_back_to_live_aria2_limit(self):
        self.aria2.get_global_option.return_value = {"max-concurrent-downloads": "3"}
        resp = self.client.get("/api/settings")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["max_concurrent_downloads"], 3)

    def test_get_ignores_out_of_range_live_aria2_limit(self):
        self.aria2.get_global_option.return_value = {"max-concurrent-downloads": "50"}
        resp = self.client.get("/api/settings")
        self.assertEqual(resp.status_code, 200)
        self.assertIsNone(resp.json()["max_concurrent_downloads"])

    def test_put_rejects_out_of_range_values(self):
        for bad in (0, -1, 21):
            resp = self.client.put(
                "/api/settings", json={"max_concurrent_downloads": bad}
            )
            self.assertEqual(resp.status_code, 422, f"Expected 422 for {bad}")
        self.aria2.change_global_option.assert_not_awaited()

    async def test_put_persists_and_applies_limit_to_aria2(self):
        resp = self.client.put("/api/settings", json={"max_concurrent_downloads": 2})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["max_concurrent_downloads"], 2)
        self.aria2.change_global_option.assert_awaited_once_with(
            {"max-concurrent-downloads": "2"}
        )
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'max_concurrent_downloads'"
        )
        self.assertEqual(row["value"], "2")

    async def test_put_does_not_overwrite_other_settings(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_limit', '1024')"
        )
        resp = self.client.put("/api/settings", json={"max_concurrent_downloads": 4})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["max_concurrent_downloads"], 4)
        self.assertEqual(resp.json()["bw_day_limit"], 1024)

    async def test_put_returns_502_and_does_not_persist_when_aria2_fails(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_concurrent_downloads', '5')"
        )
        self.aria2.change_global_option.side_effect = RuntimeError("connection refused")
        resp = self.client.put("/api/settings", json={"max_concurrent_downloads": 2})
        self.assertEqual(resp.status_code, 502)
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'max_concurrent_downloads'"
        )
        self.assertEqual(row["value"], "5")

    async def test_put_returns_503_when_aria2_uninitialized(self):
        del self.app.state.aria2
        resp = self.client.put("/api/settings", json={"max_concurrent_downloads": 2})
        self.assertEqual(resp.status_code, 503)
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'max_concurrent_downloads'"
        )
        self.assertIsNone(row)

    async def test_put_unrelated_setting_does_not_require_aria2(self):
        del self.app.state.aria2
        resp = self.client.put("/api/settings", json={"bw_day_limit": 2048})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["bw_day_limit"], 2048)

    async def test_sync_aria2_settings_applies_and_skips_bad_concurrency(self):
        await sync_aria2_settings(self.aria2)
        self.aria2.change_global_option.assert_not_awaited()

        for bad in ("abc", "0", "99"):
            await database.execute_query(
                "INSERT INTO settings (key, value) VALUES ('max_concurrent_downloads', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = ?",
                (bad, bad),
            )
            self.assertEqual(await sync_aria2_settings(self.aria2), {})
        self.aria2.change_global_option.assert_not_awaited()

        await database.execute_query(
            "UPDATE settings SET value = '2' WHERE key = 'max_concurrent_downloads'"
        )
        self.assertEqual(
            await sync_aria2_settings(self.aria2), {"max-concurrent-downloads": "2"}
        )

    async def _run_listener_once(self, on_connect):
        listener = Aria2EventListener(
            ws_url="ws://example.test/jsonrpc", on_connect=on_connect
        )

        async def stop_after_first(_seconds):
            raise asyncio.CancelledError()

        with (
            patch(
                "app.services.aria2.aiohttp.ClientSession",
                return_value=_make_fake_session(),
            ),
            patch("app.services.aria2.asyncio.sleep", side_effect=stop_after_first),
        ):
            with self.assertRaises(asyncio.CancelledError):
                await listener._listen()

    async def test_ws_listener_calls_on_connect_hook(self):
        called = AsyncMock()
        await self._run_listener_once(called)
        called.assert_awaited_once()

    async def test_ws_listener_survives_on_connect_error(self):
        called = AsyncMock(side_effect=RuntimeError("aria2 not ready"))
        await self._run_listener_once(called)
        called.assert_awaited_once()
