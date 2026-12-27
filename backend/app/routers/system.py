"""FastAPI router for system health and resource metrics."""

from __future__ import annotations

import re
import time

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse

from app.database import fetch_one
from app.routers import vpn as vpn_router
from app.schemas.system import BadgeStatus, SystemStats
from app.services.system import SystemService
from app.dependencies import get_current_user

router = APIRouter(tags=["system"])

# Instantiate the service
system_service = SystemService()

_BADGE_VPN_CACHE_TTL_SECONDS = 5.0
_ISO_CC_RE = re.compile(r"^[A-Za-z]{2}$")


async def _get_cached_vpn_badge(request: Request) -> tuple[bool | None, str | None]:
    """Read VPN connected state and 2-letter server country code with a 5s cache."""
    now = time.monotonic()
    cached = getattr(request.app.state, "_badge_vpn_cache", None)
    if cached is not None:
        cached_at, cached_connected, cached_country = cached
        if (now - cached_at) < _BADGE_VPN_CACHE_TTL_SECONDS:
            return cached_connected, cached_country

    vpn_status = await vpn_router.vpn_service.get_status()
    raw_cc = (vpn_status.country or "").strip()
    vpn_country = raw_cc.upper() if _ISO_CC_RE.fullmatch(raw_cc) else None
    result = (bool(vpn_status.connected), vpn_country)
    request.app.state._badge_vpn_cache = (now, result[0], result[1])
    return result


@router.get("/system/badge", response_model=BadgeStatus)
async def get_badge_status(
    request: Request,
    include_vpn: bool = Query(True),
    include_killswitch: bool = Query(False),
    username: str = Depends(get_current_user),
) -> BadgeStatus:
    """Lightweight authenticated status snapshot for extension live badge polling."""
    aria2_ok = False
    num_active: int | None = None
    num_waiting: int | None = None
    num_stopped: int | None = None
    download_speed: int | None = None
    upload_speed: int | None = None

    aria2 = getattr(request.app.state, "aria2", None)
    if aria2 is not None:
        try:
            stat = await aria2.get_global_stat()
            aria2_ok = True
            num_active = int(stat.get("num_active", 0))
            num_waiting = int(stat.get("num_waiting", 0))
            num_stopped = int(stat.get("num_stopped", 0))
            download_speed = int(stat.get("download_speed", 0))
            upload_speed = int(stat.get("upload_speed", 0))
        except Exception:
            aria2_ok = False

    vpn_connected: bool | None = None
    vpn_country: str | None = None
    if include_vpn:
        try:
            vpn_connected, vpn_country = await _get_cached_vpn_badge(request)
        except Exception:
            vpn_connected = None
            vpn_country = None

    killswitch_enabled: bool | None = None
    if include_killswitch:
        try:
            killswitch_enabled = await vpn_router.killswitch_service.is_enabled()
        except Exception:
            killswitch_enabled = None

    return BadgeStatus(
        aria2_ok=aria2_ok,
        num_active=num_active,
        num_waiting=num_waiting,
        num_stopped=num_stopped,
        download_speed=download_speed,
        upload_speed=upload_speed,
        vpn_connected=vpn_connected,
        vpn_country=vpn_country,
        killswitch_enabled=killswitch_enabled,
    )


@router.get("/system", response_model=SystemStats)
def get_system_stats(username: str = Depends(get_current_user)) -> SystemStats:
    """Retrieve current system resource metrics (CPU, RAM, disk, network)."""
    return system_service.get_stats()


@router.get("/system/history")
def get_system_history(
    request: Request,
    range: str = Query("5m", pattern="^(5m|1h|24h)$"),
    username: str = Depends(get_current_user),
) -> dict:
    """Return buffered throughput/resource history samples and timeline markers."""
    svc = getattr(request.app.state, "metrics_history", None)
    if svc is None:
        return {"range": range, "samples": [], "markers": []}
    return svc.get_history(range)


@router.get("/health")
def get_health() -> dict[str, str]:
    """Liveness check endpoint. Publicly accessible."""
    return {"status": "healthy"}


@router.get("/health/ready")
async def get_readiness(request: Request) -> JSONResponse:
    """Readiness check probing SQLite, aria2 RPC, WireGuard, and kill switch."""
    checks: dict[str, object] = {}
    ready = True

    try:
        await fetch_one("SELECT 1 AS ok")
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "error"
        ready = False

    aria2 = getattr(request.app.state, "aria2", None)
    if aria2 is None:
        checks["aria2"] = "uninitialized"
        ready = False
    else:
        try:
            ver = await aria2.get_version()
            checks["aria2"] = ver.get("version", "ok")
        except Exception:
            checks["aria2"] = "unreachable"
            ready = False

    try:
        vpn_status = await vpn_router.vpn_service.get_status()
        checks["vpn_connected"] = vpn_status.connected
    except Exception:
        checks["vpn_connected"] = None

    try:
        checks["killswitch_enabled"] = await vpn_router.killswitch_service.is_enabled()
    except Exception:
        checks["killswitch_enabled"] = None

    return JSONResponse(
        status_code=200 if ready else 503,
        content={"status": "ready" if ready else "degraded", "checks": checks},
    )
