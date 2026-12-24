"""Regression tests for bugs and security fixes found during audit."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, call, patch

from app import database, main as app_main
from app.config import settings as app_config
from app.dependencies import get_current_user
from app.routers import downloads as downloads_router, schedules as schedules_router, settings as settings_router
from app.services.bandwidth_scheduler import BandwidthScheduler
from app.services.files import FileService
from app.services.ip_checker import IPCheckerService
from app.services.killswitch import KillSwitchService
from app.services.log_streamer import LogStreamer
from app.utils.process import CommandResult
from fastapi import FastAPI
from fastapi.testclient import TestClient


class AuditFixesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.primary = Path(self.tmp.name) / "downloads"
        self.primary.mkdir()
        self._old_db_path = database._db_path
        self._old_dl = app_config.download_dir
        self._old_extra = list(app_config.extra_dirs)
        database._db_path = str(Path(self.tmp.name) / "gateway.db")
        app_config.download_dir = str(self.primary)
        app_config.extra_dirs = []
        self.addCleanup(self._restore)
        await database.init_db()

        self.aria2 = AsyncMock()
        self.aria2.get_secret = MagicMock(return_value="old-secret")
        self.aria2.set_secret = MagicMock()
        self.aria2.get_global_option = AsyncMock(return_value={"max-concurrent-downloads": "5"})
        self.aria2.change_global_option = AsyncMock(return_value="OK")
        self.aria2.add_uri = AsyncMock(return_value="gid123")
        self.bw_scheduler = BandwidthScheduler(self.aria2)

        self.app = FastAPI()
        self.app.state.aria2 = self.aria2
        self.app.state.bw_scheduler = self.bw_scheduler
        self.app.include_router(settings_router.router, prefix="/api")
        self.app.include_router(downloads_router.router, prefix="/api")
        self.app.include_router(schedules_router.router, prefix="/api")
        self.app.dependency_overrides[get_current_user] = lambda: "test"
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def _restore(self):
        database._db_path = self._old_db_path
        app_config.download_dir = self._old_dl
        app_config.extra_dirs = self._old_extra

    async def test_settings_single_rpc_and_secret_rollback(self):
        # Single change_global_option call even with concurrency + bandwidth speed
        resp = self.client.put(
            "/api/settings",
            json={"max_concurrent_downloads": 2, "max_download_speed": 1000},
        )
        self.assertEqual(resp.status_code, 200)
        self.aria2.change_global_option.assert_awaited_once_with(
            {"max-concurrent-downloads": "2", "max-overall-download-limit": "1000"}
        )

        # Whitespace secret must not overwrite stored secret
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('aria2_rpc_secret', 'old-secret')"
        )
        resp_ws = self.client.put("/api/settings", json={"aria2_rpc_secret": "   "})
        self.assertEqual(resp_ws.status_code, 200)
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'aria2_rpc_secret'"
        )
        self.assertEqual(row["value"], "old-secret")

        # Secret rollback when combined RPC fails
        self.aria2.change_global_option.side_effect = RuntimeError("auth failed")
        resp_fail = self.client.put(
            "/api/settings",
            json={"aria2_rpc_secret": "new-secret", "max_concurrent_downloads": 3},
        )
        self.assertEqual(resp_fail.status_code, 502)
        self.assertEqual(
            self.aria2.set_secret.call_args_list,
            [call("new-secret"), call("old-secret")],
        )
        row_after = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'aria2_rpc_secret'"
        )
        self.assertEqual(row_after["value"], "old-secret")

    async def test_downloads_400_not_swallowed_and_dir_sandboxed_and_history_paginated(self):
        # Empty request must return 400, not 500
        self.assertEqual(self.client.post("/api/downloads", json={}).status_code, 400)
        # Out-of-sandbox dir rejected
        self.assertEqual(
            self.client.post(
                "/api/downloads",
                json={"uris": ["https://example.test/a"], "options": {"dir": "/etc"}},
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                "/api/schedules",
                json={
                    "uris": ["https://example.test/a"],
                    "schedule_at": "2099-01-01T00:00:00Z",
                    "options": {"dir": "/etc"},
                },
            ).status_code,
            400,
        )
        # History pagination
        for i in range(5):
            await database.execute_query(
                "INSERT INTO download_history (gid, name, size, status, download_speed, completed_at, uri) "
                "VALUES (?, ?, 10, 'complete', 1, '2026-01-01T00:00:00Z', 'https://example.test')",
                (f"g{i}", f"file-{i}"),
            )
        page = self.client.get("/api/downloads/history", params={"limit": 2, "offset": 1})
        self.assertEqual(page.status_code, 200)
        self.assertEqual([item["gid"] for item in page.json()], ["g3", "g2"])

    def test_file_service_empty_roots_raises_permission_error(self):
        app_config.download_dir = ""
        app_config.extra_dirs = []
        with self.assertRaises(PermissionError):
            FileService().list_dir("")

    async def test_killswitch_uses_dedicated_chains_not_global_flush(self):
        mock_run = AsyncMock(return_value=CommandResult("", "", 0))
        with patch("app.services.killswitch.run_command", mock_run):
            ks = KillSwitchService()
            await ks.enable("192.168.1.0/24", "wg0")
            await ks.disable()
        invocations = [c.args for c in mock_run.await_args_list]
        # Never call bare `iptables -F` or `iptables -X` or change global `-P`
        for args in invocations:
            self.assertNotEqual(args, ("iptables", "-F"))
            self.assertNotEqual(args, ("iptables", "-X"))
            self.assertNotIn("-P", args)
        self.assertTrue(any(a == ("iptables", "-N", "DG_KILLSWITCH_IN") for a in invocations))

    async def test_log_streamer_bounded_tail_and_sudo_journal(self):
        log_path = Path(self.tmp.name) / "big.log"
        lines = [f"line-{i:05d} " + ("x" * 100) for i in range(1000)]
        log_path.write_text("\n".join(lines) + "\n")
        tail = await LogStreamer._tail_file(str(log_path), 5)
        self.assertEqual(tail, lines[-5:])

        captured_args = {}

        class FakeProc:
            returncode = None
            stdout = None

            def terminate(self):
                pass

        async def fake_exec(*args, **kwargs):
            captured_args["args"] = args
            raise __import__("asyncio").CancelledError()

        with patch(
            "app.services.log_streamer.asyncio.create_subprocess_exec",
            side_effect=fake_exec,
        ):
            await LogStreamer._follow_journal("system", "wg-quick@wg0", AsyncMock())
        self.assertEqual(captured_args["args"][:2], ("/usr/bin/sudo", "/usr/bin/journalctl"))

    async def test_ip_checker_https_ipwhois_parsing(self):
        checker = IPCheckerService()

        class FakeResp:
            status = 200

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def json(self, content_type=None):
                return {
                    "success": True,
                    "ip": "203.0.113.10",
                    "country": "Singapore",
                    "city": "Singapore",
                    "connection": {"asn": 13335, "isp": "Example ISP"},
                }

        fake_session = MagicMock()
        fake_session.get = MagicMock(return_value=FakeResp())
        with patch.object(checker, "_get_session", AsyncMock(return_value=fake_session)):
            info = await checker._fetch_ip()
        fake_session.get.assert_called_once()
        self.assertTrue(fake_session.get.call_args.args[0].startswith("https://"))
        self.assertEqual(info.ip, "203.0.113.10")
        self.assertEqual(info.asn, "AS13335")
        self.assertEqual(info.provider, "Example ISP")

    def test_aria2_event_map_matches_frontend_ws_events(self):
        self.assertEqual(app_main._ARIA2_EVENT_MAP["onDownloadStart"], "download:started")
        self.assertEqual(app_main._ARIA2_EVENT_MAP["onDownloadComplete"], "download:completed")
        self.assertEqual(app_main._ARIA2_EVENT_MAP["onDownloadPause"], "download:paused")
        self.assertEqual(app_main._ARIA2_EVENT_MAP["onDownloadError"], "download:error")

    async def test_bw_scheduler_force_does_not_overwrite_aria2_conf_when_unconfigured(self):
        await self.bw_scheduler.apply_now(force=True)
        self.aria2.change_global_option.assert_not_awaited()

    def test_aria2_parse_status_includes_uri(self):
        from app.services.aria2 import Aria2Client

        client = Aria2Client("http://localhost:6800/jsonrpc", "")
        parsed = client._parse_status(
            {
                "gid": "abc",
                "status": "complete",
                "files": [
                    {
                        "path": "/downloads/file.zip",
                        "uris": [{"uri": "https://example.test/file.zip"}],
                    }
                ],
            }
        )
        self.assertEqual(parsed["uri"], "https://example.test/file.zip")
        parsed_empty = client._parse_status({"gid": "def", "status": "complete"})
        self.assertIsNone(parsed_empty["uri"])

    async def test_get_settings_skips_invalid_legacy_db_rows(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_concurrent_downloads', '50')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_start', '99:99')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_upload_speed', '1024')"
        )
        resp = self.client.get("/api/settings")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        # Bad concurrency falls back to live aria2 (5); bad time skipped; good field kept
        self.assertEqual(body["max_concurrent_downloads"], 5)
        self.assertIsNone(body["bw_day_start"])
        self.assertEqual(body["max_upload_speed"], 1024)

    async def test_put_secret_only_probes_aria2_and_rolls_back(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('aria2_rpc_secret', 'old-secret')"
        )
        self.aria2.get_global_option.side_effect = RuntimeError("unauthorized")
        resp = self.client.put("/api/settings", json={"aria2_rpc_secret": "bad-secret"})
        self.assertEqual(resp.status_code, 502)
        self.assertEqual(
            self.aria2.set_secret.call_args_list,
            [call("bad-secret"), call("old-secret")],
        )
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'aria2_rpc_secret'"
        )
        self.assertEqual(row["value"], "old-secret")

    async def test_killswitch_rolls_back_on_partial_failure_and_checks_jumps(self):
        ks = KillSwitchService()

        # Orphan rules with marker but no jumps in INPUT/FORWARD/OUTPUT -> False
        orphan_output = "-A DG_KILLSWITCH_IN -j DROP -m comment --comment DG_KILLSWITCH\n"
        with patch(
            "app.services.killswitch.run_command",
            AsyncMock(return_value=CommandResult(orphan_output, "", 0)),
        ):
            self.assertFalse(await ks.is_enabled())

        # All 3 jump rules present -> True
        active_output = "\n".join(
            [
                "-A INPUT -m comment --comment DG_KILLSWITCH -j DG_KILLSWITCH_IN",
                "-A FORWARD -m comment --comment DG_KILLSWITCH -j DG_KILLSWITCH_FWD",
                "-A OUTPUT -m comment --comment DG_KILLSWITCH -j DG_KILLSWITCH_OUT",
            ]
        )
        with patch(
            "app.services.killswitch.run_command",
            AsyncMock(return_value=CommandResult(active_output, "", 0)),
        ):
            self.assertTrue(await ks.is_enabled())

        # Partial failure during rule install triggers cleanup via disable()
        calls = []

        async def fail_midway(*args, **kwargs):
            calls.append(args)
            if args[:2] == ("iptables", "-A") and "192.168.1.0/24" in args:
                raise RuntimeError("bad subnet")
            return CommandResult("", "", 0)

        with patch("app.services.killswitch.run_command", side_effect=fail_midway):
            with self.assertRaises(RuntimeError):
                await ks.enable("192.168.1.0/24", "wg0")
        # disable() should have run again after the failure to remove DG_KILLSWITCH_IN
        self.assertTrue(
            sum(1 for a in calls if a == ("iptables", "-X", "DG_KILLSWITCH_IN")) >= 2
        )

    async def test_follow_journal_cleans_up_subprocess_on_cancel(self):
        class FakeStdout:
            def __aiter__(self):
                return self

            async def __anext__(self):
                raise __import__("asyncio").CancelledError()

        proc = MagicMock()
        proc.returncode = None
        proc.stdout = FakeStdout()
        proc.terminate = MagicMock()
        proc.wait = AsyncMock(return_value=0)
        proc.kill = MagicMock()

        with patch(
            "app.services.log_streamer.asyncio.create_subprocess_exec",
            AsyncMock(return_value=proc),
        ):
            await LogStreamer._follow_journal("system", "wg-quick@wg0", AsyncMock())
        proc.terminate.assert_called_once()
        proc.wait.assert_awaited_once()

    async def test_lifespan_refuses_default_or_empty_secret_key(self):
        old_key = app_config.secret_key
        old_debug = app_config.debug
        try:
            app_config.debug = False
            for bad_key in ("CHANGE-ME-ON-FIRST-RUN", "", "   "):
                app_config.secret_key = bad_key
                with patch("app.main.init_db", AsyncMock()) as mock_init:
                    with self.assertRaises(RuntimeError):
                        async with app_main.lifespan(app_main.create_app()):
                            pass
                    mock_init.assert_not_awaited()

            # Debug mode warns instead of raising the secret_key guard
            app_config.debug = True
            app_config.secret_key = "CHANGE-ME-ON-FIRST-RUN"
            with patch("app.main.log.warning") as mock_warn, \
                 patch("app.main.init_db", AsyncMock(side_effect=RuntimeError("stop-after-guard"))):
                with self.assertRaisesRegex(RuntimeError, "stop-after-guard"):
                    async with app_main.lifespan(app_main.create_app()):
                        pass
                mock_warn.assert_any_call(
                    "insecure_default_secret_key",
                    hint="Set DG_SECRET_KEY to a strong random value outside debug mode.",
                )
        finally:
            app_config.secret_key = old_key
            app_config.debug = old_debug
