"""Outbound webhook & push notifications (Discord, Slack, ntfy, Telegram, generic)."""

from __future__ import annotations

from urllib.parse import urlparse

import aiohttp
import structlog

from app.database import fetch_all

log = structlog.get_logger(__name__)


def _validate_webhook_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Webhook URL must be a valid http(s) URL")
    return url.strip()


async def send_webhook_notification(
    title: str,
    message: str,
    event: str = "info",
    override_config: dict[str, str] | None = None,
) -> bool:
    """Send a notification using configured webhook settings. Returns True on success."""
    if override_config is not None:
        cfg = override_config
    else:
        rows = await fetch_all("SELECT key, value FROM settings")
        cfg = {r["key"]: r["value"] for r in rows}

    raw_url = (cfg.get("webhook_url") or "").strip()
    provider = (cfg.get("webhook_provider") or "generic").strip().lower()
    token = (cfg.get("webhook_token") or "").strip()
    chat_id = (cfg.get("webhook_chat_id") or "").strip()

    if provider == "telegram":
        if not token or not chat_id:
            return False
        url = f"https://api.telegram.org/bot{token}/sendMessage"
        payload = {"chat_id": chat_id, "text": f"{title}\n{message}"}
        headers: dict[str, str] = {}
    else:
        if not raw_url:
            return False
        try:
            url = _validate_webhook_url(raw_url)
        except ValueError:
            log.warning("invalid_webhook_url", provider=provider)
            return False
        headers = {}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if provider == "discord":
            payload = {"content": f"**{title}**\n{message}"}
        elif provider == "slack":
            payload = {"text": f"*{title}*\n{message}"}
        elif provider == "ntfy":
            headers["Title"] = title
            try:
                async with aiohttp.ClientSession() as session:
                    async with session.post(
                        url,
                        data=message.encode("utf-8"),
                        headers=headers,
                        timeout=aiohttp.ClientTimeout(total=10),
                    ) as resp:
                        return 200 <= resp.status < 300
            except Exception as exc:
                log.warning("webhook_send_failed", provider=provider, error=str(exc))
                return False
        else:
            payload = {"event": event, "title": title, "message": message}

    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                url,
                json=payload,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as resp:
                return 200 <= resp.status < 300
    except Exception as exc:
        log.warning("webhook_send_failed", provider=provider, error=str(exc))
        return False


def _resolve_media_server_type(url: str, configured_type: str | None) -> str:
    """Resolve media refresh target to ``'plex'`` or ``'jellyfin'``."""
    kind = (configured_type or "").strip().lower()
    if kind in ("plex", "jellyfin"):
        return kind
    parsed = urlparse(url)
    path_lower = parsed.path.lower()
    query_lower = parsed.query.lower()
    if (
        parsed.port == 32400
        or "/library/sections" in path_lower
        or "x-plex-token=" in query_lower
    ):
        return "plex"
    return "jellyfin"


async def trigger_media_refresh(
    webhook_url: str | None = None,
    *,
    server_type: str | None = None,
    token: str | None = None,
) -> bool:
    """Trigger a Jellyfin (POST) or Plex (GET) library refresh."""
    url = (webhook_url or "").strip()
    effective_type = (server_type or "").strip()
    effective_token = (token or "").strip()
    if not url or not effective_type or not effective_token:
        rows = await fetch_all(
            "SELECT key, value FROM settings "
            "WHERE key IN ('jellyfin_webhook_url', 'media_server_type', 'media_server_token')"
        )
        cfg = {r["key"]: (r["value"] or "").strip() for r in rows}
        if not url:
            url = cfg.get("jellyfin_webhook_url", "")
        if not effective_type:
            effective_type = cfg.get("media_server_type", "")
        if not effective_token:
            effective_token = cfg.get("media_server_token", "")
    if not url:
        return False
    try:
        safe_url = _validate_webhook_url(url)
    except ValueError:
        return False

    resolved_type = _resolve_media_server_type(safe_url, effective_type)
    headers: dict[str, str] = {}
    if effective_token:
        if resolved_type == "plex":
            if "x-plex-token=" not in urlparse(safe_url).query.lower():
                headers["X-Plex-Token"] = effective_token
        else:
            headers["X-Emby-Token"] = effective_token

    method = "GET" if resolved_type == "plex" else "POST"
    try:
        async with aiohttp.ClientSession() as session:
            async with session.request(
                method,
                safe_url,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as resp:
                return 200 <= resp.status < 300
    except Exception as exc:
        log.warning(
            "media_refresh_webhook_failed",
            server_type=resolved_type,
            method=method,
            error=type(exc).__name__,
        )
        return False
