"""FastAPI router for system health and resource metrics."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse

from app.database import fetch_one
from app.routers import vpn as vpn_router
from app.schemas.system import SystemStats
from app.services.system import SystemService
from app.dependencies import get_current_user

router = APIRouter(tags=["system"])

# Instantiate the service
system_service = SystemService()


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
