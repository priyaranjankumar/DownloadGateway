"""Tests for advanced add options, batch/bulk ops, stopped clear, schedules, badge, and security."""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import json
import logging
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import database
from app.config import settings as app_config
from app.dependencies import get_aria2_client, get_current_user
from app.routers import (
    auth as auth_router,
    downloads as downloads_router,
    schedules as schedules_router,
    system as system_router,
    vpn as vpn_router,
)
from app.schemas.vpn import IPInfo, VPNStatus
from app.services.auth import AuthService
from app.services.download_options import (
    CHECKSUM_LENGTHS,
    MAX_TORRENT_BYTES,
    merge_header_options,
    redact_download_options,
    validate_out_filename,
)
from app.services.scheduler import SchedulerService
from app.utils.logging import QuietPollingFilter, _SENSITIVE_KEYS


class AdvancedBulkExtensionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.primary = Path(self.tmp.name) / "downloads"
        self.extra = Path(self.tmp.name) / "media"
        self.outside = Path(self.tmp.name) / "outside"
        self.primary.mkdir()
        self.extra.mkdir()
        self.outside.mkdir()

        self._old_db = database._db_path
        self._old_dl = app_config.download_dir
        self._old_extra = list(app_config.extra_dirs)
        database._db_path = str(Path(self.tmp.name) / "gateway.db")
        app_config.download_dir = str(self.primary)
        app_config.extra_dirs = [str(self.extra)]
        self.addCleanup(self._restore)
        await database.init_db()

        downloads_router.batch_limiter.reset()

        self.aria2 = AsyncMock()
        self.aria2.add_uri = AsyncMock(return_value="gid-1")
        self.aria2.add_torrent = AsyncMock(return_value="gid-t1")
        self.aria2.tell_active = AsyncMock(return_value=[])
        self.aria2.tell_waiting = AsyncMock(return_value=[])
        self.aria2.tell_stopped = AsyncMock(return_value=[])
        self.aria2.tell_status = AsyncMock(
            return_value={"gid": "g1", "status": "complete", "name": "a.bin", "dir": str(self.primary), "is_torrent": False}
        )
        self.aria2.get_files = AsyncMock(return_value=[])
        self.aria2.get_peers = AsyncMock(return_value=[])
        self.aria2.get_option = AsyncMock(return_value={})
        self.aria2.change_option = AsyncMock(return_value="OK")
        self.aria2.pause = AsyncMock(return_value="g1")
        self.aria2.unpause = AsyncMock(return_value="g1")
        self.aria2.remove = AsyncMock(return_value="g1")
        self.aria2.force_remove = AsyncMock(return_value="g1")
        self.aria2.remove_download_result = AsyncMock(return_value="OK")
        self.aria2.purge_download_result = AsyncMock(return_value="OK")
        self.aria2.get_global_stat = AsyncMock(
            return_value={
                "download_speed": 2048,
                "upload_speed": 512,
                "num_active": 2,
                "num_waiting": 1,
                "num_stopped": 3,
            }
        )

        self.app = FastAPI()
        self.app.state.aria2 = self.aria2
        self.app.include_router(auth_router.router, prefix="/api")
        self.app.include_router(downloads_router.router, prefix="/api")
        self.app.include_router(schedules_router.router, prefix="/api")
        self.app.include_router(system_router.router, prefix="/api")
        self.app.include_router(vpn_router.router, prefix="/api")
        self.app.dependency_overrides[get_aria2_client] = lambda: self.aria2
        self.app.dependency_overrides[get_current_user] = lambda: "admin"

        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def _restore(self):
        database._db_path = self._old_db
        app_config.download_dir = self._old_dl
        app_config.extra_dirs = self._old_extra

    # -- Feature 1: advanced creation options & validators ------------------

    def test_add_download_valid_advanced_options_and_normalization(self):
        sha256 = "A" * 64
        resp = self.client.post(
            "/api/downloads",
            json={
                "uris": ["https://example.com/archive.tar.gz"],
                "options": {
                    "dir": str(self.primary),
                    "out": "custom-name.tar.gz",
                    "header": [
                        "Referer: https://example.com/page",
                        "Cookie: sid=abc123",
                        "User-Agent: DG/1.0",
                        "Authorization: Bearer tok",
                    ],
                    "checksum": f"SHA-256={sha256}",
                    "split": "16",
                    "max-connection-per-server": "8",
                    "max-download-limit": "2m",
                    "max-upload-limit": "512k",
                },
            },
        )
        self.assertEqual(resp.status_code, 201)
        self.aria2.add_uri.assert_awaited_once_with(
            ["https://example.com/archive.tar.gz"],
            {
                "dir": str(self.primary.resolve()),
                "out": "custom-name.tar.gz",
                "header": [
                    "Referer: https://example.com/page",
                    "Cookie: sid=abc123",
                    "User-Agent: DG/1.0",
                    "Authorization: Bearer tok",
                ],
                "checksum": f"sha-256={'a' * 64}",
                "split": "16",
                "max-connection-per-server": "8",
                "max-download-limit": "2M",
                "max-upload-limit": "512K",
            },
        )

    def test_out_filename_security_rules(self):
        self.assertEqual(validate_out_filename("ubuntu-24.04.iso"), "ubuntu-24.04.iso")
        bad_names = [
            "",
            ".",
            "..",
            ".hidden",
            "trailing.",
            " leading.bin",
            "trailing.bin ",
            "sub/file.bin",
            "sub\\file.bin",
            "bad\x00name.bin",
            "bad\nname.bin",
            "a" * 256,
            "é" * 128,  # 256 UTF-8 bytes
        ]
        for bad in bad_names:
            resp = self.client.post(
                "/api/downloads",
                json={"uris": ["https://example.com/f.bin"], "options": {"out": bad}},
            )
            self.assertEqual(resp.status_code, 400, f"Expected 400 for out={bad!r}")

    def test_header_injection_and_denylist_and_caps(self):
        bad_headers = [
            ["X-Test: ok\r\nEvil: injected"],
            ["X-Test: ok\nEvil: injected"],
            ["X-Test: ok\x00null"],
            ["NoColonHeader"],
            ["Bad Name: value"],
            *[
                [f"{h}: value"]
                for h in (
                    "Host",
                    "Content-Length",
                    "Transfer-Encoding",
                    "Connection",
                    "Keep-Alive",
                    "TE",
                    "Trailer",
                    "Upgrade",
                    "Expect",
                )
            ],
            [f"X-H-{i}: v" for i in range(21)],
            ["X-Big: " + ("x" * 4096)],
            [f"X-L-{i}: " + ("a" * 4000) for i in range(5)],
        ]
        for hdr in bad_headers:
            resp = self.client.post(
                "/api/downloads",
                json={"uris": ["https://example.com/f.bin"], "options": {"header": hdr}},
            )
            self.assertEqual(resp.status_code, 400, f"Expected 400 for header={hdr!r}")

    def test_checksum_all_7_algos_and_bounds(self):
        for algo, length in CHECKSUM_LENGTHS.items():
            ok = self.client.post(
                "/api/downloads",
                json={
                    "uris": ["https://example.com/f.bin"],
                    "options": {"checksum": f"{algo}={'f' * length}"},
                },
            )
            self.assertEqual(ok.status_code, 201, f"Failed for {algo}")
        for bad in ("sha-512=abcd", "md5=" + "z" * 32, "crc32=deadbeef", "md5=a=b", "noeq"):
            resp = self.client.post(
                "/api/downloads",
                json={"uris": ["https://example.com/f.bin"], "options": {"checksum": bad}},
            )
            self.assertEqual(resp.status_code, 400, f"Expected 400 for checksum={bad!r}")

        for opts in (
            {"split": "0"},
            {"split": "65"},
            {"split": "-1"},
            {"max-connection-per-server": "0"},
            {"max-connection-per-server": "17"},
            {"max-download-limit": "-1"},
            {"max-download-limit": "0K"},
            {"max-download-limit": "1G"},
            {"max-download-limit": "10KB"},
            {"max-upload-limit": "1.5M"},
            {"unknown-option": "1"},
        ):
            resp = self.client.post(
                "/api/downloads",
                json={"uris": ["https://example.com/f.bin"], "options": opts},
            )
            self.assertEqual(resp.status_code, 400, f"Expected 400 for options={opts!r}")

    def test_torrent_rejects_http_only_options_and_validates_b64_and_size(self):
        good_b64 = base64.b64encode(b"d8:announcee").decode("ascii")
        for opt_key, opt_val in (
            ("out", "x.bin"),
            ("checksum", f"md5={'a' * 32}"),
            ("header", ["Referer: https://example.com"]),
            ("split", "4"),
            ("max-connection-per-server", "4"),
        ):
            resp = self.client.post(
                "/api/downloads",
                json={"torrent": good_b64, "options": {opt_key: opt_val}},
            )
            self.assertEqual(resp.status_code, 400, f"Expected 400 for torrent {opt_key}")

        ok = self.client.post(
            "/api/downloads",
            json={"torrent": good_b64, "options": {"max-download-limit": "0", "max-upload-limit": "100K"}},
        )
        self.assertEqual(ok.status_code, 201)

        both = self.client.post(
            "/api/downloads",
            json={"uris": ["https://example.com/a"], "torrent": good_b64},
        )
        self.assertEqual(both.status_code, 400)

        bad_b64 = self.client.post("/api/downloads", json={"torrent": "!!!not-base64!!!"})
        self.assertEqual(bad_b64.status_code, 400)

        too_big = base64.b64encode(b"x" * (MAX_TORRENT_BYTES + 1)).decode("ascii")
        resp_big = self.client.post("/api/downloads", json={"torrent": too_big})
        self.assertEqual(resp_big.status_code, 413)

    def test_uri_schemes_and_update_options_and_redaction(self):
        for bad_uri in ("file:///etc/passwd", "javascript:alert(1)", "data:text/plain,hi", "https://example.com/a b"):
            resp = self.client.post("/api/downloads", json={"uris": [bad_uri]})
            self.assertEqual(resp.status_code, 400, f"Expected 400 for uri={bad_uri!r}")

        # out is removed from live update allowlist; evil is still silently dropped
        only_out = self.client.post("/api/downloads/g1/options", json={"options": {"out": "rename.bin"}})
        self.assertEqual(only_out.status_code, 400)
        bad_spd = self.client.post("/api/downloads/g1/options", json={"options": {"max-download-limit": "5GB"}})
        self.assertEqual(bad_spd.status_code, 400)
        mixed = self.client.post(
            "/api/downloads/g1/options",
            json={"options": {"max-upload-limit": "256k", "evil": "1", "out": "nope.bin"}},
        )
        self.assertEqual(mixed.status_code, 200)
        self.aria2.change_option.assert_awaited_with("g1", {"max-upload-limit": "256K"})

        # Redaction for list and newline-joined string forms
        redacted_str = redact_download_options(
            {
                "header": (
                    "Referer: https://example.com\n"
                    "Cookie: secret=1\n"
                    "Authorization: Bearer abc\n"
                    "Proxy-Authorization: Basic xyz\n"
                    "X-API-Key: key123"
                )
            }
        )
        self.assertEqual(
            redacted_str["header"],
            "Referer: https://example.com\n"
            "Cookie: [REDACTED]\n"
            "Authorization: [REDACTED]\n"
            "Proxy-Authorization: [REDACTED]\n"
            "X-API-Key: [REDACTED]",
        )
        self.aria2.get_option.return_value = {
            "header": ["Cookie: a=b", "X-Api-Key: k", "User-Agent: DG"]
        }
        detail = self.client.get("/api/downloads/g1/detail")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(
            detail.json()["options"]["header"],
            ["Cookie: [REDACTED]", "X-Api-Key: [REDACTED]", "User-Agent: DG"],
        )
        for key in ("cookie", "proxy-authorization", "x-api-key"):
            self.assertIn(key, _SENSITIVE_KEYS)

    # -- Feature 3: duplicate detection -------------------------------------

    async def test_check_duplicate_queue_first_and_reject_duplicates_409(self):
        self.aria2.tell_active.return_value = [
            {"gid": "q1", "status": "active", "name": "linux.iso", "uri": "https://example.com/linux.iso"}
        ]
        await database.execute_query(
            "INSERT INTO download_history (gid, name, status, completed_at, uri) "
            "VALUES ('h1', 'linux.iso', 'complete', '2026-01-01T00:00:00+00:00', 'https://example.com/linux.iso')"
        )
        dup = self.client.get("/api/downloads/check-duplicate?uri=https://example.com/linux.iso")
        self.assertEqual(dup.status_code, 200)
        self.assertEqual(dup.json()["source"], "queue")
        self.assertEqual(dup.json()["gid"], "q1")
        self.assertEqual(dup.json()["status"], "active")

        conflict = self.client.post(
            "/api/downloads?reject_duplicates=true",
            json={"uris": ["https://example.com/linux.iso"]},
        )
        self.assertEqual(conflict.status_code, 409)
        self.aria2.add_uri.assert_not_awaited()

        allowed = self.client.post(
            "/api/downloads",
            json={"uris": ["https://example.com/linux.iso"]},
        )
        self.assertEqual(allowed.status_code, 201)

    # -- Feature 4: batch endpoint ------------------------------------------

    async def test_batch_merge_headers_partial_failure_skip_dup_and_limits(self):
        # Shared out/checksum rejected with >1 item
        bad_shared = self.client.post(
            "/api/downloads/batch",
            json={
                "items": [{"uris": ["https://a.test/1"]}, {"uris": ["https://a.test/2"]}],
                "options": {"out": "same.bin"},
            },
        )
        self.assertEqual(bad_shared.status_code, 400)
        bad_cs = self.client.post(
            "/api/downloads/batch",
            json={
                "items": [{"uris": ["https://a.test/1"]}, {"uris": ["https://a.test/2"]}],
                "options": {"checksum": f"md5={'a' * 32}"},
            },
        )
        self.assertEqual(bad_cs.status_code, 400)

        # >100 items -> 422
        too_many = self.client.post(
            "/api/downloads/batch",
            json={"items": [{"uris": [f"https://a.test/{i}"]} for i in range(101)]},
        )
        self.assertEqual(too_many.status_code, 422)

        # Header merge preserves shared Cookie/Referer and overrides matching header
        merged = merge_header_options(
            ["Referer: https://site.test", "Cookie: a=1"],
            ["referer: https://override.test", "User-Agent: Custom"],
        )
        self.assertEqual(
            merged,
            ["referer: https://override.test", "Cookie: a=1", "User-Agent: Custom"],
        )
        with self.assertRaises(ValueError):
            merge_header_options(
                [f"X-A-{i}: 1" for i in range(15)],
                [f"X-B-{i}: 1" for i in range(6)],
            )

        self.aria2.tell_waiting.return_value = [
            {"gid": "w1", "status": "waiting", "name": "dup", "uri": "https://a.test/dup.zip"}
        ]
        self.aria2.add_uri.side_effect = ["g-ok", RuntimeError("aria2 boom")]
        resp = self.client.post(
            "/api/downloads/batch",
            json={
                "skip_duplicates": True,
                "options": {
                    "dir": str(self.primary),
                    "header": ["Referer: https://site.test", "Cookie: s=1"],
                },
                "items": [
                    {"uris": ["https://a.test/ok.zip"], "options": {"out": "ok.zip", "header": ["User-Agent: UA"]}},
                    {"uris": ["https://a.test/dup.zip"]},
                    {"uris": ["file:///etc/passwd"]},
                    {"uris": ["https://a.test/fail.zip"]},
                ],
            },
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual((body["total"], body["succeeded"], body["skipped"], body["failed"]), (4, 1, 1, 2))
        self.assertEqual(body["results"][0]["gid"], "g-ok")
        self.assertTrue(body["results"][1]["skipped"])
        self.assertFalse(body["results"][2]["ok"])
        self.assertFalse(body["results"][3]["ok"])
        # Verify merged headers reached add_uri
        sent_opts = self.aria2.add_uri.await_args_list[0].args[1]
        self.assertEqual(sent_opts["out"], "ok.zip")
        self.assertEqual(
            sent_opts["header"],
            ["Referer: https://site.test", "Cookie: s=1", "User-Agent: UA"],
        )

        # Disk guard blocks whole batch with 507
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('disk_guard_min_free_gb', '100')"
        )
        with patch("app.routers.downloads.check_disk_space", return_value=(False, 1.0)):
            r507 = self.client.post(
                "/api/downloads/batch",
                json={"items": [{"uris": ["https://a.test/x"]}]},
            )
        self.assertEqual(r507.status_code, 507)
        await database.execute_query("DELETE FROM settings WHERE key = 'disk_guard_min_free_gb'")

        # Rate limit returns 429 + Retry-After
        downloads_router.batch_limiter.reset()
        for _ in range(15):
            r = self.client.post(
                "/api/downloads/batch",
                json={"items": [{"uris": ["https://a.test/r"]}]},
            )
            self.assertEqual(r.status_code, 200)
        r429 = self.client.post(
            "/api/downloads/batch",
            json={"items": [{"uris": ["https://a.test/r"]}]},
        )
        self.assertEqual(r429.status_code, 429)
        self.assertIn("Retry-After", r429.headers)

    # -- Feature 2: bulk ops & stopped/clear --------------------------------

    async def test_bulk_pause_resume_remove_symlink_safe_and_history_preserved(self):
        # Pause & resume (dedupes GIDs)
        pr = self.client.post("/api/downloads/bulk", json={"action": "pause", "gids": ["g1", "g1", "g2"]})
        self.assertEqual(pr.status_code, 200)
        self.assertEqual(pr.json()["total"], 2)
        self.assertEqual(pr.json()["succeeded"], 2)

        rr = self.client.post("/api/downloads/bulk", json={"action": "resume", "gids": ["g1"]})
        self.assertEqual(rr.status_code, 200)
        self.assertEqual(rr.json()["succeeded"], 1)

        # Remove with delete_files=True deletes file + .aria2, unlinks symlink WITHOUT deleting outside target,
        # and leaves download_history untouched.
        target_file = self.primary / "movie.mkv"
        target_file.write_bytes(b"video")
        sidecar = self.primary / "movie.mkv.aria2"
        sidecar.write_bytes(b"ctrl")
        outside_secret = self.outside / "keep.txt"
        outside_secret.write_text("do-not-delete")
        evil_link = self.primary / "evil_link"
        evil_link.symlink_to(outside_secret)
        await database.execute_query(
            "INSERT INTO download_history (gid, name, status, completed_at) "
            "VALUES ('g-del', 'movie.mkv', 'complete', '2026-01-01T00:00:00+00:00')"
        )
        self.aria2.tell_status.return_value = {
            "gid": "g-del", "status": "complete", "dir": str(self.primary), "is_torrent": False
        }
        self.aria2.get_files.return_value = [{"path": str(target_file)}, {"path": str(evil_link)}]

        rem = self.client.post(
            "/api/downloads/bulk",
            json={"action": "remove", "gids": ["g-del"], "delete_files": True},
        )
        self.assertEqual(rem.status_code, 200)
        self.assertEqual(rem.json()["succeeded"], 1)
        self.assertFalse(target_file.exists())
        self.assertFalse(sidecar.exists())
        self.assertFalse(evil_link.exists() or evil_link.is_symlink())
        self.assertTrue(outside_secret.exists())
        hist = await database.fetch_one("SELECT gid FROM download_history WHERE gid = 'g-del'")
        self.assertIsNotNone(hist)

    def test_bulk_remove_multifile_torrent_sidecar_cleanup_and_safety(self):
        # 1. Regular multi-file torrent removes files, prunes subdirs, and deletes <top_folder>.aria2
        tor_dir = self.primary / "MyTor"
        sub_dir = tor_dir / "sub"
        sub_dir.mkdir(parents=True)
        f1 = tor_dir / "a.bin"
        f2 = sub_dir / "b.bin"
        f1.write_bytes(b"a")
        f2.write_bytes(b"b")
        top_sidecar = self.primary / "MyTor.aria2"
        top_sidecar.write_bytes(b"ctrl")
        per_file_sidecar = self.primary / "MyTor" / "a.bin.aria2"
        per_file_sidecar.write_bytes(b"file-ctrl")

        self.aria2.tell_status.return_value = {
            "gid": "g-tor-del", "status": "complete", "dir": str(self.primary), "is_torrent": True
        }
        self.aria2.get_files.return_value = [{"path": str(f1)}, {"path": str(f2)}]
        r1 = self.client.post(
            "/api/downloads/bulk",
            json={"action": "remove", "gids": ["g-tor-del"], "delete_files": True},
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json()["succeeded"], 1)
        self.assertFalse(f1.exists())
        self.assertFalse(f2.exists())
        self.assertFalse(sub_dir.exists())
        self.assertFalse(tor_dir.exists())
        self.assertFalse(top_sidecar.exists())
        self.assertFalse(per_file_sidecar.exists())

        # 2. Symlinked <top_folder>.aria2 unlinks only the symlink, preserving outside target
        sym_tor = self.primary / "SymTor"
        sym_tor.mkdir()
        sf1 = sym_tor / "one.bin"
        sf1.write_bytes(b"1")
        outside_ctrl = self.outside / "keep.aria2"
        outside_ctrl.write_bytes(b"keep")
        sym_sidecar = self.primary / "SymTor.aria2"
        sym_sidecar.symlink_to(outside_ctrl)
        self.aria2.get_files.return_value = [{"path": str(sf1)}]
        r2 = self.client.post(
            "/api/downloads/bulk",
            json={"action": "remove", "gids": ["g-tor-del"], "delete_files": True},
        )
        self.assertEqual(r2.json()["succeeded"], 1)
        self.assertFalse(sym_sidecar.exists() or sym_sidecar.is_symlink())
        self.assertTrue(outside_ctrl.exists())

        # 3. Directory named <top_folder>.aria2 is never recursively deleted (file_only=True)
        dir_tor = self.primary / "DirTor"
        dir_tor.mkdir()
        df1 = dir_tor / "one.bin"
        df1.write_bytes(b"1")
        dir_sidecar = self.primary / "DirTor.aria2"
        dir_sidecar.mkdir()
        dir_keep = dir_sidecar / "keep.txt"
        dir_keep.write_text("do-not-delete")
        self.aria2.get_files.return_value = [{"path": str(df1)}]
        r3 = self.client.post(
            "/api/downloads/bulk",
            json={"action": "remove", "gids": ["g-tor-del"], "delete_files": True},
        )
        self.assertEqual(r3.json()["succeeded"], 1)
        self.assertTrue(dir_keep.exists())

        # 4. Multiple unrelated top-level dirs do not delete arbitrary <dir>.aria2 sidecars
        tor_a = self.primary / "TorA"
        tor_b = self.primary / "TorB"
        tor_a.mkdir()
        tor_b.mkdir()
        fa = tor_a / "a.bin"
        fb = tor_b / "b.bin"
        fa.write_bytes(b"a")
        fb.write_bytes(b"b")
        side_a = self.primary / "TorA.aria2"
        side_b = self.primary / "TorB.aria2"
        side_a.write_bytes(b"a")
        side_b.write_bytes(b"b")
        self.aria2.get_files.return_value = [{"path": str(fa)}, {"path": str(fb)}]
        r4 = self.client.post(
            "/api/downloads/bulk",
            json={"action": "remove", "gids": ["g-tor-del"], "delete_files": True},
        )
        self.assertEqual(r4.json()["succeeded"], 1)
        self.assertTrue(side_a.exists())
        self.assertTrue(side_b.exists())

    def test_single_delete_options_incomplete_aria2_and_strict_file_only_safety(self):
        # 1. Default delete (delete_files=false) preserves file and .aria2 control file
        keep_file = self.primary / "keep-me.iso"
        keep_file.write_bytes(b"iso")
        keep_sidecar = self.primary / "keep-me.iso.aria2"
        keep_sidecar.write_bytes(b"ctrl")
        self.aria2.tell_status.return_value = {
            "gid": "g-keep", "status": "complete", "dir": str(self.primary), "is_torrent": False
        }
        self.aria2.get_files.return_value = [{"path": str(keep_file)}]
        r_soft = self.client.delete("/api/downloads/g-keep")
        self.assertEqual(r_soft.status_code, 200)
        self.assertEqual(r_soft.json()["deleted_files"], 0)
        self.assertTrue(keep_file.exists())
        self.assertTrue(keep_sidecar.exists())

        # 2. Active/incomplete download with delete_files=true stops first, waits until stopped,
        #    deletes exact file + .aria2, clears stopped result, and leaves sibling file/folder intact.
        shared_dir = self.primary / "shared"
        shared_dir.mkdir()
        part_file = shared_dir / "ubuntu.iso"
        part_file.write_bytes(b"partial")
        part_sidecar = shared_dir / "ubuntu.iso.aria2"
        part_sidecar.write_bytes(b"ctrl")
        sibling = shared_dir / "other-file.txt"
        sibling.write_text("leave-me-alone")

        self.aria2.tell_status.side_effect = [
            {"gid": "g-act", "status": "active", "dir": str(self.primary), "is_torrent": False},
            {"gid": "g-act", "status": "active", "dir": str(self.primary), "is_torrent": False},
            {"gid": "g-act", "status": "removed", "dir": str(self.primary), "is_torrent": False},
        ]
        self.aria2.get_files.return_value = [{"path": str(part_file), "selected": "true", "completedLength": "7"}]
        self.aria2.remove_download_result.reset_mock()

        r_act = self.client.delete("/api/downloads/g-act?delete_files=true")
        self.assertEqual(r_act.status_code, 200)
        self.assertEqual(r_act.json()["deleted_files"], 2)
        self.assertFalse(part_file.exists())
        self.assertFalse(part_sidecar.exists())
        self.assertTrue(sibling.exists())
        self.assertTrue(shared_dir.is_dir())
        self.aria2.remove.assert_awaited_with("g-act")
        self.aria2.remove_download_result.assert_awaited_with("g-act")

        # 3. Directory path in get_files is never recursively deleted (file_only=True)
        self.aria2.tell_status.side_effect = None
        dir_target = self.primary / "whole-folder"
        dir_target.mkdir()
        nested = dir_target / "precious.bin"
        nested.write_bytes(b"keep")
        self.aria2.tell_status.return_value = {
            "gid": "g-dir", "status": "complete", "dir": str(self.primary), "is_torrent": False
        }
        self.aria2.get_files.return_value = [{"path": str(dir_target)}]
        r_dir = self.client.delete("/api/downloads/g-dir?delete_files=true")
        self.assertEqual(r_dir.status_code, 200)
        self.assertEqual(r_dir.json()["deleted_files"], 0)
        self.assertTrue(nested.exists())

        # 4. Multi-file torrent skips deselected 0-byte file and keeps non-empty parent folder
        tor_dir = self.primary / "PartialTor"
        tor_dir.mkdir()
        wanted = tor_dir / "wanted.mkv"
        wanted.write_bytes(b"video")
        skipped = tor_dir / "existing-unselected.txt"
        skipped.write_text("preexisting")
        tor_sidecar = self.primary / "PartialTor.aria2"
        tor_sidecar.write_bytes(b"ctrl")
        self.aria2.tell_status.return_value = {
            "gid": "g-ptor", "status": "paused", "dir": str(self.primary), "is_torrent": True
        }
        self.aria2.get_files.return_value = [
            {"path": str(wanted), "selected": "true", "completedLength": "5"},
            {"path": str(skipped), "selected": "false", "completedLength": "0"},
        ]
        r_ptor = self.client.delete("/api/downloads/g-ptor?delete_files=true")
        self.assertEqual(r_ptor.status_code, 200)
        self.assertEqual(r_ptor.json()["deleted_files"], 2)
        self.assertFalse(wanted.exists())
        self.assertFalse(tor_sidecar.exists())
        self.assertTrue(skipped.exists())
        self.assertTrue(tor_dir.is_dir())

    def test_bulk_move_rules_deferred_mkdir_and_escaping_symlink(self):
        # Active/waiting/paused/error/seeding rejected AND dest_dir is NOT created!
        deferred_dest = self.extra / "never_created"
        self.aria2.tell_status.return_value = {
            "gid": "g-act", "status": "active", "dir": str(self.primary), "is_torrent": True
        }
        r_active = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-act"], "dir": str(deferred_dest)},
        )
        self.assertEqual(r_active.status_code, 200)
        self.assertEqual(r_active.json()["failed"], 1)
        self.assertFalse(deferred_dest.exists())

        # Cross-root move of completed single file creates dest_dir on success
        single = self.primary / "file.iso"
        single.write_bytes(b"iso")
        dest_ok = self.extra / "isos"
        self.aria2.tell_status.return_value = {
            "gid": "g-iso", "status": "complete", "dir": str(self.primary), "is_torrent": False
        }
        self.aria2.get_files.return_value = [{"path": str(single)}]
        r_move = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-iso"], "dir": str(dest_ok)},
        )
        self.assertEqual(r_move.status_code, 200)
        self.assertEqual(r_move.json()["succeeded"], 1)
        self.assertTrue((dest_ok / "file.iso").is_file())
        self.assertEqual(r_move.json()["results"][0]["moved_to"], str((dest_ok / "file.iso").resolve()))

        # Collision rejected
        dup_src = self.primary / "file.iso"
        dup_src.write_bytes(b"iso2")
        r_col = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-iso"], "dir": str(dest_ok)},
        )
        self.assertEqual(r_col.json()["failed"], 1)
        self.assertIn("exists", r_col.json()["results"][0]["error"].lower())

        # Multi-file torrent common subdir move
        tor_dir = self.primary / "MyTorrent"
        tor_dir.mkdir()
        (tor_dir / "a.bin").write_bytes(b"a")
        (tor_dir / "b.bin").write_bytes(b"b")
        self.aria2.tell_status.return_value = {
            "gid": "g-tor", "status": "complete", "dir": str(self.primary), "is_torrent": True
        }
        self.aria2.get_files.return_value = [
            {"path": str(tor_dir / "a.bin")},
            {"path": str(tor_dir / "b.bin")},
        ]
        # Self/descendant target rejected
        r_self = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-tor"], "dir": str(tor_dir / "sub")},
        )
        self.assertEqual(r_self.json()["failed"], 1)
        self.assertFalse((tor_dir / "sub").exists())

        r_tor = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-tor"], "dir": str(self.extra)},
        )
        self.assertEqual(r_tor.json()["succeeded"], 1)
        self.assertTrue((self.extra / "MyTorrent" / "a.bin").is_file())
        self.assertFalse(tor_dir.exists())

        # Escaping symlink inside multi-file torrent rejected
        evil_tor = self.primary / "EvilTor"
        evil_tor.mkdir()
        (evil_tor / "ok.bin").write_bytes(b"ok")
        (evil_tor / "escape").symlink_to(self.outside)
        self.aria2.get_files.return_value = [
            {"path": str(evil_tor / "ok.bin")},
            {"path": str(evil_tor / "sub.bin")},
        ]
        (evil_tor / "sub.bin").write_bytes(b"sub")
        r_sym = self.client.post(
            "/api/downloads/bulk",
            json={"action": "move", "gids": ["g-tor"], "dir": str(self.extra)},
        )
        self.assertEqual(r_sym.json()["failed"], 1)
        self.assertIn("symlink", r_sym.json()["results"][0]["error"].lower())

        # Missing dir returns 400
        self.assertEqual(
            self.client.post("/api/downloads/bulk", json={"action": "move", "gids": ["g1"]}).status_code,
            400,
        )

    def test_stopped_clear_purge_selective_over_1000_and_empty_list(self):
        # Empty list must NOT purge
        empty = self.client.post("/api/downloads/stopped/clear", json={"statuses": []})
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json(), {"cleared": 0, "failed": 0, "mode": "selective"})
        self.aria2.purge_download_result.assert_not_awaited()

        # Default None -> purge
        purge = self.client.post("/api/downloads/stopped/clear", json={})
        self.assertEqual(purge.status_code, 200)
        self.assertEqual(purge.json(), {"cleared": 3, "failed": 0, "mode": "purge"})
        self.aria2.purge_download_result.assert_awaited_once()

        # Selective >1000 pagination without index-shift bug
        page1 = [{"gid": f"c{i}", "status": "complete"} for i in range(1000)]
        page2 = [{"gid": f"e{i}", "status": "error"} for i in range(50)] + [
            {"gid": f"r{i}", "status": "removed"} for i in range(150)
        ]
        self.aria2.get_global_stat.return_value = {"num_stopped": 1200}
        self.aria2.tell_stopped.side_effect = [page1, page2]
        sel = self.client.post("/api/downloads/stopped/clear", json={"statuses": ["error"]})
        self.assertEqual(sel.status_code, 200)
        self.assertEqual(sel.json(), {"cleared": 50, "failed": 0, "mode": "selective"})
        self.assertEqual(self.aria2.remove_download_result.await_count, 50)
        self.assertEqual(
            [c.args[0] for c in self.aria2.tell_stopped.await_args_list],
            [0, 1000],
        )

    # -- Feature 5: schedules & live badge & auth throttle ------------------

    async def test_schedules_headers_utc_normalization_and_legacy_dispatch(self):
        # Reject naive timestamp
        naive = self.client.post(
            "/api/schedules",
            json={"uris": ["https://example.com/a"], "schedule_at": "2099-01-01T00:00:00"},
        )
        self.assertEqual(naive.status_code, 422)

        # Accept header list and normalize +05:30 to fixed-width UTC
        created = self.client.post(
            "/api/schedules",
            json={
                "uris": ["https://example.com/a.zip"],
                "options": {"header": ["Referer: https://example.com", "Cookie: a=1"], "split": "8"},
                "schedule_at": "2099-01-01T05:30:00+05:30",
            },
        )
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.json()["schedule_at"], "2099-01-01T00:00:00.000000+00:00")
        self.assertEqual(json.loads(created.json()["options"])["split"], "8")

        # Seed legacy Z, non-microsecond +00:00, future, and corrupt rows
        await database.execute_query(
            "INSERT INTO scheduled_downloads (uris, options, schedule_at, status) VALUES (?, ?, ?, 'pending')",
            (json.dumps(["https://example.com/z.bin"]), "{}", "2020-01-01T00:00:00Z"),
        )
        await database.execute_query(
            "INSERT INTO scheduled_downloads (uris, options, schedule_at, status) VALUES (?, ?, ?, 'pending')",
            (json.dumps(["https://example.com/p.bin"]), "{}", "2020-01-01T00:00:00+00:00"),
        )
        await database.execute_query(
            "INSERT INTO scheduled_downloads (uris, options, schedule_at, status) VALUES (?, ?, ?, 'pending')",
            (json.dumps(["https://example.com/bad.bin"]), "{}", "not-a-timestamp"),
        )
        svc = SchedulerService(self.aria2)
        await svc._process_due()
        rows = await database.fetch_all("SELECT uris, status, error_message FROM scheduled_downloads ORDER BY id ASC")
        by_uri = {json.loads(r["uris"])[0]: r for r in rows}
        self.assertEqual(by_uri["https://example.com/a.zip"]["status"], "pending")
        self.assertEqual(by_uri["https://example.com/z.bin"]["status"], "dispatched")
        self.assertEqual(by_uri["https://example.com/p.bin"]["status"], "dispatched")
        self.assertEqual(by_uri["https://example.com/bad.bin"]["status"], "failed")

        # Dispatch-time disk guard marks row failed
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('disk_guard_min_free_gb', '100')"
        )
        await database.execute_query(
            "INSERT INTO scheduled_downloads (uris, options, schedule_at, status) VALUES (?, ?, ?, 'pending')",
            (json.dumps(["https://example.com/disk.bin"]), "{}", "2020-01-01T00:00:00Z"),
        )
        with patch("app.services.scheduler.check_disk_space", return_value=(False, 0.5)):
            await svc._process_due()
        disk_row = await database.fetch_one(
            "SELECT status, error_message FROM scheduled_downloads WHERE uris LIKE '%disk.bin%'"
        )
        self.assertEqual(disk_row["status"], "failed")
        self.assertIn("disk space", disk_row["error_message"].lower())

    async def test_badge_endpoint_country_cache_degradation_and_filter(self):
        # Auth required when override removed
        self.app.dependency_overrides.pop(get_current_user, None)
        unauth = self.client.get("/api/system/badge")
        self.assertEqual(unauth.status_code, 401)
        self.app.dependency_overrides[get_current_user] = lambda: "admin"

        mock_checker = MagicMock()
        mock_checker.get_current_ip.return_value = IPInfo(ip="1.2.3.4", country="United States")
        self.app.state.ip_checker = mock_checker

        with patch.object(vpn_router.vpn_service, "get_status", new_callable=AsyncMock) as mock_vpn, \
             patch.object(vpn_router.killswitch_service, "is_enabled", new_callable=AsyncMock, return_value=True) as mock_ks:
            mock_vpn.return_value = VPNStatus(connected=True, country="us")
            r1 = self.client.get("/api/system/badge")
            self.assertEqual(r1.status_code, 200)
            b1 = r1.json()
            self.assertTrue(b1["aria2_ok"])
            self.assertEqual(b1["num_active"], 2)
            self.assertTrue(b1["vpn_connected"])
            self.assertEqual(b1["vpn_country"], "US")
            self.assertIsNone(b1["killswitch_enabled"])
            mock_ks.assert_not_awaited()
            mock_vpn.assert_awaited_once()

            # Cached within 5s
            r2 = self.client.get("/api/system/badge")
            self.assertEqual(r2.status_code, 200)
            mock_vpn.assert_awaited_once()

            # include_vpn=false skips vpn; include_killswitch=true probes ks
            r3 = self.client.get("/api/system/badge?include_vpn=false&include_killswitch=true")
            self.assertEqual(r3.status_code, 200)
            self.assertIsNone(r3.json()["vpn_connected"])
            self.assertTrue(r3.json()["killswitch_enabled"])

            # Non-2-letter country returns None + aria2 failure degrades gracefully
            delattr(self.app.state, "_badge_vpn_cache")
            mock_vpn.return_value = VPNStatus(connected=True, country="United States")
            self.aria2.get_global_stat.side_effect = RuntimeError("aria2 down")
            r4 = self.client.get("/api/system/badge")
            self.assertEqual(r4.status_code, 200)
            self.assertFalse(r4.json()["aria2_ok"])
            self.assertIsNone(r4.json()["num_active"])
            self.assertTrue(r4.json()["vpn_connected"])
            self.assertIsNone(r4.json()["vpn_country"])

        filt = QuietPollingFilter()
        noisy = logging.LogRecord(
            "uvicorn.access", logging.INFO, "", 0,
            '10.0.0.1 - "GET /api/system/badge?include_vpn=true HTTP/1.1" 200', (), None,
        )
        self.assertFalse(filt.filter(noisy))

    async def test_api_token_last_used_at_throttled(self):
        self.app.dependency_overrides.pop(get_current_user, None)
        session_tok = AuthService.create_token("admin")
        created = self.client.post(
            "/api/auth/api-token",
            json={"label": "Badge"},
            headers={"Authorization": f"Bearer {session_tok}"},
        )
        self.assertEqual(created.status_code, 200)
        api_tok = created.json()["token"]
        tok_id = created.json()["id"]

        # First call sets last_used_at
        self.assertEqual(
            self.client.get("/api/system/badge?include_vpn=false", headers={"Authorization": f"Bearer {api_tok}"}).status_code,
            200,
        )
        row1 = await database.fetch_one("SELECT last_used_at FROM api_tokens WHERE id = ?", (tok_id,))
        self.assertIsNotNone(row1["last_used_at"])

        # Second call immediately should NOT rewrite last_used_at
        self.assertEqual(
            self.client.get("/api/system/badge?include_vpn=false", headers={"Authorization": f"Bearer {api_tok}"}).status_code,
            200,
        )
        row2 = await database.fetch_one("SELECT last_used_at FROM api_tokens WHERE id = ?", (tok_id,))
        self.assertEqual(row1["last_used_at"], row2["last_used_at"])

        # Backdate >60s -> next call updates last_used_at
        old_ts = (datetime.now(timezone.utc) - timedelta(seconds=120)).isoformat()
        await database.execute_query("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", (old_ts, tok_id))
        self.assertEqual(
            self.client.get("/api/system/badge?include_vpn=false", headers={"Authorization": f"Bearer {api_tok}"}).status_code,
            200,
        )
        row3 = await database.fetch_one("SELECT last_used_at FROM api_tokens WHERE id = ?", (tok_id,))
        self.assertNotEqual(row3["last_used_at"], old_ts)
