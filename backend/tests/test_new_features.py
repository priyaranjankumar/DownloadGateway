"""Tests for newly added security, automation, files, VPN, and download features."""

from __future__ import annotations

import base64
import io
import os
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import database
from app.config import settings as app_config
from app.dependencies import get_aria2_client, get_auth_service, get_current_user
from app.routers import (
    auth as auth_router,
    automation as automation_router,
    downloads as downloads_router,
    files as files_router,
    system as system_router,
    vpn as vpn_router,
    websocket as ws_router,
)
from app.services.auth import AuthService
from app.services.automation import (
    parse_feed_items,
    process_completed_download,
    prune_download_history,
    scan_watch_folder,
)
from app.services.files import FileService
from app.services.killswitch import KillSwitchService
from app.services.metrics_history import MetricsHistoryService
from app.services.rate_limit import SlidingWindowRateLimiter
from app.services.roots import check_disk_space
from app.services.wireguard_config import parse_profile
from app.utils.process import CommandResult


class NewFeaturesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.primary = Path(self.tmp.name) / "downloads"
        self.primary.mkdir()
        self._old_db = database._db_path
        self._old_dl = app_config.download_dir
        self._old_extra = list(app_config.extra_dirs)
        database._db_path = str(Path(self.tmp.name) / "gateway.db")
        app_config.download_dir = str(self.primary)
        app_config.extra_dirs = []
        self.addCleanup(self._restore)
        await database.init_db()

        auth_router.login_limiter.reset()
        auth_router.setup_limiter.reset()

        self.aria2 = AsyncMock()
        self.aria2.get_version = AsyncMock(return_value={"version": "1.37.0"})
        self.aria2.get_global_stat = AsyncMock(
            return_value={"download_speed": 1024, "upload_speed": 256, "num_active": 0, "num_waiting": 0}
        )
        self.aria2.tell_active = AsyncMock(return_value=[])
        self.aria2.tell_waiting = AsyncMock(return_value=[])
        self.aria2.tell_status = AsyncMock(
            return_value={"gid": "g1", "status": "active", "name": "test.iso", "is_torrent": False}
        )
        self.aria2.get_files = AsyncMock(return_value=[{"index": "1", "path": "/downloads/test.iso", "selected": "true"}])
        self.aria2.get_peers = AsyncMock(return_value=[])
        self.aria2.get_option = AsyncMock(return_value={"max-download-limit": "0"})
        self.aria2.change_option = AsyncMock(return_value="OK")
        self.aria2.add_uri = AsyncMock(return_value="gid-new")
        self.aria2.add_torrent = AsyncMock(return_value="gid-tor")

        self.auth_service = AuthService()
        self.metrics_history = MetricsHistoryService()

        self.app = FastAPI()
        self.app.state.aria2 = self.aria2
        self.app.state.metrics_history = self.metrics_history
        self.app.include_router(auth_router.router, prefix="/api")
        self.app.include_router(system_router.router, prefix="/api")
        self.app.include_router(files_router.router, prefix="/api")
        self.app.include_router(downloads_router.router, prefix="/api")
        self.app.include_router(automation_router.router, prefix="/api")
        self.app.include_router(vpn_router.router, prefix="/api")
        self.app.dependency_overrides[get_aria2_client] = lambda: self.aria2
        self.app.dependency_overrides[get_auth_service] = lambda: self.auth_service

        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def _restore(self):
        database._db_path = self._old_db
        app_config.download_dir = self._old_dl
        app_config.extra_dirs = self._old_extra

    async def _seed_user_and_token(self) -> tuple[str, str]:
        await self.auth_service.create_user("admin", "secret123")
        token = AuthService.create_token("admin")
        return "admin", token

    # -- Rate limiter & Login 429 -------------------------------------------
    def test_sliding_window_rate_limiter(self):
        limiter = SlidingWindowRateLimiter(max_attempts=2, window_seconds=60)
        self.assertTrue(limiter.check("ip1")[0])
        self.assertTrue(limiter.check("ip1")[0])
        allowed, retry_after = limiter.check("ip1")
        self.assertFalse(allowed)
        self.assertGreaterEqual(retry_after, 1)
        self.assertTrue(limiter.check("ip2")[0])
        limiter.reset("ip1")
        self.assertTrue(limiter.check("ip1")[0])

    async def test_login_rate_limiting(self):
        await self.auth_service.create_user("admin", "secret123")
        for _ in range(10):
            r = self.client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
            self.assertEqual(r.status_code, 401)
        r = self.client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
        self.assertEqual(r.status_code, 429)
        self.assertIn("Retry-After", r.headers)

    # -- Revocable API Tokens (HTTP & WS) -----------------------------------
    async def test_revocable_api_tokens(self):
        _, session_token = await self._seed_user_and_token()
        headers = {"Authorization": f"Bearer {session_token}"}

        create = self.client.post(
            "/api/auth/api-token",
            json={"label": "CI Bot", "expires_in_days": 7},
            headers=headers,
        )
        self.assertEqual(create.status_code, 200)
        data = create.json()
        api_tok = data["token"]
        tok_id = data["id"]

        # Token works for HTTP & WS
        me_ok = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {api_tok}"})
        self.assertEqual(me_ok.status_code, 200)
        self.assertEqual(await ws_router._authenticate_ws_token(api_tok), "admin")

        # Listed without secret hash
        listed = self.client.get("/api/auth/api-tokens", headers=headers)
        self.assertEqual(listed.status_code, 200)
        row = listed.json()[0]
        self.assertEqual(row["label"], "CI Bot")
        self.assertNotIn("token_hash", row)
        self.assertIsNotNone(row["last_used_at"])

        # Revoke deletes the row and rejects both HTTP and WS
        rev = self.client.delete(f"/api/auth/api-tokens/{tok_id}", headers=headers)
        self.assertEqual(rev.status_code, 200)
        self.assertEqual(self.client.get("/api/auth/api-tokens", headers=headers).json(), [])
        me_revoked = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {api_tok}"})
        self.assertEqual(me_revoked.status_code, 401)
        self.assertIsNone(await ws_router._authenticate_ws_token(api_tok))

    # -- Metrics history & Health readiness ---------------------------------
    async def test_metrics_history_and_readiness(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        for i in range(13):
            self.metrics_history.record_sample(i * 100, i * 10, cpu_percent=12.5, ram_percent=40.0)
        self.metrics_history.record_marker("vpn_switch", "sg-01")

        h5 = self.client.get("/api/system/history?range=5m").json()
        h1 = self.client.get("/api/system/history?range=1h").json()
        h24 = self.client.get("/api/system/history?range=24h").json()
        self.assertEqual(len(h5["samples"]), 13)
        self.assertEqual(len(h1["samples"]), 3)
        self.assertEqual(len(h24["samples"]), 2)
        self.assertEqual(len(h5["markers"]), 1)

        with patch.object(vpn_router.vpn_service, "get_status", new_callable=AsyncMock) as mock_vpn, \
             patch.object(vpn_router.killswitch_service, "is_enabled", new_callable=AsyncMock, return_value=True):
            mock_vpn.return_value = MagicMock(connected=True)
            ready = self.client.get("/api/health/ready")
            self.assertEqual(ready.status_code, 200)
            self.assertEqual(ready.json()["status"], "ready")

            self.aria2.get_version.side_effect = RuntimeError("down")
            degraded = self.client.get("/api/health/ready")
            self.assertEqual(degraded.status_code, 503)
            self.assertEqual(degraded.json()["checks"]["aria2"], "unreachable")

    # -- File download (Range), safe inline, sizes, extract & zip-slip ------
    def test_file_download_range_and_safe_inline(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        sample = self.primary / "hello.txt"
        sample.write_bytes(b"0123456789")
        html = self.primary / "xss.html"
        html.write_text("<script>alert(1)</script>")

        full = self.client.get("/api/files/download?path=hello.txt&inline=true")
        self.assertEqual(full.status_code, 200)
        self.assertEqual(full.content, b"0123456789")
        self.assertIn("inline", full.headers["content-disposition"])
        self.assertEqual(full.headers["x-content-type-options"], "nosniff")

        partial = self.client.get("/api/files/download?path=hello.txt", headers={"Range": "bytes=2-5"})
        self.assertEqual(partial.status_code, 206)
        self.assertEqual(partial.content, b"2345")
        self.assertEqual(partial.headers["content-range"], "bytes 2-5/10")

        unsat = self.client.get("/api/files/download?path=hello.txt", headers={"Range": "bytes=99-120"})
        self.assertEqual(unsat.status_code, 416)

        # HTML must never render inline
        html_resp = self.client.get("/api/files/download?path=xss.html&inline=true")
        self.assertEqual(html_resp.status_code, 200)
        self.assertIn("attachment", html_resp.headers["content-disposition"])

    def test_file_extract_safety_and_sizes(self):
        fs = FileService()
        good_zip = self.primary / "good.zip"
        with zipfile.ZipFile(good_zip, "w") as zf:
            zf.writestr("sub/file.txt", "ok")
        entry = fs.extract_archive("good.zip", delete_after=True)
        self.assertTrue(entry.is_dir)
        self.assertFalse(good_zip.exists())
        self.assertEqual((self.primary / "good" / "sub" / "file.txt").read_text(), "ok")

        # Zip-slip attempt must be rejected
        evil_zip = self.primary / "evil.zip"
        with zipfile.ZipFile(evil_zip, "w") as zf:
            zf.writestr("../escape.txt", "boom")
        with self.assertRaises(PermissionError):
            fs.extract_archive("evil.zip")

        # Tar symlink attempt must be rejected
        evil_tar = self.primary / "evil.tar"
        with tarfile.open(evil_tar, "w") as tf:
            info = tarfile.TarInfo("link")
            info.type = tarfile.SYMTYPE
            info.linkname = "/etc/passwd"
            tf.addfile(info)
        with self.assertRaises(PermissionError):
            fs.extract_archive("evil.tar")

        # Sizes returns largest entries (tar files are padded to 10 KiB blocks)
        (self.primary / "big.bin").write_bytes(b"x" * 20480)
        sizes = fs.get_sizes("", limit=5)
        self.assertEqual(sizes[0]["name"], "big.bin")
        self.assertEqual(sizes[0]["size"], 20480)

    # -- Disk guard ---------------------------------------------------------
    async def test_disk_guard_blocks_with_507(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        ok, _ = check_disk_space(str(self.primary), 0)
        self.assertTrue(ok)

        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('disk_guard_min_free_gb', '100')"
        )
        with patch("app.routers.downloads.check_disk_space", return_value=(False, 2.5)):
            resp = self.client.post("/api/downloads", json={"uris": ["https://example.com/a.iso"]})
            self.assertEqual(resp.status_code, 507)

    # -- RSS parser, routing, watch folder, pruning -------------------------
    async def test_rss_xxe_rejected_and_routing_and_watch_folder(self):
        rss_xml = b"""<?xml version="1.0"?>
        <rss version="2.0"><channel><item>
            <title>Ubuntu ISO</title>
            <guid>u1</guid>
            <enclosure url="https://example.com/ubuntu.iso" type="application/octet-stream"/>
        </item></channel></rss>"""
        items = parse_feed_items(rss_xml)
        self.assertEqual(items, [{"guid": "u1", "title": "Ubuntu ISO", "link": "https://example.com/ubuntu.iso"}])

        atom_xml = b"""<?xml version="1.0"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry><title>Debian</title><id>d1</id><link href="https://example.com/deb.iso"/></entry>
        </feed>"""
        self.assertEqual(parse_feed_items(atom_xml)[0]["link"], "https://example.com/deb.iso")

        with self.assertRaises(ValueError):
            parse_feed_items(b'<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss/>')

        # Routing rule moves completed file and extracts if flagged
        dest = self.primary / "isos"
        dest.mkdir()
        iso = self.primary / "linux.iso"
        iso.write_bytes(b"iso")
        await database.execute_query(
            "INSERT INTO routing_rules (name, pattern, match_type, destination, enabled, priority) "
            "VALUES ('ISOs', 'iso', 'extension', ?, 1, 10)",
            (str(dest),),
        )
        await process_completed_download({"name": "linux.iso", "dir": str(self.primary), "uri": ""})
        self.assertFalse(iso.exists())
        self.assertTrue((dest / "linux.iso").exists())

        # Watch folder queues .magnet and .torrent and moves them to .processed
        watch = self.primary / "watch"
        watch.mkdir()
        (watch / "a.magnet").write_text("magnet:?xt=urn:btih:1234\n")
        (watch / "b.torrent").write_bytes(b"d8:announcee")
        added = await scan_watch_folder(self.aria2, str(watch))
        self.assertEqual(added, 2)
        self.aria2.add_uri.assert_awaited()
        self.aria2.add_torrent.assert_awaited()
        self.assertTrue((watch / ".processed" / "a.magnet").exists())

        # History retention pruning
        await database.execute_query(
            "INSERT INTO settings (key, value) VALUES ('history_retention_days', '30')"
        )
        await database.execute_query(
            "INSERT INTO download_history (gid, name, status, completed_at) VALUES ('old', 'old.bin', 'complete', '2020-01-01T00:00:00+00:00')"
        )
        await database.execute_query(
            "INSERT INTO download_history (gid, name, status, completed_at) VALUES ('new', 'new.bin', 'complete', '2099-01-01T00:00:00+00:00')"
        )
        await prune_download_history()
        rows = await database.fetch_all("SELECT gid FROM download_history")
        self.assertEqual([r["gid"] for r in rows], ["new"])

    # -- Automation export/import blocks ALL secrets including wg_private_key
    async def test_automation_export_import_blocks_secrets(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        for k, v in (
            ("aria2_rpc_secret", "rpc-secret-val"),
            ("webhook_token", "wh-secret-val"),
            ("wg_private_key", "wg-priv-val"),
            ("accent_color", "emerald"),
        ):
            await database.execute_query(
                "INSERT INTO settings (key, value) VALUES (?, ?)", (k, v)
            )

        exp = self.client.get("/api/automation/settings-export")
        self.assertEqual(exp.status_code, 200)
        exported_settings = exp.json()["settings"]
        self.assertEqual(exported_settings["accent_color"], "emerald")
        for secret_key in ("aria2_rpc_secret", "webhook_token", "wg_private_key"):
            self.assertNotIn(secret_key, exported_settings)

        # Import must ignore blocked secret keys
        imp = self.client.post(
            "/api/automation/settings-import",
            json={
                "settings": {
                    "accent_color": "cyan",
                    "aria2_rpc_secret": "evil",
                    "webhook_token": "evil",
                    "wg_private_key": "evil",
                }
            },
        )
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(imp.json()["settings"], 1)
        row = await database.fetch_one("SELECT value FROM settings WHERE key = 'wg_private_key'")
        self.assertEqual(row["value"], "wg-priv-val")

        mock_streamer = MagicMock()
        mock_streamer.get_log_lines = AsyncMock(return_value=[])
        with patch.object(vpn_router.vpn_service, "get_status", new_callable=AsyncMock) as mock_vpn, \
             patch.object(vpn_router.killswitch_service, "is_enabled", new_callable=AsyncMock, return_value=False), \
             patch.object(automation_router, "LogStreamer", return_value=mock_streamer):
            mock_vpn.return_value = MagicMock(connected=False, server_id=None)
            diag = self.client.get("/api/automation/diagnostics")
        self.assertEqual(diag.status_code, 200)
        self.assertIn("system", diag.json())
        self.assertNotIn("wg-priv-val", diag.text)

    # -- WireGuard placeholder injection & error message --------------------
    def test_wireguard_placeholder_private_key(self):
        valid_key = base64.b64encode(os.urandom(32)).decode()
        peer_key = base64.b64encode(os.urandom(32)).decode()
        conf = (
            "[Interface]\n"
            "PrivateKey = <insert your private key>\n"
            "Address = 10.14.0.2/16\n"
            "[Peer]\n"
            f"PublicKey = {peer_key}\n"
            "Endpoint = 1.2.3.4:51820\n"
            "AllowedIPs = 0.0.0.0/0\n"
        ).encode()

        with self.assertRaises(ValueError) as ctx:
            parse_profile(conf)
        self.assertIn("placeholder", str(ctx.exception).lower())

        rendered = parse_profile(conf, fallback_private_key=valid_key).decode()
        self.assertIn(f"PrivateKey = {valid_key}", rendered)

    # -- Downloads analytics, duplicate check, retry, detail, options -------
    async def test_downloads_analytics_duplicate_retry_detail(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        await database.execute_query(
            "INSERT INTO download_history (gid, name, size, status, completed_at, uri) "
            "VALUES ('h1', 'file.bin', 5000, 'complete', '2026-12-20T10:00:00+00:00', 'https://example.com/file.bin')"
        )
        hid = (await database.fetch_one("SELECT id FROM download_history WHERE gid = 'h1'"))["id"]

        analytics = self.client.get("/api/downloads/analytics?days=14")
        self.assertEqual(analytics.status_code, 200)
        self.assertEqual(analytics.json()["total_bytes"], 5000)
        self.assertEqual(analytics.json()["completed_count"], 1)

        dup = self.client.get("/api/downloads/check-duplicate?uri=https://example.com/file.bin")
        self.assertTrue(dup.json()["duplicate"])
        self.assertEqual(dup.json()["source"], "history")

        retry = self.client.post(f"/api/downloads/history/{hid}/retry")
        self.assertEqual(retry.status_code, 201)
        self.aria2.add_uri.assert_awaited_with(["https://example.com/file.bin"])

        detail = self.client.get("/api/downloads/g1/detail")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.json()["files"][0]["index"], "1")

        opts = self.client.post("/api/downloads/g1/options", json={"options": {"max-download-limit": "1M", "evil": "1"}})
        self.assertEqual(opts.status_code, 200)
        self.aria2.change_option.assert_awaited_with("g1", {"max-download-limit": "1M"})

    # -- KillSwitch IPv6 chains & rollback without global flush -------------
    async def test_killswitch_ipv6_no_global_flush_and_rollback(self):
        ks = KillSwitchService()
        calls: list[tuple] = []

        async def fake_run(cmd, *args, **kwargs):
            calls.append((cmd, *args))
            # Fail midway on ip6tables -A to verify partial cleanup
            if cmd == "ip6tables" and "-A" in args:
                raise RuntimeError("ip6tables failed")
            return CommandResult(returncode=0, stdout="", stderr="")

        with patch("app.services.killswitch.run_command", side_effect=fake_run):
            await ks.enable(lan_subnet="192.168.1.0/24", wg_interface="wg0", wg_port=51821)

        # Ensure global flush (-F without chain name) was NEVER invoked
        for c in calls:
            if "-F" in c:
                self.assertEqual(len(c), 3)  # (cmd, "-F", chain)
                self.assertTrue(c[2].startswith("DG_KILLSWITCH_"))
        # Ensure dynamic WG port was passed
        self.assertIn(("iptables", "-A", "DG_KILLSWITCH_OUT", "-p", "udp", "--dport", "51821", "-j", "ACCEPT", "-m", "comment", "--comment", "DG_KILLSWITCH"), calls)
        # Ensure partial ip6tables chains were cleaned up after failure
        self.assertIn(("ip6tables", "-X", "DG_KILLSWITCH_OUT"), calls)

    # -- WebSocket live log tailing calls LogStreamer.tail_log --------------
    def test_ws_logs_uses_tail_log(self):
        import asyncio
        _, token = asyncio.run(self._seed_user_and_token())
        self.app.include_router(ws_router.router)

        async def fake_tail(source, callback):
            await callback(source, "hello log line")
            return asyncio.create_task(asyncio.sleep(10))

        mock_streamer = MagicMock()
        mock_streamer.tail_log = AsyncMock(side_effect=fake_tail)
        with patch.object(ws_router, "LogStreamer", return_value=mock_streamer):
            with self.client.websocket_connect(f"/ws/logs/backend?token={token}") as ws:
                msg = ws.receive_json()
                self.assertEqual(msg, {"source": "backend", "line": "hello log line"})
        mock_streamer.tail_log.assert_awaited_once()

    # -- Logging token redaction & polling filter ---------------------------
    def test_logging_redacts_tokens_and_filters_poll_noise(self):
        import logging
        from app.utils.logging import QuietPollingFilter, redact_query_tokens

        ev = redact_query_tokens(
            None,
            "info",
            {"event": '10.0.0.1:1234 - "WebSocket /ws?token=supersecret.jwt.here" [accepted]'},
        )
        self.assertNotIn("supersecret", ev["event"])
        self.assertIn("token=[REDACTED]", ev["event"])

        # Sensitive kwargs are masked recursively without crashing on non-strings or cycles
        nested_payload = {
            "password": "pw",
            "api_key": 12345,
            "url": "http://192.0.2.10:32400/refresh?X-Plex-Token=plextok",
            "safe": "ok",
            "empty_token": None,
        }
        cyclic: dict = {"webhook_token": "wh-tok"}
        cyclic["self"] = cyclic
        kw_ev = redact_query_tokens(
            None,
            "info",
            {
                "event": "auth_check",
                "token": "raw-jwt",
                "access_token": "acc-tok",
                "secret": "sec",
                "authorization": "Bearer abc",
                "rpc_secret": "rpc-sec",
                "media_server_token": "ms-tok",
                "private_key": "priv-key",
                "count": 7,
                "media_server_token_set": True,
                "nested": nested_payload,
                "items": [{"token": "item-tok"}, "https://example.com?access_token=qtok", 42],
                "pair": ({"secret": "tuple-sec"}, None),
                "cyclic": cyclic,
                "obj": object(),
            },
        )
        for key in (
            "token",
            "access_token",
            "secret",
            "authorization",
            "rpc_secret",
            "media_server_token",
            "private_key",
        ):
            self.assertEqual(kw_ev[key], "[REDACTED]")
        self.assertEqual(kw_ev["count"], 7)
        self.assertTrue(kw_ev["media_server_token_set"])
        self.assertEqual(kw_ev["nested"]["password"], "[REDACTED]")
        self.assertEqual(kw_ev["nested"]["api_key"], "[REDACTED]")
        self.assertEqual(kw_ev["nested"]["url"], "http://192.0.2.10:32400/refresh?X-Plex-Token=[REDACTED]")
        self.assertEqual(kw_ev["nested"]["safe"], "ok")
        self.assertEqual(kw_ev["items"][0]["token"], "[REDACTED]")
        self.assertEqual(kw_ev["items"][1], "https://example.com?access_token=[REDACTED]")
        self.assertEqual(kw_ev["items"][2], 42)
        self.assertEqual(kw_ev["pair"][0]["secret"], "[REDACTED]")
        self.assertEqual(kw_ev["cyclic"]["webhook_token"], "[REDACTED]")
        self.assertEqual(kw_ev["cyclic"]["self"], "[CIRCULAR]")
        # Original nested dict must not be mutated
        self.assertEqual(nested_payload["password"], "pw")

        filt = QuietPollingFilter()
        noisy = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '10.0.0.1 - "GET /api/vpn HTTP/1.1" 200', (), None)
        err = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '10.0.0.1 - "GET /api/vpn HTTP/1.1" 500', (), None)
        mut = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '10.0.0.1 - "POST /api/vpn/connect HTTP/1.1" 200', (), None)
        self.assertFalse(filt.filter(noisy))
        self.assertTrue(filt.filter(err))
        self.assertTrue(filt.filter(mut))

    # -- IPChecker forces IPv4 and warns on failure -------------------------
    async def test_ip_checker_uses_ipv4_and_warns_on_error(self):
        import socket
        from app.services.ip_checker import IPCheckerService

        checker = IPCheckerService()
        self.addCleanup(checker.close)
        session = await checker._get_session()
        self.assertEqual(session.connector._family, socket.AF_INET)

        with patch.object(session, "get", side_effect=RuntimeError("boom")), \
             patch("app.services.ip_checker.log.warning") as mock_warn:
            res = await checker._fetch_ip()
            self.assertIsNone(res)
            mock_warn.assert_called_once()

    # -- VPN ICMP ping latency probe ----------------------------------------
    async def test_vpn_latency_probe_uses_icmp_ping(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        wg_dir = Path(self.tmp.name) / "wg"
        wg_dir.mkdir()
        (wg_dir / "my-kul.conf").write_text("[Peer]\nEndpoint = my-kul.prod.surfshark.com:51820\n")
        (wg_dir / "sg-sng.conf").write_text("[Peer]\nEndpoint = sg-sng.prod.surfshark.com:51820\n")
        (wg_dir / "bad.conf").write_text("[Peer]\nEndpoint = -evilflag:51820\n")

        async def fake_run(cmd, *args, **kwargs):
            self.assertEqual(cmd, "ping")
            self.assertFalse(kwargs.get("sudo", False))
            host = args[-1]
            if host == "my-kul.prod.surfshark.com":
                return CommandResult(returncode=0, stdout="64 bytes: icmp_seq=1 ttl=53 time=164.3 ms\n", stderr="")
            return CommandResult(returncode=1, stdout="", stderr="")

        old_dir = app_config.wireguard_config_dir
        app_config.wireguard_config_dir = str(wg_dir)
        self.addCleanup(setattr, app_config, "wireguard_config_dir", old_dir)

        with patch("app.routers.vpn.run_command", side_effect=fake_run) as mock_run:
            resp = self.client.get("/api/vpn/servers/latency")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"bad": None, "my-kul": 164, "sg-sng": None})
        # Flag-like hostname must never be passed to ping
        self.assertEqual(mock_run.await_count, 2)

    # -- Downloads header list option (used by browser extension) -----------
    async def test_add_download_accepts_header_list_and_validates_dir_type(self):
        self.app.dependency_overrides[get_current_user] = lambda: "admin"
        ok = self.client.post(
            "/api/downloads",
            json={
                "uris": ["https://example.com/file.zip"],
                "options": {"header": ["Referer: https://example.com", "User-Agent: Test"]},
            },
        )
        self.assertEqual(ok.status_code, 201)
        self.aria2.add_uri.assert_awaited_with(
            ["https://example.com/file.zip"],
            {"header": ["Referer: https://example.com", "User-Agent: Test"]},
        )
        bad_dir = self.client.post(
            "/api/downloads",
            json={"uris": ["https://example.com/file.zip"], "options": {"dir": ["/downloads"]}},
        )
        self.assertEqual(bad_dir.status_code, 400)


