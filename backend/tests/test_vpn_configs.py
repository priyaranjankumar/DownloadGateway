"""Run from backend with python -m unittest discover -s tests (requires httpx)."""

import base64
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.dependencies import get_current_user
from app.routers import vpn
from app.services.vpn import VPNService
from app.services.wireguard_config import MAX_CONFIG_SIZE, parse_profile
from app.utils.process import CommandResult
from fastapi import FastAPI
from fastapi.testclient import TestClient

PROFILE = f"""[Interface]
PrivateKey = {base64.b64encode(b"a" * 32).decode()}
Address = 10.14.0.2/16, fd00::2/128
DNS = 192.0.2.1, 192.0.2.2

[Peer]
PublicKey = {base64.b64encode(b"b" * 32).decode()}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = example.test:51820
PersistentKeepalive = 25
""".encode()


class ConfigTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.service = VPNService()
        self.service._config_dir = tmp.name
        self.service._interface = "wg0"
        self.service._interface_path = self.root / "wg0.conf"
        service = patch.object(vpn, "vpn_service", self.service)
        service.start()
        self.addCleanup(service.stop)
        self.wg = AsyncMock(return_value=CommandResult("", "", 0))
        command = patch("app.services.vpn.run_command", self.wg)
        command.start()
        self.addCleanup(command.stop)
        self.app = FastAPI()
        self.app.include_router(vpn.router)
        self.app.dependency_overrides[get_current_user] = lambda: "test"
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def upload(self, *files):
        return self.client.post(
            "/vpn/configs/upload", files=[("files", f) for f in files]
        )

    def test_authentication_required(self):
        self.app.dependency_overrides.clear()
        self.assertEqual(self.upload(("test.conf", PROFILE)).status_code, 401)
        self.assertEqual(self.client.delete("/vpn/configs/test").status_code, 401)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_batch_list_delete(self):
        result = self.upload(
            ("surfshark-us-nyc.conf", PROFILE), ("bad.conf", b"invalid")
        )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(
            [r["server_id"] for r in result.json()], ["surfshark-us-nyc", None]
        )
        path = self.root / "surfshark-us-nyc.conf"
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(
            self.client.get("/vpn/servers").json()[0]["country_code"], "US"
        )
        url = "/vpn/configs/surfshark-us-nyc"
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertFalse(path.exists())
        self.assertEqual(self.client.delete(url).status_code, 404)

    def test_rejects_unsafe_names_and_oversize(self):
        for name in ("../out.conf", "wg0.conf", "x.txt", ".conf", "sub/x.conf"):
            self.assertEqual(self.upload((name, PROFILE)).status_code, 400)
        self.assertEqual(
            self.upload(("x.conf", PROFILE + b"#" * MAX_CONFIG_SIZE)).status_code, 400
        )
        self.assertEqual(self.upload(("x.conf", b"x" * 400000)).status_code, 413)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_invalid_profiles(self):
        for data in (
            b"[Interface]\n[Peer]\n",
            PROFILE + b"\xff",
            PROFILE + b"SaveConfig = true",
            PROFILE.replace(b"Address", b"PostUp = forbidden\nAddress"),
            PROFILE.replace(b"10.14.0.2", b"invalid"),
            PROFILE.replace(b":51820", b":99999"),
            PROFILE.replace(b"PrivateKey = ", b"PrivateKey = invalid"),
            PROFILE + b"Endpoint = example.test:51820",
        ):
            with self.assertRaises(ValueError):
                parse_profile(data)
        self.assertEqual(
            parse_profile(PROFILE.replace(b"\n", b"\r\n")), parse_profile(PROFILE)
        )

    def test_duplicate_and_symlink(self):
        existing = self.root / "saved.conf"
        existing.write_bytes(b"original")
        (self.root / "link.conf").symlink_to(existing)
        for name in ("saved.conf", "link.conf"):
            self.assertEqual(self.upload((name, PROFILE)).status_code, 400)
        self.assertEqual(self.client.delete("/vpn/configs/link").status_code, 400)
        self.assertEqual(existing.read_bytes(), b"original")

    def test_active_custom_name_and_copied_interface(self):
        self.upload(("custom.conf", PROFILE), ("other.conf", PROFILE))
        self.wg.return_value = CommandResult("wg0\n", "", 0)
        interface = self.service._interface_path
        interface.symlink_to(self.root / "custom.conf")
        self.assertEqual(self.client.delete("/vpn/configs/custom").status_code, 400)
        self.assertEqual(self.client.delete("/vpn/configs/other").status_code, 200)
        interface.unlink()
        interface.write_bytes(PROFILE)
        self.assertEqual(self.client.delete("/vpn/configs/custom").status_code, 400)
        self.assertEqual(self.client.delete("/vpn/configs/wg0").status_code, 400)
        self.assertTrue((self.root / "custom.conf").exists())

    def test_unknown_interface_state_fails_closed(self):
        self.upload(("test.conf", PROFILE))
        self.wg.side_effect = RuntimeError("unavailable")
        self.assertEqual(self.client.delete("/vpn/configs/test").status_code, 503)
        self.assertTrue((self.root / "test.conf").exists())
