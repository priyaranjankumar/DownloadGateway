"""Shared helpers for download root sandboxing and integer/concurrency bounds."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.config import settings

MIN_CONCURRENT_DOWNLOADS = 1
MAX_CONCURRENT_DOWNLOADS = 20


def allowed_download_roots() -> list[Path]:
    """Return resolved, deduplicated primary and extra download roots."""
    roots: list[Path] = []
    seen: set[Path] = set()
    for raw in (settings.download_dir, *settings.extra_dirs):
        if not raw:
            continue
        resolved = Path(raw).resolve()
        if resolved not in seen:
            seen.add(resolved)
            roots.append(resolved)
    return roots


def validate_download_dir(raw_dir: str) -> str:
    """Ensure *raw_dir* is an absolute path inside a configured download root."""
    candidate = Path(raw_dir)
    if not candidate.is_absolute():
        raise ValueError("download_dir must be an absolute path")
    resolved = candidate.resolve()
    for root in allowed_download_roots():
        try:
            resolved.relative_to(root)
            return str(resolved)
        except ValueError:
            continue
    raise ValueError("download_dir must be within configured download directories")


def parse_nonneg_int(raw: Any, default: int | None = None) -> int | None:
    """Parse a non-negative integer from settings/RPC strings, else *default*."""
    if raw in (None, ""):
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return default
    return value if value >= 0 else default
