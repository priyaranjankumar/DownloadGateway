"""FastAPI router for VPN (WireGuard) and Kill Switch management."""

from __future__ import annotations

import asyncio
import ipaddress
from pathlib import Path
import re

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from starlette.datastructures import UploadFile

from app.config import settings
from app.database import execute_query, fetch_one
from app.dependencies import get_current_user
from app.schemas.vpn import (
    IPInfo,
    KillSwitchStatus,
    ServerInfo,
    VPNConfigDeleteResult,
    VPNConfigUploadResult,
    VPNConnectRequest,
    VPNStatus,
)
from app.services.ip_checker import IPCheckerService
from app.services.killswitch import KillSwitchService
from app.services.vpn import VPNService
from app.services.wireguard_config import MAX_CONFIG_SIZE
from app.utils.process import run_command

router = APIRouter(prefix="/vpn", tags=["vpn"])

# Instantiate services
vpn_service = VPNService()
killswitch_service = KillSwitchService()

def get_ip_checker(request: Request) -> IPCheckerService:
    """Get the IP checker service from app state."""
    checker = getattr(request.app.state, "ip_checker", None)
    if checker is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="IP Checker service not initialized",
        )
    return checker

@router.get("", response_model=VPNStatus)
async def get_vpn_status(
    request: Request,
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> VPNStatus:
    """Get comprehensive VPN status, including exit IP if connected."""
    status_obj = await vpn_service.get_status()
    ip_info = checker.get_current_ip()
    if status_obj.connected and ip_info:
        status_obj.public_ip = ip_info.ip
        status_obj.country = ip_info.country or status_obj.country
        status_obj.city = ip_info.city or status_obj.city
    return status_obj

def _active_wg_field(field: str) -> list[str]:
    """Read matching field values from the active WireGuard interface config."""
    path = Path("/etc/wireguard") / f"{settings.wireguard_interface}.conf"
    if not path.is_file():
        return []
    values: list[str] = []
    try:
        for raw in path.read_text(errors="replace").splitlines():
            line = raw.partition("#")[0].strip()
            k, sep, v = line.partition("=")
            if sep and k.strip() == field:
                values.append(v.strip())
    except OSError:
        return []
    return values


def _active_wg_port(default: int = 51820) -> int:
    for endpoint in _active_wg_field("Endpoint"):
        _, _, port = endpoint.rpartition(":")
        if port.isdecimal() and 1 <= int(port) <= 65535:
            return int(port)
    return default


class KeypairRequest(BaseModel):
    save_private_key: bool = True


_PING_TIME_RE = re.compile(r"time=([0-9]+(?:\.[0-9]+)?)\s*ms", re.IGNORECASE)
_HOST_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def _is_valid_host(host: str) -> bool:
    if not host or len(host) > 253 or host.startswith("-"):
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return all(_HOST_LABEL_RE.fullmatch(label) for label in host.split("."))


@router.get("/servers/latency")
async def probe_server_latency(username: str = Depends(get_current_user)) -> dict[str, int | None]:
    """On-demand IPv4 ICMP ping probe for each configured WireGuard endpoint."""
    results: dict[str, int | None] = {}
    config_dir = Path(settings.wireguard_config_dir)
    if not config_dir.is_dir():
        return results

    async def probe(server_id: str, host: str) -> None:
        if not _is_valid_host(host):
            results[server_id] = None
            return
        try:
            res = await run_command(
                "ping", "-4", "-n", "-c", "1", "-W", "2", "--", host,
                timeout=3,
                check=False,
                sudo=False,
            )
            if res.returncode != 0:
                results[server_id] = None
                return
            match = _PING_TIME_RE.search(res.stdout)
            results[server_id] = int(round(float(match.group(1)))) if match else None
        except Exception:
            results[server_id] = None

    tasks = []
    for entry in sorted(config_dir.glob("*.conf")):
        if entry.stem == settings.wireguard_interface or entry.is_symlink() or not entry.is_file():
            continue
        try:
            found_endpoint = False
            for raw in entry.read_text(errors="replace").splitlines():
                line = raw.partition("#")[0].strip()
                k, sep, v = line.partition("=")
                if sep and k.strip() == "Endpoint":
                    host, _, _ = v.strip().rpartition(":")
                    host = host.strip("[]")
                    tasks.append(probe(entry.stem, host))
                    found_endpoint = True
                    break
            if not found_endpoint:
                results[entry.stem] = None
        except OSError:
            results[entry.stem] = None
    if tasks:
        await asyncio.gather(*tasks)
    return results


@router.get("/dns-check")
async def dns_leak_check(username: str = Depends(get_current_user)) -> dict:
    """Compare system /etc/resolv.conf nameservers against active WireGuard DNS."""
    system_dns: list[str] = []
    try:
        for line in Path("/etc/resolv.conf").read_text(errors="replace").splitlines():
            parts = line.partition("#")[0].split()
            if len(parts) >= 2 and parts[0] == "nameserver":
                system_dns.append(parts[1])
    except OSError:
        pass
    vpn_dns: list[str] = []
    for raw in _active_wg_field("DNS"):
        vpn_dns.extend(item.strip() for item in raw.split(",") if item.strip())
    leaked = [ip for ip in system_dns if vpn_dns and ip not in vpn_dns]
    return {
        "system_dns": system_dns,
        "vpn_dns": vpn_dns,
        "potential_leak": bool(leaked),
        "unexpected_dns": leaked,
    }


@router.post("/keypair")
async def generate_wireguard_keypair(
    req: KeypairRequest | None = None,
    username: str = Depends(get_current_user),
) -> dict:
    """Generate a Curve25519 WireGuard keypair using ``wg``."""
    body = req or KeypairRequest()
    try:
        priv_proc = await asyncio.create_subprocess_exec(
            "/usr/bin/wg", "genkey",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        priv_out, priv_err = await priv_proc.communicate()
        if priv_proc.returncode != 0:
            raise RuntimeError(priv_err.decode(errors="replace").strip() or "wg genkey failed")
        private_key = priv_out.decode().strip()

        pub_proc = await asyncio.create_subprocess_exec(
            "/usr/bin/wg", "pubkey",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        pub_out, pub_err = await pub_proc.communicate(input=(private_key + "\n").encode())
        if pub_proc.returncode != 0:
            raise RuntimeError(pub_err.decode(errors="replace").strip() or "wg pubkey failed")
        public_key = pub_out.decode().strip()
    except FileNotFoundError:
        raise HTTPException(status_code=503, detail="WireGuard tools ('wg') are not installed on this host")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to generate keypair: {exc}")

    if body.save_private_key:
        await execute_query(
            "INSERT INTO settings (key, value) VALUES ('wg_private_key', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = ?",
            (private_key, private_key),
        )
        return {"public_key": public_key, "private_key_saved": True}
    return {"public_key": public_key, "private_key": private_key, "private_key_saved": False}


@router.get("/keypair/status")
async def wireguard_keypair_status(username: str = Depends(get_current_user)) -> dict[str, bool]:
    row = await fetch_one("SELECT value FROM settings WHERE key = 'wg_private_key'")
    return {"has_saved_key": bool(row and (row.get("value") or "").strip())}


@router.post("/connect", response_model=VPNStatus)
async def connect_vpn(
    req: VPNConnectRequest,
    request: Request,
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> VPNStatus:
    """Connect to a specific VPN server."""
    try:
        await vpn_service.connect(req.server_id)
        mh = getattr(request.app.state, "metrics_history", None)
        if mh is not None:
            mh.record_marker("vpn_switch", req.server_id)
        # Trigger an immediate check of IP
        await checker.refresh()
        return await get_vpn_status(request, username=username, checker=checker)
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))

@router.post("/disconnect", response_model=VPNStatus)
async def disconnect_vpn(
    request: Request,
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> VPNStatus:
    """Disconnect from the VPN."""
    try:
        await vpn_service.disconnect()
        mh = getattr(request.app.state, "metrics_history", None)
        if mh is not None:
            mh.record_marker("vpn_switch", "disconnected")
        # Trigger an immediate check of IP
        await checker.refresh()
        return await get_vpn_status(request, username=username, checker=checker)
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))

@router.post("/reconnect", response_model=VPNStatus)
async def reconnect_vpn(
    request: Request,
    server_id: str | None = None,
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> VPNStatus:
    """Cycle the VPN connection or switch to a new server."""
    try:
        await vpn_service.reconnect(server_id)
        await checker.refresh()
        return await get_vpn_status(request, username=username, checker=checker)
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))

@router.get("/servers", response_model=list[ServerInfo])
async def list_vpn_servers(username: str = Depends(get_current_user)) -> list[ServerInfo]:
    """Retrieve available WireGuard configurations."""
    return await vpn_service.list_servers()

@router.get("/ip", response_model=IPInfo)
async def get_public_ip(
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> IPInfo:
    """Get the current public IP with geolocation detail."""
    ip_info = checker.get_current_ip()
    if not ip_info:
        # Fallback fetch
        info = await checker.refresh()
        if not info:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Unable to fetch public IP",
            )
        return info
    return ip_info

@router.post("/ip/refresh", response_model=IPInfo)
async def refresh_public_ip(
    username: str = Depends(get_current_user),
    checker: IPCheckerService = Depends(get_ip_checker),
) -> IPInfo:
    """Force-refresh the public IP (manual user action)."""
    info = await checker.refresh()
    if not info:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to fetch public IP",
        )
    return info

@router.get("/killswitch", response_model=KillSwitchStatus)
async def get_killswitch_status(username: str = Depends(get_current_user)) -> KillSwitchStatus:
    """Check if the kill switch is currently enabled."""
    enabled = await killswitch_service.is_enabled()
    return KillSwitchStatus(enabled=enabled)

@router.post("/killswitch/enable", response_model=KillSwitchStatus)
async def enable_killswitch(username: str = Depends(get_current_user)) -> KillSwitchStatus:
    """Enable the iptables kill switch rules."""
    try:
        # Resolve config parameters
        lan_subnet = settings.lan_subnet
        wg_interface = settings.wireguard_interface
        wg_port = _active_wg_port(51820)
        await killswitch_service.enable(lan_subnet=lan_subnet, wg_interface=wg_interface, wg_port=wg_port)
        return KillSwitchStatus(enabled=True)
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))

@router.post("/killswitch/disable", response_model=KillSwitchStatus)
async def disable_killswitch(username: str = Depends(get_current_user)) -> KillSwitchStatus:
    """Disable the iptables kill switch rules."""
    try:
        await killswitch_service.disable()
        return KillSwitchStatus(enabled=False)
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))


@router.post(
    "/configs/upload",
    response_model=list[VPNConfigUploadResult],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["files"],
                        "properties": {
                            "files": {
                                "type": "array",
                                "items": {"type": "string", "format": "binary"},
                            }
                        },
                    }
                }
            },
        }
    },
)
async def upload_vpn_configs(
    request: Request,
    username: str = Depends(get_current_user),
) -> list[VPNConfigUploadResult]:
    """Authenticate and bound the request before parsing multipart data."""
    length = request.headers.get("content-length", "")
    if not length.isdecimal():
        raise HTTPException(411, "Content-Length required")
    if len(length) > 9 or int(length) > 384 * 1024:
        raise HTTPException(413, "Upload up to 32 configs of 10 KiB each")

    fallback_key = None
    try:
        key_row = await fetch_one("SELECT value FROM settings WHERE key = 'wg_private_key'")
        if key_row and (key_row.get("value") or "").strip():
            fallback_key = key_row["value"].strip()
    except Exception:
        fallback_key = None

    results: list[VPNConfigUploadResult] = []
    async with request.form(max_files=32, max_fields=0) as form:
        files = form.getlist("files")
        if not files or len(files) != len(form.multi_items()):
            raise HTTPException(400, "Expected config files in the files field")
        for file in files:
            if not isinstance(file, UploadFile):
                raise HTTPException(400, "Expected file upload")
            name = file.filename or ""
            try:
                content = await file.read(MAX_CONFIG_SIZE + 1)
                server = await vpn_service.upload_config(
                    name, content, fallback_private_key=fallback_key
                )
                results.append(
                    VPNConfigUploadResult(
                        filename=name,
                        server_id=server.id,
                        message="Uploaded successfully",
                    )
                )
            except ValueError as exc:
                results.append(VPNConfigUploadResult(filename=name, message=str(exc)))
            except OSError:
                results.append(
                    VPNConfigUploadResult(
                        filename=name, message="Unable to save config"
                    )
                )
    if not any(result.server_id for result in results):
        raise HTTPException(
            400, "; ".join(f"{r.filename}: {r.message}" for r in results)
        )
    return results


@router.delete("/configs/{server_id}", response_model=VPNConfigDeleteResult)
async def delete_vpn_config(
    server_id: str,
    username: str = Depends(get_current_user),
) -> VPNConfigDeleteResult:
    """Delete a VPN config file by server ID."""
    try:
        await vpn_service.delete_config(server_id)
        return VPNConfigDeleteResult(
            server_id=server_id, message="Deleted successfully"
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except (OSError, RuntimeError):
        raise HTTPException(
            503, "Unable to verify VPN state or remove config"
        ) from None
