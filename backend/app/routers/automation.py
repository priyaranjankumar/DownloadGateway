"""Router for automation rules, RSS feeds, webhook tests, backup/restore, and diagnostics."""

from __future__ import annotations

from datetime import datetime, timezone
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from app.config import settings as app_config
from app.database import execute_query, fetch_all, fetch_one
from app.dependencies import get_aria2_client, get_current_user
from app.routers import vpn as vpn_router
from app.services.aria2 import Aria2Client
from app.services.automation import poll_single_feed
from app.services.log_streamer import LogStreamer
from app.services.notifications import send_webhook_notification
from app.services.roots import validate_download_dir
from app.services.system import SystemService

router = APIRouter(tags=["automation"])

_EXPORT_BLOCKED_KEYS = {"aria2_rpc_secret", "webhook_token", "media_server_token", "wg_private_key"}


class RoutingRuleRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    pattern: str = Field(..., min_length=1, max_length=256)
    match_type: str = Field(default="extension")
    destination: str = Field(..., min_length=1)
    auto_extract: bool = False
    delete_archive: bool = False
    enabled: bool = True
    priority: int = Field(default=100, ge=0, le=1000)

    @field_validator("match_type")
    @classmethod
    def _check_match_type(cls, v: str) -> str:
        if v not in {"extension", "contains", "regex"}:
            raise ValueError("match_type must be extension, contains, or regex")
        return v


class RssFeedRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    url: str = Field(..., min_length=8, max_length=1024)
    include_regex: str | None = None
    exclude_regex: str | None = None
    destination: str | None = None
    enabled: bool = True


class WebhookTestRequest(BaseModel):
    webhook_url: str | None = None
    webhook_provider: str | None = None
    webhook_chat_id: str | None = None
    webhook_token: str | None = None


@router.get("/automation/rules")
async def list_routing_rules(username: str = Depends(get_current_user)) -> list[dict[str, Any]]:
    rows = await fetch_all("SELECT * FROM routing_rules ORDER BY priority ASC, id ASC")
    for r in rows:
        r["auto_extract"] = bool(r["auto_extract"])
        r["delete_archive"] = bool(r["delete_archive"])
        r["enabled"] = bool(r["enabled"])
    return rows


@router.post("/automation/rules", status_code=201)
async def create_routing_rule(
    req: RoutingRuleRequest, username: str = Depends(get_current_user)
) -> dict[str, Any]:
    try:
        dest = validate_download_dir(req.destination)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if req.match_type == "regex":
        try:
            re.compile(req.pattern)
        except re.error as exc:
            raise HTTPException(status_code=400, detail=f"Invalid regex: {exc}")
    row_id = await execute_query(
        """
        INSERT INTO routing_rules (name, pattern, match_type, destination, auto_extract, delete_archive, enabled, priority)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            req.name.strip(),
            req.pattern.strip(),
            req.match_type,
            dest,
            int(req.auto_extract),
            int(req.delete_archive),
            int(req.enabled),
            req.priority,
        ),
    )
    row = await fetch_one("SELECT * FROM routing_rules WHERE id = ?", (row_id,))
    if row:
        row["auto_extract"] = bool(row["auto_extract"])
        row["delete_archive"] = bool(row["delete_archive"])
        row["enabled"] = bool(row["enabled"])
    return row or {"id": row_id}


@router.delete("/automation/rules/{rule_id}")
async def delete_routing_rule(
    rule_id: int, username: str = Depends(get_current_user)
) -> dict[str, str]:
    row = await fetch_one("SELECT id FROM routing_rules WHERE id = ?", (rule_id,))
    if row is None:
        raise HTTPException(status_code=404, detail="Rule not found")
    await execute_query("DELETE FROM routing_rules WHERE id = ?", (rule_id,))
    return {"status": "deleted", "id": str(rule_id)}


@router.get("/automation/rss")
async def list_rss_feeds(username: str = Depends(get_current_user)) -> list[dict[str, Any]]:
    rows = await fetch_all(
        "SELECT id, name, url, include_regex, exclude_regex, destination, enabled, last_checked_at "
        "FROM rss_feeds ORDER BY id DESC"
    )
    for r in rows:
        r["enabled"] = bool(r["enabled"])
    return rows


@router.post("/automation/rss", status_code=201)
async def create_rss_feed(
    req: RssFeedRequest, username: str = Depends(get_current_user)
) -> dict[str, Any]:
    if not req.url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Feed URL must start with http:// or https://")
    dest = None
    if req.destination and req.destination.strip():
        try:
            dest = validate_download_dir(req.destination.strip())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    for rx in (req.include_regex, req.exclude_regex):
        if rx:
            try:
                re.compile(rx)
            except re.error as exc:
                raise HTTPException(status_code=400, detail=f"Invalid regex: {exc}")
    row_id = await execute_query(
        """
        INSERT INTO rss_feeds (name, url, include_regex, exclude_regex, destination, enabled)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (req.name.strip(), req.url.strip(), req.include_regex, req.exclude_regex, dest, int(req.enabled)),
    )
    row = await fetch_one(
        "SELECT id, name, url, include_regex, exclude_regex, destination, enabled, last_checked_at "
        "FROM rss_feeds WHERE id = ?",
        (row_id,),
    )
    if row:
        row["enabled"] = bool(row["enabled"])
    return row or {"id": row_id}


@router.post("/automation/rss/{feed_id}/poll")
async def poll_rss_feed_now(
    feed_id: int,
    aria2: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, int]:
    feed = await fetch_one("SELECT * FROM rss_feeds WHERE id = ?", (feed_id,))
    if feed is None:
        raise HTTPException(status_code=404, detail="Feed not found")
    try:
        added = await poll_single_feed(feed, aria2)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to poll feed: {exc}")
    return {"added": added}


@router.delete("/automation/rss/{feed_id}")
async def delete_rss_feed(
    feed_id: int, username: str = Depends(get_current_user)
) -> dict[str, str]:
    row = await fetch_one("SELECT id FROM rss_feeds WHERE id = ?", (feed_id,))
    if row is None:
        raise HTTPException(status_code=404, detail="Feed not found")
    await execute_query("DELETE FROM rss_feeds WHERE id = ?", (feed_id,))
    return {"status": "deleted", "id": str(feed_id)}


@router.post("/settings/test-webhook")
async def test_webhook(
    req: WebhookTestRequest | None = None,
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    rows = await fetch_all("SELECT key, value FROM settings")
    cfg = {r["key"]: r["value"] for r in rows}
    if req:
        if req.webhook_url is not None:
            cfg["webhook_url"] = req.webhook_url
        if req.webhook_provider is not None:
            cfg["webhook_provider"] = req.webhook_provider
        if req.webhook_chat_id is not None:
            cfg["webhook_chat_id"] = req.webhook_chat_id
        if req.webhook_token:
            cfg["webhook_token"] = req.webhook_token
    ok = await send_webhook_notification(
        "Download Gateway — Test",
        "External webhook notifications are working!",
        event="test",
        override_config=cfg,
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Webhook test failed; verify URL, provider, and token")
    return {"status": "sent"}


@router.get("/automation/settings-export")
async def export_settings(username: str = Depends(get_current_user)) -> dict[str, Any]:
    """Export non-secret settings, routing rules, and RSS feeds as JSON."""
    setting_rows = await fetch_all("SELECT key, value FROM settings")
    clean_settings = {
        r["key"]: r["value"]
        for r in setting_rows
        if r["key"] not in _EXPORT_BLOCKED_KEYS
    }
    rules = await fetch_all(
        "SELECT name, pattern, match_type, destination, auto_extract, delete_archive, enabled, priority "
        "FROM routing_rules ORDER BY priority ASC, id ASC"
    )
    feeds = await fetch_all(
        "SELECT name, url, include_regex, exclude_regex, destination, enabled FROM rss_feeds ORDER BY id ASC"
    )
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "version": 1,
        "settings": clean_settings,
        "routing_rules": rules,
        "rss_feeds": feeds,
    }


@router.post("/automation/settings-import")
async def import_settings(
    payload: dict[str, Any], username: str = Depends(get_current_user)
) -> dict[str, int]:
    """Import non-secret settings, routing rules, and RSS feeds from an export JSON."""
    imported_settings = 0
    for key, val in (payload.get("settings") or {}).items():
        if key in _EXPORT_BLOCKED_KEYS or not isinstance(key, str):
            continue
        if key == "download_dir" and val:
            try:
                val = validate_download_dir(str(val))
            except ValueError:
                continue
        await execute_query(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?",
            (key, str(val), str(val)),
        )
        imported_settings += 1

    imported_rules = 0
    for rule in payload.get("routing_rules") or []:
        if not isinstance(rule, dict):
            continue
        try:
            parsed = RoutingRuleRequest(**rule)
            dest = validate_download_dir(parsed.destination)
        except Exception:
            continue
        await execute_query(
            """
            INSERT INTO routing_rules (name, pattern, match_type, destination, auto_extract, delete_archive, enabled, priority)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                parsed.name, parsed.pattern, parsed.match_type, dest,
                int(parsed.auto_extract), int(parsed.delete_archive),
                int(parsed.enabled), parsed.priority,
            ),
        )
        imported_rules += 1

    imported_feeds = 0
    for feed in payload.get("rss_feeds") or []:
        if not isinstance(feed, dict):
            continue
        try:
            parsed_f = RssFeedRequest(**feed)
            dest = validate_download_dir(parsed_f.destination) if parsed_f.destination else None
        except Exception:
            continue
        await execute_query(
            """
            INSERT INTO rss_feeds (name, url, include_regex, exclude_regex, destination, enabled)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                parsed_f.name, parsed_f.url, parsed_f.include_regex,
                parsed_f.exclude_regex, dest, int(parsed_f.enabled),
            ),
        )
        imported_feeds += 1

    return {
        "settings": imported_settings,
        "routing_rules": imported_rules,
        "rss_feeds": imported_feeds,
    }


@router.get("/automation/diagnostics")
async def get_diagnostics(
    request: Request, username: str = Depends(get_current_user)
) -> dict[str, Any]:
    """Return a sanitized diagnostics bundle (no keys, tokens, or secrets)."""
    sys_stats = SystemService().get_stats().model_dump()
    aria2 = getattr(request.app.state, "aria2", None)
    aria2_info: dict[str, Any] = {"ok": False}
    if aria2 is not None:
        try:
            aria2_info = {"ok": True, "version": await aria2.get_version()}
        except Exception as exc:
            aria2_info = {"ok": False, "error": str(exc)}
    vpn_state: dict[str, Any] = {}
    try:
        vpn_status = await vpn_router.vpn_service.get_status()
        vpn_state = {"connected": vpn_status.connected, "server_id": vpn_status.server_id}
    except Exception as exc:
        vpn_state = {"error": str(exc)}
    ks_enabled = None
    try:
        ks_enabled = await vpn_router.killswitch_service.is_enabled()
    except Exception:
        pass
    streamer = LogStreamer()
    recent_logs = {}
    for src in ("aria2", "backend", "wireguard"):
        try:
            recent_logs[src] = await streamer.get_log_lines(src, 40)
        except Exception:
            recent_logs[src] = []
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "config": {
            "download_dir": app_config.download_dir,
            "extra_dirs": app_config.extra_dirs,
            "wireguard_interface": app_config.wireguard_interface,
            "log_level": app_config.log_level,
        },
        "system": sys_stats,
        "aria2": aria2_info,
        "vpn": vpn_state,
        "killswitch_enabled": ks_enabled,
        "recent_logs": recent_logs,
    }
