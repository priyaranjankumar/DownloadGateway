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


async def trigger_media_refresh(webhook_url: str | None = None) -> bool:
    """Ping a configured Jellyfin/Plex/Emby library refresh webhook URL."""
    url = (webhook_url or "").strip()
    if not url:
        rows = await fetch_all(
            "SELECT value FROM settings WHERE key = 'jellyfin_webhook_url'"
        )
        url = (rows[0]["value"] if rows else "").strip()
    if not url:
        return False
    try:
        safe_url = _validate_webhook_url(url)
    except ValueError:
        return False
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                safe_url, timeout=aiohttp.ClientTimeout(total=10)
            ) as resp:
                return 200 <= resp.status < 300
    except Exception as exc:
        log.warning("media_refresh_webhook_failed", error=str(exc))
        return False
