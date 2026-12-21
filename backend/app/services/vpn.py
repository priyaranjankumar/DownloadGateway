"""VPN (WireGuard) management service."""

from __future__ import annotations

import asyncio
import os
import re
import tempfile
from pathlib import Path

import structlog

from app.config import settings
from app.schemas.vpn import ServerInfo, VPNStatus
from app.services.wireguard_config import parse_profile
from app.utils.process import run_command

log = structlog.get_logger(__name__)

_SERVER_ID = re.compile(r"[a-zA-Z0-9_][a-zA-Z0-9._-]{0,249}")

# Pattern: surfshark-<country_code>-<city>.conf  (e.g. surfshark-us-nyc.conf)
_SERVER_RE = re.compile(
    r"^(?P<provider>[a-z]+)-(?P<cc>[a-z]{2})-(?P<city>[a-z0-9-]+)\.conf$",
    re.IGNORECASE,
)


class VPNService:
    """High-level WireGuard VPN operations backed by ``wg-quick``."""

    def __init__(self) -> None:
        self._config_dir = settings.wireguard_config_dir
        self._interface = settings.wireguard_interface
        self._interface_path = Path("/etc/wireguard") / f"{self._interface}.conf"
        self._lock = asyncio.Lock()

    # -- public API ----------------------------------------------------------

    async def connect(self, server_id: str) -> VPNStatus:
        """Activate the VPN for *server_id*.

        1. Symlink or copy the matching config file to ``/etc/wireguard/<interface>.conf``.
        2. Bring the interface up via ``wg-quick up``.
        """
        async with self._lock:
            return await self._connect(server_id)

    async def _connect(self, server_id: str) -> VPNStatus:
        src = self._config_path(server_id)
        if not src.is_file():
            raise FileNotFoundError(f"Config not found for server {server_id!r}")

        # Ensure any existing connection is torn down first
        await self._safe_down()

        dst = self._interface_path
        try:
            if dst.exists() or dst.is_symlink():
                dst.unlink()
            # Try to symlink first so resolve() works to find the original file name
            dst.symlink_to(src)
        except Exception as e:
            log.warning("vpn_symlink_failed_falling_back_to_copy", src=str(src), dst=str(dst), error=str(e))
            # Fallback to copy in python if symlinking fails
            import shutil
            shutil.copy(str(src), str(dst))

        await run_command("wg-quick", "up", self._interface, sudo=True)
        log.info("vpn_connected", server_id=server_id)
        return await self.get_status()

    async def disconnect(self) -> VPNStatus:
        """Bring the WireGuard interface down."""
        async with self._lock:
            await self._safe_down()
            log.info("vpn_disconnected")
            return await self.get_status()

    async def reconnect(self, server_id: str | None = None) -> VPNStatus:
        """Cycle the connection. If server_id is given switch servers."""
        async with self._lock:
            if server_id:
                return await self._connect(server_id)
            await self._safe_down()
            await run_command("wg-quick", "up", self._interface, sudo=True)
            return await self.get_status()

    async def get_status(self) -> VPNStatus:
        """Parse ``wg show`` output into a ``VPNStatus``."""
        result = await run_command(
            "wg", "show", self._interface, sudo=True, check=False,
        )
        if result.returncode != 0 or not result.stdout.strip():
            return VPNStatus(connected=False)

        parsed = self._parse_wg_show(result.stdout)
        server = await self.get_current_server()
        return VPNStatus(
            connected=True,
            server_id=server.get("id") if server else None,
            server_name=server.get("name") if server else None,
            country=server.get("country") if server else None,
            city=server.get("city") if server else None,
            endpoint=parsed.get("endpoint"),
            connected_since=None,
            last_handshake=parsed.get("latest_handshake"),
            transfer_rx=parsed.get("transfer_rx"),
            transfer_tx=parsed.get("transfer_tx"),
        )

    async def list_servers(self) -> list[ServerInfo]:
        """Scan the config directory for ``.conf`` files and return metadata."""
        servers: list[ServerInfo] = []
        config_dir = Path(self._config_dir)
        if not config_dir.is_dir():
            return servers

        for entry in sorted(config_dir.glob("*.conf")):
            if entry.stem == self._interface or entry.is_symlink() or not entry.is_file():
                continue
            servers.append(self._server_info(entry))
        return servers

    @staticmethod
    def _server_info(path: Path) -> ServerInfo:
        match = _SERVER_RE.fullmatch(path.name)
        cc = match.group("cc").upper() if match else ""
        city = match.group("city").replace("-", " ").title() if match else ""
        return ServerInfo(
            id=path.stem, name=f"{cc} – {city}" if match else path.stem,
            country=cc, city=city, hostname=path.stem, country_code=cc,
        )

    async def get_current_server(self) -> dict[str, str] | None:
        """Use the actual symlink target even for non-Surfshark filenames."""
        if not self._interface_path.exists():
            return None
        target = self._interface_path.resolve()
        return self._server_info(target).model_dump()

    async def upload_config(
        self,
        filename: str,
        content: bytes,
        fallback_private_key: str | None = None,
    ) -> ServerInfo:
        """Publish a complete, private profile without replacing any existing entry."""
        if not filename.endswith(".conf") or not _SERVER_ID.fullmatch(filename[:-5]):
            raise ValueError("Expected a simple .conf filename with letters, numbers, dots, - or _")
        dest = self._config_path(filename[:-5])
        profile = parse_profile(content, fallback_private_key=fallback_private_key)
        async with self._lock:
            # A same-directory hard link publishes atomically and fails on duplicates.
            with tempfile.NamedTemporaryFile(dir=dest.parent) as tmp:
                tmp.write(profile)
                tmp.flush()
                try:
                    os.link(tmp.name, dest)
                except FileExistsError:
                    raise ValueError("A config with this name already exists") from None
        log.info("vpn_config_uploaded", filename=filename)
        return self._server_info(dest)

    async def delete_config(self, server_id: str) -> None:
        """Never remove an active profile, including when its identity is unclear."""
        async with self._lock:
            path = self._config_path(server_id)
            if not path.is_file():
                raise FileNotFoundError("Config not found")
            interfaces = await run_command("wg", "show", "interfaces", sudo=True)
            if self._interface in interfaces.stdout.split():
                current = await self.get_current_server()
                if not current or current["id"] in (server_id, self._interface):
                    raise ValueError("Disconnect the VPN before deleting this config")
            path.unlink()
            log.info("vpn_config_deleted", server_id=server_id)

    # -- helpers -------------------------------------------------------------

    def _config_path(self, server_id: str) -> Path:
        if server_id in ("", ".", "..", self._interface) or Path(server_id).name != server_id:
            raise ValueError("Invalid or reserved server ID")
        path = Path(self._config_dir) / f"{server_id}.conf"
        if path.is_symlink():
            raise ValueError("Config links cannot be managed")
        return path

    async def _safe_down(self) -> None:
        """Bring interface down, ignoring errors if already down."""
        await run_command(
            "wg-quick", "down", self._interface, sudo=True, check=False,
        )

    @staticmethod
    def _parse_wg_show(output: str) -> dict[str, str]:
        """Extract key fields from ``wg show`` text output."""
        data: dict[str, str] = {}
        endpoint_m = re.search(r"endpoint:\s*(\S+)", output)
        if endpoint_m:
            data["endpoint"] = endpoint_m.group(1)

        handshake_m = re.search(r"latest handshake:\s*(.+)", output)
        if handshake_m:
            data["latest_handshake"] = handshake_m.group(1).strip()

        transfer_m = re.search(
            r"transfer:\s*([\d.]+\s*\S+)\s+received,\s*([\d.]+\s*\S+)\s+sent",
            output,
        )
        if transfer_m:
            data["transfer_rx"] = transfer_m.group(1)
            data["transfer_tx"] = transfer_m.group(2)

        return data
