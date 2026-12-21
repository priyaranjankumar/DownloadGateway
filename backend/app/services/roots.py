"""Shared helpers for download root sandboxing and integer/concurrency bounds."""

from __future__ import annotations

from pathlib import Path
import shutil
from typing import Any

from app.config import settings

MIN_CONCURRENT_DOWNLOADS = 1
MAX_CONCURRENT_DOWNLOADS = 20


def check_disk_space(target_dir: str | None, min_free_gb: int) -> tuple[bool, float]:
    """Return ``(has_enough_space, free_gb)`` for *target_dir* (or primary root)."""
    if min_free_gb <= 0:
        return True, -1.0
    check_path = target_dir or settings.download_dir
    try:
        resolved = Path(check_path).resolve()
        while not resolved.exists() and resolved != resolved.parent:
            resolved = resolved.parent
        usage = shutil.disk_usage(str(resolved))
        free_gb = usage.free / (1024**3)
        return free_gb >= min_free_gb, round(free_gb, 2)
    except OSError:
        return True, -1.0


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
