"""Background automation: post-download routing/extraction, watch folder, RSS, retention."""

from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import shutil
from typing import Any
from urllib.parse import urlparse
import xml.etree.ElementTree as ET

import aiohttp
import structlog

from app.database import execute_query, fetch_all
from app.services.files import FileService
from app.services.notifications import send_webhook_notification, trigger_media_refresh
from app.services.roots import check_disk_space, parse_nonneg_int, validate_download_dir

log = structlog.get_logger(__name__)

_ARCHIVE_SUFFIXES = (".zip", ".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")


def _rule_matches(rule: dict[str, Any], name: str, uri: str) -> bool:
    pattern = (rule.get("pattern") or "").strip()
    match_type = (rule.get("match_type") or "extension").lower()
    if not pattern or not name:
        return False
    if match_type == "extension":
        exts = [e.strip().lower().lstrip(".") for e in pattern.split(",") if e.strip()]
        return any(name.lower().endswith(f".{ext}") for ext in exts)
    if match_type == "contains":
        target = f"{name} {uri}".lower()
        return pattern.lower() in target
    if match_type == "regex":
        try:
            return bool(re.search(pattern, f"{name} {uri}", re.IGNORECASE))
        except re.error:
            return False
    return False


async def process_completed_download(status_data: dict[str, Any]) -> None:
    """Apply auto-routing rules, optional safe archive extraction, and media webhook."""
    name = (status_data.get("name") or "").strip()
    src_dir = (status_data.get("dir") or "").strip()
    uri = (status_data.get("uri") or "").strip()
    if not name or not src_dir:
        return

    try:
        safe_src_dir = validate_download_dir(src_dir)
    except ValueError:
        return

    src_path = (Path(safe_src_dir) / name).resolve()
    try:
        src_path.relative_to(Path(safe_src_dir).resolve())
    except ValueError:
        return
    if not src_path.exists():
        return

    rows = await fetch_all("SELECT key, value FROM settings")
    cfg = {r["key"]: r["value"] for r in rows}
    auto_extract_global = cfg.get("auto_extract_archives", "false").lower() == "true"
    delete_archive_global = cfg.get("delete_archive_after_extract", "false").lower() == "true"

    rules = await fetch_all(
        "SELECT * FROM routing_rules WHERE enabled = 1 ORDER BY priority ASC, id ASC"
    )
    matched = next((r for r in rules if _rule_matches(r, name, uri)), None)

    final_path = src_path
    should_extract = auto_extract_global
    delete_after = delete_archive_global

    if matched:
        should_extract = should_extract or bool(matched.get("auto_extract"))
        delete_after = delete_after or bool(matched.get("delete_archive"))
        raw_dest = (matched.get("destination") or "").strip()
        if raw_dest:
            try:
                safe_dest_dir = Path(validate_download_dir(raw_dest))
                safe_dest_dir.mkdir(parents=True, exist_ok=True)
                target = safe_dest_dir / src_path.name
                if target.resolve() != src_path.resolve():
                    shutil.move(str(src_path), str(target))
                    final_path = target
                    log.info(
                        "download_auto_routed",
                        rule=matched.get("name"),
                        src=str(src_path),
                        dst=str(target),
                    )
            except Exception as exc:
                log.warning("download_auto_route_failed", error=str(exc))

    if should_extract and final_path.is_file() and final_path.name.lower().endswith(_ARCHIVE_SUFFIXES):
        try:
            fs = FileService()
            for root in fs._get_roots():
                try:
                    rel = str(final_path.resolve().relative_to(root))
                    fs.extract_archive(rel, root=str(root), delete_after=delete_after)
                    log.info("download_auto_extracted", path=rel)
                    break
                except ValueError:
                    continue
        except Exception as exc:
            log.warning("download_auto_extract_failed", path=str(final_path), error=str(exc))

    await trigger_media_refresh(
        cfg.get("jellyfin_webhook_url"),
        server_type=cfg.get("media_server_type"),
        token=cfg.get("media_server_token"),
    )


def parse_feed_items(xml_bytes: bytes) -> list[dict[str, str]]:
    """Parse RSS 2.0 or Atom XML safely (rejecting DTD/ENTITY declarations)."""
    head = xml_bytes[:4096].lower()
    if b"<!entity" in head or b"<!doctype" in head:
        raise ValueError("Refusing XML feed containing DTD/ENTITY declarations")
    root = ET.fromstring(xml_bytes)
    items: list[dict[str, str]] = []

    # RSS 2.0 <item>
    for item in root.findall(".//item"):
        title = (item.findtext("title") or "").strip()
        guid = (item.findtext("guid") or item.findtext("link") or title).strip()
        link = (item.findtext("link") or "").strip()
        enclosure = item.find("enclosure")
        if enclosure is not None and enclosure.attrib.get("url"):
            link = enclosure.attrib["url"].strip()
        if link:
            items.append({"guid": guid, "title": title, "link": link})

    # Atom <entry>
    if not items:
        for entry in root.findall(".//{http://www.w3.org/2005/Atom}entry"):
            title = (entry.findtext("{http://www.w3.org/2005/Atom}title") or "").strip()
            guid = (entry.findtext("{http://www.w3.org/2005/Atom}id") or title).strip()
            link_el = entry.find("{http://www.w3.org/2005/Atom}link")
            link = (link_el.attrib.get("href", "") if link_el is not None else "").strip()
            if link:
                items.append({"guid": guid, "title": title, "link": link})
    return items


async def poll_single_feed(feed: dict[str, Any], aria2: Any) -> int:
    """Fetch one RSS/Atom feed and queue new matching links. Returns count added."""
    url = (feed.get("url") or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Feed URL must be http(s)")

    async with aiohttp.ClientSession() as session:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=15)) as resp:
            if resp.status != 200:
                raise RuntimeError(f"Feed HTTP {resp.status}")
            raw = await resp.read()
    if len(raw) > 5 * 1024 * 1024:
        raise ValueError("Feed exceeds 5 MiB limit")

    entries = parse_feed_items(raw)
    try:
        seen: list[str] = json.loads(feed.get("seen_guids_json") or "[]")
    except json.JSONDecodeError:
        seen = []
    seen_set = set(seen)

    inc = (feed.get("include_regex") or "").strip()
    exc = (feed.get("exclude_regex") or "").strip()
    dest = (feed.get("destination") or "").strip()
    options: dict[str, str] = {}
    if dest:
        options["dir"] = validate_download_dir(dest)

    added = 0
    for item in entries:
        guid = item["guid"]
        if guid in seen_set:
            continue
        title = item["title"]
        link = item["link"]
        if inc and not re.search(inc, title, re.IGNORECASE):
            seen_set.add(guid)
            seen.append(guid)
            continue
        if exc and re.search(exc, title, re.IGNORECASE):
            seen_set.add(guid)
            seen.append(guid)
            continue
        await aria2.add_uri([link], options or None)
        seen_set.add(guid)
        seen.append(guid)
        added += 1

    now = datetime.now(timezone.utc).isoformat()
    await execute_query(
        "UPDATE rss_feeds SET last_checked_at = ?, seen_guids_json = ? WHERE id = ?",
        (now, json.dumps(seen[-500:]), feed["id"]),
    )
    return added


async def scan_watch_folder(aria2: Any, folder: str) -> int:
    """Queue .torrent, .magnet, and .uri files from *folder* (inside sandbox roots)."""
    safe_dir = Path(validate_download_dir(folder))
    if not safe_dir.is_dir():
        return 0
    processed_dir = safe_dir / ".processed"
    added = 0
    for entry in sorted(safe_dir.iterdir()):
        if not entry.is_file():
            continue
        lower = entry.name.lower()
        try:
            if lower.endswith(".torrent"):
                b64 = base64.b64encode(entry.read_bytes()).decode("ascii")
                await aria2.add_torrent(b64)
                added += 1
            elif lower.endswith((".magnet", ".uri")):
                uris = [
                    line.strip()
                    for line in entry.read_text(errors="replace").splitlines()
                    if line.strip()
                ]
                for uri in uris:
                    await aria2.add_uri([uri])
                    added += 1
            else:
                continue
            processed_dir.mkdir(exist_ok=True)
            shutil.move(str(entry), str(processed_dir / entry.name))
        except Exception as exc:
            log.warning("watch_folder_item_failed", file=entry.name, error=str(exc))
    return added


async def prune_download_history() -> int:
    """Remove download_history rows older than ``history_retention_days`` (if > 0)."""
    rows = await fetch_all(
        "SELECT value FROM settings WHERE key = 'history_retention_days'"
    )
    days = parse_nonneg_int(rows[0]["value"], default=0) if rows else 0
    if not days or days <= 0:
        return 0
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    await execute_query(
        "DELETE FROM download_history WHERE completed_at IS NOT NULL AND completed_at < ?",
        (cutoff,),
    )
    return days


class AutomationService:
    """Background loop for watch folder, RSS feeds, VPN drop/idle guard, disk guard, and retention."""

    def __init__(self, aria2: Any, vpn_service: Any, ws_manager: Any) -> None:
        self._aria2 = aria2
        self._vpn = vpn_service
        self._ws = ws_manager
        self._task: asyncio.Task[None] | None = None
        self._was_vpn_connected: bool | None = None
        self._idle_ticks = 0
        self._rss_counter = 0

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())
            log.info("automation_service_started")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while True:
            try:
                await self._tick()
            except asyncio.CancelledError:
                return
            except Exception:
                log.error("automation_tick_error", exc_info=True)
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                return

    async def _tick(self) -> None:
        rows = await fetch_all("SELECT key, value FROM settings")
        cfg = {r["key"]: r["value"] for r in rows}

        # 1. Watch folder
        if cfg.get("watch_folder_enabled", "false").lower() == "true":
            folder = (cfg.get("watch_folder_path") or "").strip()
            if folder:
                try:
                    await scan_watch_folder(self._aria2, folder)
                except Exception as exc:
                    log.warning("watch_folder_scan_failed", error=str(exc))

        # 2. Disk-space guard (pause active downloads if below threshold)
        min_free = parse_nonneg_int(cfg.get("disk_guard_min_free_gb"), default=0) or 0
        if min_free > 0:
            ok, free_gb = check_disk_space(cfg.get("download_dir"), min_free)
            if not ok:
                try:
                    stat = await self._aria2.get_global_stat()
                    if stat.get("num_active", 0) > 0:
                        await self._aria2.pause_all()
                        await send_webhook_notification(
                            "Low Disk Space — Downloads Paused",
                            f"Only {free_gb} GB free (threshold {min_free} GB).",
                            event="disk_low",
                        )
                except Exception as exc:
                    log.warning("disk_guard_pause_failed", error=str(exc))

        # 3. VPN drop guard & idle auto-disconnect
        pause_on_drop = cfg.get("pause_on_vpn_drop", "false").lower() == "true"
        auto_disconnect = cfg.get("auto_disconnect_when_idle", "false").lower() == "true"
        if pause_on_drop or auto_disconnect:
            try:
                vpn_status = await self._vpn.get_status()
                connected = vpn_status.connected
                if self._was_vpn_connected is True and not connected:
                    await self._ws.broadcast("vpn:disconnected", {})
                    if pause_on_drop:
                        await self._aria2.pause_all()
                    await send_webhook_notification(
                        "VPN Disconnected",
                        "Downloads were paused automatically." if pause_on_drop else "VPN tunnel dropped.",
                        event="vpn_disconnected",
                    )
                self._was_vpn_connected = connected

                if auto_disconnect and connected:
                    stat = await self._aria2.get_global_stat()
                    if stat.get("num_active", 0) == 0 and stat.get("num_waiting", 0) == 0:
                        self._idle_ticks += 1
                        if self._idle_ticks >= 4:  # ~2 minutes idle
                            await self._vpn.disconnect()
                            self._idle_ticks = 0
                            await send_webhook_notification(
                                "Queue Finished — VPN Disconnected",
                                "No active or queued downloads remain.",
                                event="vpn_idle_disconnect",
                            )
                    else:
                        self._idle_ticks = 0
            except Exception as exc:
                log.warning("vpn_guard_tick_failed", error=str(exc))

        # 4. RSS polling every ~10 minutes (20 ticks x 30s) + history pruning
        self._rss_counter += 1
        if self._rss_counter % 20 == 1:
            feeds = await fetch_all("SELECT * FROM rss_feeds WHERE enabled = 1")
            for feed in feeds:
                try:
                    await poll_single_feed(feed, self._aria2)
                except Exception as exc:
                    log.warning("rss_feed_poll_failed", feed=feed.get("name"), error=str(exc))
            try:
                await prune_download_history()
            except Exception as exc:
                log.warning("history_prune_failed", error=str(exc))
