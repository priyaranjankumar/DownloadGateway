"""FastAPI main application entrypoint."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import ipaddress
import os
from pathlib import Path
from typing import Any
import structlog
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from app.config import settings
from app.database import init_db, execute_query, fetch_all
from app.utils.logging import setup_logging
from app.utils.process import run_command
from app.services.aria2 import Aria2Client, Aria2EventListener, sync_aria2_settings
from app.services.automation import AutomationService, process_completed_download
from app.services.ip_checker import IPCheckerService
from app.services.metrics_history import MetricsHistoryService
from app.services.notifications import send_webhook_notification
from app.services.scheduler import SchedulerService
from app.services.bandwidth_scheduler import BandwidthScheduler
from app.schemas.vpn import IPInfo

# Setup loggers
setup_logging()
log = structlog.get_logger(__name__)

# Import routers
from app.routers import (
    auth,
    automation,
    vpn,
    downloads,
    system,
    files,
    logs,
    settings as settings_router,
    websocket,
    schedules,
)

# WebSocket manager
from app.routers.websocket import manager

_ARIA2_EVENT_MAP: dict[str, str] = {
    "onDownloadStart": "download:started",
    "onDownloadPause": "download:paused",
    "onDownloadStop": "download:stopped",
    "onDownloadComplete": "download:completed",
    "onDownloadError": "download:error",
    "onBtDownloadComplete": "download:bt_completed",
}

_aria2_client: Aria2Client | None = None
_metrics_history: MetricsHistoryService | None = None


async def on_aria2_event(event_type: str, event_data: dict[str, Any]) -> None:
    """Callback triggered by aria2 WebSocket notifications."""
    gid = event_data.get("gid", "")
    log.info("aria2_event_received", aria2_event=event_type, gid=gid)

    ws_type = _ARIA2_EVENT_MAP.get(
        event_type, f"download:{event_type.replace('onDownload', '').lower()}"
    )

    client = _aria2_client
    status_data: dict[str, Any] | None = None
    if client is not None and event_type in (
        "onDownloadComplete",
        "onDownloadError",
        "onDownloadStop",
    ):
        try:
            status_data = await client.tell_status(gid)
        except Exception as exc:
            log.warning("aria2_event_status_fetch_failed", gid=gid, error=str(exc))

    # Enrich event with download name for browser notifications
    enriched: dict[str, Any] = {"gid": gid}
    if status_data and event_type in ("onDownloadComplete", "onDownloadError"):
        enriched["name"] = status_data.get("name")

    await manager.broadcast(ws_type, enriched)

    # Save finished downloads to history
    if status_data and event_type in (
        "onDownloadComplete",
        "onDownloadError",
        "onDownloadStop",
    ):
        try:
            uri_val = status_data.get("uri")
            from datetime import datetime, timezone
            now = datetime.now(timezone.utc).isoformat()

            await execute_query(
                """
                INSERT INTO download_history (gid, name, size, status, download_speed, completed_at, uri)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    gid,
                    status_data.get("name"),
                    status_data.get("total_length", 0),
                    status_data.get("status"),
                    status_data.get("download_speed", 0),
                    now,
                    uri_val,
                ),
            )
            log.info("download_saved_to_history", gid=gid, name=status_data.get("name"))
        except Exception as e:
            log.error("failed_to_save_download_history", gid=gid, error=str(e), exc_info=True)

        if event_type == "onDownloadComplete":
            if _metrics_history is not None:
                _metrics_history.record_marker("download_complete", status_data.get("name") or gid)
            asyncio.create_task(process_completed_download(status_data))
            asyncio.create_task(
                send_webhook_notification(
                    "Download Complete",
                    status_data.get("name") or gid,
                    event="download_complete",
                )
            )
        elif event_type == "onDownloadError":
            asyncio.create_task(
                send_webhook_notification(
                    "Download Failed",
                    status_data.get("name") or gid,
                    event="download_error",
                )
            )

async def on_ip_changed(ip_info: IPInfo) -> None:
    """Callback triggered when public IP changes."""
    log.warning("public_ip_changed_broadcast", ip=ip_info.ip, country=ip_info.country)
    await manager.broadcast("ip:changed", ip_info.model_dump())

async def _detect_lan_subnet(default_subnet: str) -> str:
    """Detect the primary LAN CIDR using the allowlisted ``ip`` binary."""
    default_res = await run_command("ip", "route", "show", "default", check=False)
    default_iface = ""
    if default_res.returncode == 0:
        for line in default_res.stdout.splitlines():
            tokens = line.split()
            if "dev" in tokens:
                idx = tokens.index("dev")
                if idx + 1 < len(tokens):
                    default_iface = tokens[idx + 1]
                    break
    if not default_iface:
        return default_subnet

    link_res = await run_command(
        "ip", "route", "show", "dev", default_iface, "scope", "link", check=False
    )
    if link_res.returncode == 0:
        for line in link_res.stdout.splitlines():
            tokens = line.split()
            if not tokens or tokens[0] == "default":
                continue
            try:
                net = ipaddress.ip_network(tokens[0], strict=False)
                if net.version == 4:
                    return str(net)
            except ValueError:
                continue
    return default_subnet


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifecycle events manager for database and external connections."""
    global _aria2_client, _metrics_history
    log.info("application_startup_init")

    if settings.secret_key.strip() in ("", "CHANGE-ME-ON-FIRST-RUN"):
        if settings.debug:
            log.warning(
                "insecure_default_secret_key",
                hint="Set DG_SECRET_KEY to a strong random value outside debug mode.",
            )
        else:
            log.error(
                "insecure_default_secret_key",
                hint="Set DG_SECRET_KEY to a strong random value before starting.",
            )
            raise RuntimeError(
                "Refusing to start with default or empty DG_SECRET_KEY. "
                "Set DG_SECRET_KEY to a strong random value (or DG_DEBUG=true for local development)."
            )

    # 1. Initialize DB
    await init_db()

    # 2. Setup aria2 client & listener
    aria2 = Aria2Client(settings.aria2_rpc_url, settings.aria2_rpc_secret)
    await aria2.open()
    app.state.aria2 = aria2
    _aria2_client = aria2

    bw_scheduler = BandwidthScheduler(aria2)

    async def _on_aria2_connect() -> None:
        await sync_aria2_settings(aria2)
        await bw_scheduler.apply_now(force=True)

    try:
        await sync_aria2_settings(aria2)
    except Exception as e:
        log.warning("startup_aria2_settings_sync_failed", error=str(e))
    
    listener = Aria2EventListener(on_connect=_on_aria2_connect)
    listener.register(on_aria2_event)
    listener.start()
    app.state.aria2_listener = listener
    
    # 3. Setup IP checking service (on-demand, no polling)
    ip_checker = IPCheckerService()
    ip_checker.register(on_ip_changed)
    await ip_checker.refresh()  # Single fetch on startup
    app.state.ip_checker = ip_checker
    
    # 4. Start download scheduler
    scheduler = SchedulerService(aria2)
    scheduler.start()
    app.state.scheduler = scheduler
    
    # 5. Start bandwidth scheduler, metrics history & automation service
    bw_scheduler.start()
    app.state.bw_scheduler = bw_scheduler

    metrics_history = MetricsHistoryService()
    metrics_history.start(aria2, system.system_service, ws_manager=manager)
    app.state.metrics_history = metrics_history
    _metrics_history = metrics_history

    automation_svc = AutomationService(aria2, vpn.vpn_service, manager)
    automation_svc.start()
    app.state.automation = automation_svc
    
    # 6. Check auto-connect settings on startup (reuse router service instances & locks)
    try:
        rows = await fetch_all("SELECT key, value FROM settings")
        settings_dict = {row["key"]: row["value"] for row in rows} if rows else {}
        
        # Parse settings
        vpn_auto = settings_dict.get("vpn_auto_connect", "false").lower() == "true"
        vpn_server = settings_dict.get("vpn_auto_connect_server", "")
        ks_auto = settings_dict.get("killswitch_auto_enable", "false").lower() == "true"
        
        if vpn_auto and vpn_server:
            log.info("startup_vpn_auto_connect_trigger", server_id=vpn_server)
            await vpn.vpn_service.connect(vpn_server)
            
        if ks_auto:
            log.info("startup_killswitch_auto_enable_trigger")
            lan_sub = await _detect_lan_subnet(settings.lan_subnet)
            await vpn.killswitch_service.enable(lan_sub, settings.wireguard_interface)
    except Exception as e:
        log.error("startup_auto_tasks_failed", error=str(e))
        
    yield
    
    log.info("application_shutdown_cleanup")
    
    # Stop background services
    await automation_svc.stop()
    await metrics_history.stop()
    await bw_scheduler.stop()
    await scheduler.stop()
    await ip_checker.close()
    await listener.stop()
    await aria2.close()
    _aria2_client = None
    _metrics_history = None

def create_app() -> FastAPI:
    """FastAPI Application Factory."""
    app = FastAPI(
        title="Download Gateway API",
        version="1.0.0",
        lifespan=lifespan,
    )
    
    # CORS setup — only enabled when explicit origins are configured
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials="*" not in settings.cors_origins,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    
    @app.middleware("http")
    async def log_api_request(request, call_next):
        if request.url.path.startswith("/api"):
            log.debug(
                "incoming_api_request",
                method=request.method,
                path=request.url.path,
                has_auth=bool(request.headers.get("authorization")),
            )
        return await call_next(request)

    # Mount API routers under /api
    app.include_router(auth.router, prefix="/api")
    app.include_router(vpn.router, prefix="/api")
    app.include_router(downloads.router, prefix="/api")
    app.include_router(system.router, prefix="/api")
    app.include_router(files.router, prefix="/api")
    app.include_router(logs.router, prefix="/api")
    app.include_router(settings_router.router, prefix="/api")
    app.include_router(schedules.router, prefix="/api")
    app.include_router(automation.router, prefix="/api")
    
    # Mount WebSocket router
    app.include_router(websocket.router)
    
    # Serve index.html for SPA routing on any unmatched paths (excluding /api paths)
    frontend_path = "/opt/download-gateway/frontend"
    if os.path.exists(frontend_path):
        # Mount assets folder first
        assets_path = os.path.join(frontend_path, "assets")
        if os.path.exists(assets_path):
            app.mount("/assets", StaticFiles(directory=assets_path), name="assets")
            
        frontend_root = Path(frontend_path).resolve()

        @app.get("/{catchall:path}")
        async def serve_spa(catchall: str):
            if catchall.startswith("api"):
                raise HTTPException(status_code=404, detail="API route not found")

            # Serve real static files only if they stay strictly inside frontend_root
            if catchall:
                candidate = (frontend_root / catchall).resolve()
                try:
                    candidate.relative_to(frontend_root)
                except ValueError:
                    raise HTTPException(status_code=404, detail="Not found")
                if candidate.is_file():
                    return FileResponse(candidate)

            return FileResponse(
                frontend_root / "index.html",
                headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
            )
            
    return app

app_instance = create_app()
# Assign to module-level variable to import as 'app'
app = app_instance
