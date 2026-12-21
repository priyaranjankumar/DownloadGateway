"""Tests for aria2 settings wiring, BandwidthScheduler, multi-root files, disk stats, and main.py hardening."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from app import database, main as app_main
from app.config import settings as app_config
from app.dependencies import get_current_user
from app.routers import files as files_router, settings as settings_router
from app.services.aria2 import sync_aria2_settings, validate_download_dir
from app.services.bandwidth_scheduler import BandwidthScheduler
from app.services.files import FileService
from app.services.system import SystemService
from app.utils.process import CommandResult
from fastapi import FastAPI
from fastapi.testclient import TestClient


class WiringAndHardeningTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.primary = Path(self.tmp.name) / "downloads"
        self.movies = Path(self.tmp.name) / "Movies"
        self.primary.mkdir()
        self.movies.mkdir()

        self._old_db_path = database._db_path
        database._db_path = str(Path(self.tmp.name) / "gateway.db")
        self.addCleanup(self._restore_config)
        self._old_dl = app_config.download_dir
        self._old_extra = list(app_config.extra_dirs)
        self._old_secret = app_config.aria2_rpc_secret
        self._old_cors = list(app_config.cors_origins)
        app_config.download_dir = str(self.primary)
        app_config.extra_dirs = [str(self.movies)]
        app_config.aria2_rpc_secret = ""
        app_config.cors_origins = []
        await database.init_db()

        self.aria2 = AsyncMock()
        self.aria2.get_secret = MagicMock(return_value="")
        self.aria2.set_secret = MagicMock()
        self.aria2.get_global_option = AsyncMock(
            return_value={
                "max-concurrent-downloads": "5",
                "max-overall-download-limit": "0",
                "max-overall-upload-limit": "0",
                "dir": str(self.primary),
            }
        )
        self.aria2.change_global_option = AsyncMock(return_value="OK")
        self.bw_scheduler = BandwidthScheduler(self.aria2)

        self.app = FastAPI()
        self.app.state.aria2 = self.aria2
        self.app.state.bw_scheduler = self.bw_scheduler
        self.app.include_router(settings_router.router, prefix="/api")
        self.app.include_router(files_router.router, prefix="/api")
        self.app.dependency_overrides[get_current_user] = lambda: "test"
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def _restore_config(self):
        database._db_path = self._old_db_path
        app_config.download_dir = self._old_dl
        app_config.extra_dirs = self._old_extra
        app_config.aria2_rpc_secret = self._old_secret
        app_config.cors_origins = self._old_cors

    async def test_aria2_settings_live_wiring_and_secret_masking(self):
        sub = self.primary / "complete"
        sub.mkdir()
        resp = self.client.put(
            "/api/settings",
            json={
                "max_concurrent_downloads": 3,
                "max_download_speed": 1000000,
                "max_upload_speed": 50000,
                "download_dir": str(sub),
                "aria2_rpc_secret": "super-secret-token",
            },
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertIsNone(body["aria2_rpc_secret"])
        self.assertTrue(body["aria2_rpc_secret_set"])
        self.aria2.set_secret.assert_called_once_with("super-secret-token")
        self.aria2.change_global_option.assert_any_await(
            {
                "max-concurrent-downloads": "3",
                "max-overall-upload-limit": "50000",
                "dir": str(sub.resolve()),
                "max-overall-download-limit": "1000000",
            }
        )

        # Blank secret on subsequent save must keep existing secret intact
        resp2 = self.client.put("/api/settings", json={"aria2_rpc_secret": ""})
        self.assertEqual(resp2.status_code, 200)
        self.assertIsNone(resp2.json()["aria2_rpc_secret"])
        self.assertTrue(resp2.json()["aria2_rpc_secret_set"])
        row = await database.fetch_one(
            "SELECT value FROM settings WHERE key = 'aria2_rpc_secret'"
        )
        self.assertEqual(row["value"], "super-secret-token")

    def test_download_dir_rejects_outside_sandbox(self):
        with self.assertRaises(ValueError):
            validate_download_dir("/etc")
        with self.assertRaises(ValueError):
            validate_download_dir("relative/path")
        self.assertEqual(
            validate_download_dir(str(self.movies)), str(self.movies.resolve())
        )
        resp = self.client.put("/api/settings", json={"download_dir": "/etc"})
        self.assertEqual(resp.status_code, 400)
        self.aria2.change_global_option.assert_not_awaited()

    async def test_sync_aria2_settings_respects_active_schedule(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_concurrent_downloads', '2')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_upload_speed', '1024')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_download_speed', '500000')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_limit', '100000')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('aria2_rpc_secret', 'tok')"
        )
        opts = await sync_aria2_settings(self.aria2)
        self.aria2.set_secret.assert_called_once_with("tok")
        self.assertEqual(
            opts,
            {"max-concurrent-downloads": "2", "max-overall-upload-limit": "1024"},
        )
        self.assertNotIn("max-overall-download-limit", opts)

    async def test_bandwidth_scheduler_updates_same_window_and_clears_to_base(self):
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_start', '00:00')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_end', '23:59')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('bw_day_limit', '100000')"
        )
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('max_download_speed', '500000')"
        )
        await self.bw_scheduler.apply_now()
        self.aria2.change_global_option.assert_awaited_with(
            {"max-overall-download-limit": "100000"}
        )

        # Updating limit inside the same window must apply immediately
        await database.execute_query(
            "UPDATE settings SET value = '250000' WHERE key = 'bw_day_limit'"
        )
        await self.bw_scheduler.apply_now()
        self.aria2.change_global_option.assert_awaited_with(
            {"max-overall-download-limit": "250000"}
        )

        # Clearing both schedule limits must restore max_download_speed
        await database.execute_query(
            "UPDATE settings SET value = '0' WHERE key = 'bw_day_limit'"
        )
        await self.bw_scheduler.apply_now()
        self.aria2.change_global_option.assert_awaited_with(
            {"max-overall-download-limit": "500000"}
        )

    async def test_put_settings_triggers_bandwidth_scheduler_immediately(self):
        self.aria2.change_global_option.reset_mock()
        resp = self.client.put(
            "/api/settings",
            json={
                "bw_day_start": "00:00",
                "bw_day_end": "23:59",
                "bw_day_limit": 12345,
                "bw_night_limit": 12345,
            },
        )
        self.assertEqual(resp.status_code, 200)
        self.aria2.change_global_option.assert_awaited_with(
            {"max-overall-download-limit": "12345"}
        )

    def test_file_service_supports_extra_dirs_and_blocks_escape(self):
        svc = FileService()
        # Create folder & file inside extra_dir via API
        resp = self.client.post(
            "/api/files/mkdir", json={"path": "SciFi", "root": str(self.movies)}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["root"], str(self.movies.resolve()))

        sample = self.primary / "clip.mkv"
        sample.write_bytes(b"hello")
        # Cross-root move from primary -> extra_dir/SciFi
        move_resp = self.client.post(
            "/api/files/move",
            json={
                "src": "clip.mkv",
                "src_root": str(self.primary),
                "dst": "SciFi",
                "dst_root": str(self.movies),
            },
        )
        self.assertEqual(move_resp.status_code, 200)
        self.assertTrue((self.movies / "SciFi" / "clip.mkv").is_file())
        self.assertFalse(sample.exists())

        # List, rename, delete inside extra_dir
        list_resp = self.client.get(
            "/api/files", params={"path": "SciFi", "root": str(self.movies)}
        )
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual([e["name"] for e in list_resp.json()], ["clip.mkv"])

        ren_resp = self.client.post(
            "/api/files/rename",
            json={
                "path": "SciFi/clip.mkv",
                "new_name": "movie.mkv",
                "root": str(self.movies),
            },
        )
        self.assertEqual(ren_resp.status_code, 200)
        self.assertTrue((self.movies / "SciFi" / "movie.mkv").is_file())

        del_resp = self.client.delete(
            "/api/files",
            params={"path": "SciFi/movie.mkv", "root": str(self.movies)},
        )
        self.assertEqual(del_resp.status_code, 200)

        # Reject unknown root, traversal, dot rename, root delete
        self.assertEqual(
            self.client.get("/api/files", params={"root": "/etc"}).status_code, 403
        )
        self.assertEqual(
            self.client.get(
                "/api/files", params={"path": "../downloads", "root": str(self.movies)}
            ).status_code,
            403,
        )
        with self.assertRaises(PermissionError):
            svc.rename("SciFi", "..", root=str(self.movies))
        with self.assertRaises(PermissionError):
            svc.delete("", root=str(self.movies))

    def test_system_service_reports_primary_and_extra_disks(self):
        missing = str(Path(self.tmp.name) / "missing")
        app_config.extra_dirs = [str(self.movies), missing]
        stats = SystemService().get_stats()
        paths = [d.path for d in stats.disks]
        self.assertEqual(paths, [str(self.primary.resolve()), str(self.movies.resolve())])

    async def test_detect_lan_subnet_uses_run_command_without_shell(self):
        mock_run = AsyncMock(
            side_effect=[
                CommandResult("default via 10.0.0.1 dev eth0 proto dhcp\n", "", 0),
                CommandResult("10.0.0.0/24 proto kernel scope link src 10.0.0.5\n", "", 0),
            ]
        )
        with patch("app.main.run_command", mock_run):
            cidr = await app_main._detect_lan_subnet("192.168.1.0/24")
        self.assertEqual(cidr, "10.0.0.0/24")
        self.assertEqual(mock_run.await_count, 2)

    def test_cors_disabled_by_default_and_wildcard_never_credentialed(self):
        app_config.cors_origins = []
        app_default = app_main.create_app()
        middleware_names = [m.cls.__name__ for m in app_default.user_middleware]
        self.assertNotIn("CORSMiddleware", middleware_names)

        app_config.cors_origins = ["*"]
        app_wild = app_main.create_app()
        cors_mw = [m for m in app_wild.user_middleware if m.cls.__name__ == "CORSMiddleware"]
        self.assertEqual(len(cors_mw), 1)
        self.assertFalse(cors_mw[0].kwargs["allow_credentials"])
