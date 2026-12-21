"""SQLite database layer (aiosqlite, no ORM)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import aiosqlite
import structlog

from app.config import settings

log = structlog.get_logger(__name__)

_db_path: str = ""


def _resolve_db_path() -> str:
    """Return the absolute database file path, creating parent dirs."""
    global _db_path
    if _db_path:
        return _db_path
    p = Path(settings.database_path)
    if not p.is_absolute():
        p = Path(os.getcwd()) / p
    p.parent.mkdir(parents=True, exist_ok=True)
    _db_path = str(p)
    return _db_path


async def get_db() -> aiosqlite.Connection:
    """Open a new connection.  Callers are responsible for closing it."""
    db = await aiosqlite.connect(_resolve_db_path())
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA journal_mode=WAL")
    await db.execute("PRAGMA foreign_keys=ON")
    return db


async def init_db() -> None:
    """Create tables if they do not exist."""
    db = await get_db()
    try:
        await db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                username        TEXT    UNIQUE NOT NULL,
                hashed_password TEXT    NOT NULL,
                created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS download_history (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                gid             TEXT    NOT NULL,
                name            TEXT,
                size            INTEGER DEFAULT 0,
                status          TEXT,
                download_speed  INTEGER DEFAULT 0,
                completed_at    TEXT,
                uri             TEXT
            );

            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value TEXT
            );

            CREATE TABLE IF NOT EXISTS scheduled_downloads (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                uris            TEXT    NOT NULL,
                torrent_b64     TEXT,
                options         TEXT,
                schedule_at     TEXT    NOT NULL,
                status          TEXT    NOT NULL DEFAULT 'pending',
                created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                dispatched_at   TEXT,
                error_message   TEXT
            );

            CREATE TABLE IF NOT EXISTS api_tokens (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                jti             TEXT    UNIQUE NOT NULL,
                label           TEXT    NOT NULL DEFAULT 'Extension',
                token_hash      TEXT    NOT NULL,
                created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
                expires_at      TEXT,
                last_used_at    TEXT,
                revoked_at      TEXT
            );

            CREATE TABLE IF NOT EXISTS routing_rules (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                name            TEXT    NOT NULL,
                pattern         TEXT    NOT NULL,
                match_type      TEXT    NOT NULL DEFAULT 'extension',
                destination     TEXT    NOT NULL,
                auto_extract    INTEGER NOT NULL DEFAULT 0,
                delete_archive  INTEGER NOT NULL DEFAULT 0,
                enabled         INTEGER NOT NULL DEFAULT 1,
                priority        INTEGER NOT NULL DEFAULT 100
            );

            CREATE TABLE IF NOT EXISTS rss_feeds (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                name            TEXT    NOT NULL,
                url             TEXT    NOT NULL,
                include_regex   TEXT,
                exclude_regex   TEXT,
                destination     TEXT,
                enabled         INTEGER NOT NULL DEFAULT 1,
                last_checked_at TEXT,
                seen_guids_json TEXT    NOT NULL DEFAULT '[]'
            );

            CREATE INDEX IF NOT EXISTS idx_download_history_completed_at
                ON download_history(completed_at DESC);
            CREATE INDEX IF NOT EXISTS idx_download_history_status
                ON download_history(status);
            CREATE INDEX IF NOT EXISTS idx_scheduled_downloads_status_at
                ON scheduled_downloads(status, schedule_at);
            CREATE INDEX IF NOT EXISTS idx_api_tokens_jti
                ON api_tokens(jti);
            """
        )
        await db.commit()
        log.info("database_initialised", path=_resolve_db_path())
    finally:
        await db.close()


async def execute_query(sql: str, params: tuple[Any, ...] = ()) -> int:
    """Execute a write query and return ``lastrowid``."""
    db = await get_db()
    try:
        cursor = await db.execute(sql, params)
        await db.commit()
        return cursor.lastrowid  # type: ignore[return-value]
    finally:
        await db.close()


async def fetch_one(sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
    """Return a single row as a dict, or ``None``."""
    db = await get_db()
    try:
        cursor = await db.execute(sql, params)
        row = await cursor.fetchone()
        if row is None:
            return None
        return dict(row)
    finally:
        await db.close()


async def fetch_all(sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    """Return all matching rows as a list of dicts."""
    db = await get_db()
    try:
        cursor = await db.execute(sql, params)
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]
    finally:
        await db.close()
