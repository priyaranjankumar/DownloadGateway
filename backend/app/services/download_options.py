"""Shared validation, normalization, and redaction helpers for download options."""

from __future__ import annotations

import base64
import binascii
from datetime import datetime, timezone
import math
import re
from typing import Any
from urllib.parse import urlsplit

from app.services.roots import validate_download_dir

ALLOWED_CREATE_OPTIONS: frozenset[str] = frozenset(
    {
        "dir",
        "out",
        "header",
        "checksum",
        "split",
        "max-connection-per-server",
        "max-download-limit",
        "max-upload-limit",
        "seed-ratio",
        "seed-time",
        "select-file",
    }
)
TORRENT_DISALLOWED_OPTIONS: frozenset[str] = frozenset(
    {"out", "checksum", "header", "split", "max-connection-per-server"}
)
ALLOWED_UPDATE_OPTIONS: frozenset[str] = frozenset(
    {"select-file", "max-download-limit", "max-upload-limit", "seed-ratio", "seed-time"}
)

FORBIDDEN_HEADERS: frozenset[str] = frozenset(
    {
        "host",
        "content-length",
        "transfer-encoding",
        "connection",
        "keep-alive",
        "te",
        "trailer",
        "upgrade",
        "expect",
    }
)
SENSITIVE_HEADERS: frozenset[str] = frozenset(
    {"authorization", "cookie", "proxy-authorization", "x-api-key"}
)

CHECKSUM_LENGTHS: dict[str, int] = {
    "adler32": 8,
    "md5": 32,
    "sha-1": 40,
    "sha-224": 56,
    "sha-256": 64,
    "sha-384": 96,
    "sha-512": 128,
}

MAX_HEADERS = 20
MAX_HEADER_CHARS = 4096
MAX_TOTAL_HEADER_BYTES = 16384
MAX_OUT_BYTES = 255
MIN_SPLIT = 1
MAX_SPLIT = 64
MIN_CONN_PER_SERVER = 1
MAX_CONN_PER_SERVER = 16
MAX_TORRENT_BYTES = 10 * 1024 * 1024
_MAX_TORRENT_B64_CHARS = ((MAX_TORRENT_BYTES + 2) // 3) * 4

ALLOWED_URI_SCHEMES: frozenset[str] = frozenset({"http", "https", "ftp", "sftp", "magnet"})

_HEADER_NAME_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
_HEX_RE = re.compile(r"^[0-9a-f]+$")
_SPEED_LIMIT_RE = re.compile(r"^(?:0|[1-9][0-9]*[KMkm]?)$")
_SELECT_FILE_RE = re.compile(r"^[0-9]+(?:-[0-9]+)?(?:,[0-9]+(?:-[0-9]+)?)*$")


class TorrentTooLargeError(ValueError):
    """Raised when a base64-encoded .torrent exceeds MAX_TORRENT_BYTES."""


def _has_ctl(text: str) -> bool:
    return any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in text)


def validate_out_filename(raw: Any) -> str:
    """Validate an aria2 ``out`` option as a bare filename inside ``dir``."""
    if not isinstance(raw, str):
        raise ValueError("out option must be a string")
    if not raw or raw != raw.strip():
        raise ValueError("out must not be empty or have leading/trailing spaces")
    if raw in (".", "..") or raw.startswith(".") or raw.endswith("."):
        raise ValueError("out must not be '.'/'..' or start/end with '.'")
    if "/" in raw or "\\" in raw:
        raise ValueError("out must be a bare filename without path separators")
    if _has_ctl(raw):
        raise ValueError("out must not contain control characters")
    if len(raw.encode("utf-8")) > MAX_OUT_BYTES:
        raise ValueError(f"out must not exceed {MAX_OUT_BYTES} UTF-8 bytes")
    return raw


def _parse_header_line(raw: Any) -> tuple[str, str]:
    """Validate a single ``Name: Value`` HTTP header line and return ``(line, lower_name)``."""
    if not isinstance(raw, str):
        raise ValueError("Each header entry must be a string")
    if len(raw) > MAX_HEADER_CHARS:
        raise ValueError(f"Header line exceeds {MAX_HEADER_CHARS} characters")
    if "\r" in raw or "\n" in raw or "\x00" in raw or _has_ctl(raw):
        raise ValueError("Header must not contain CRLF, NUL, or control characters")
    name, sep, value = raw.partition(":")
    if not sep:
        raise ValueError("Each header must be in 'Name: Value' format")
    name = name.strip()
    if not name or not _HEADER_NAME_RE.fullmatch(name):
        raise ValueError(f"Invalid HTTP header name: {name!r}")
    lower_name = name.lower()
    if lower_name in FORBIDDEN_HEADERS:
        raise ValueError(f"Header {name!r} is forbidden")
    return f"{name}: {value.strip()}", lower_name


def _validate_header_list(lines: list[str]) -> list[str]:
    if len(lines) > MAX_HEADERS:
        raise ValueError(f"At most {MAX_HEADERS} headers are allowed")
    cleaned: list[str] = []
    total_bytes = 0
    for item in lines:
        line, _ = _parse_header_line(item)
        total_bytes += len(line.encode("utf-8"))
        if total_bytes > MAX_TOTAL_HEADER_BYTES:
            raise ValueError(f"Total header size exceeds {MAX_TOTAL_HEADER_BYTES} bytes")
        cleaned.append(line)
    return cleaned


def validate_headers(raw: Any) -> str | list[str]:
    """Validate ``header`` option preserving ``str`` vs ``list[str]`` shape."""
    if isinstance(raw, str):
        return _validate_header_list([raw])[0]
    if isinstance(raw, list) and all(isinstance(h, str) for h in raw):
        return _validate_header_list(raw)
    raise ValueError("header option must be a string or list of strings")


def merge_header_options(
    base: str | list[str] | None,
    override: str | list[str] | None,
) -> list[str]:
    """Merge header lists by lowercase header name (override wins, order preserved)."""
    base_list = [base] if isinstance(base, str) else list(base or [])
    override_list = [override] if isinstance(override, str) else list(override or [])

    merged_by_name: dict[str, str] = {}
    ordered_keys: list[str] = []
    for raw in (*base_list, *override_list):
        line, lower_name = _parse_header_line(raw)
        if lower_name not in merged_by_name:
            ordered_keys.append(lower_name)
        merged_by_name[lower_name] = line

    result = [merged_by_name[k] for k in ordered_keys]
    return _validate_header_list(result)


def validate_checksum(raw: Any) -> str:
    """Validate and normalize an aria2 ``checksum`` option (``type=digest``)."""
    if not isinstance(raw, str):
        raise ValueError("checksum option must be a string")
    parts = raw.strip().split("=")
    if len(parts) != 2:
        raise ValueError("checksum must be in 'type=digest' format")
    algo = parts[0].strip().lower()
    digest = parts[1].strip().lower()
    expected_len = CHECKSUM_LENGTHS.get(algo)
    if expected_len is None:
        supported = ", ".join(CHECKSUM_LENGTHS)
        raise ValueError(f"Unsupported checksum type {algo!r} (supported: {supported})")
    if not _HEX_RE.fullmatch(digest) or len(digest) != expected_len:
        raise ValueError(f"{algo} checksum must be exactly {expected_len} hexadecimal characters")
    return f"{algo}={digest}"


def validate_speed_limit(raw: Any, option_name: str = "speed limit") -> str:
    """Validate an aria2 byte-rate string (``0``, integer bytes/s, or ``K``/``M`` suffix)."""
    if not isinstance(raw, str):
        raise ValueError(f"{option_name} must be a string")
    val = raw.strip()
    if not _SPEED_LIMIT_RE.fullmatch(val):
        raise ValueError(
            f"{option_name} must be '0' or a positive integer with optional K/M suffix"
        )
    return val.upper()


def validate_int_range(raw: Any, option_name: str, lo: int, hi: int) -> str:
    """Validate a decimal ASCII integer string within ``[lo, hi]``."""
    if not isinstance(raw, str):
        raise ValueError(f"{option_name} must be a string")
    val = raw.strip()
    if not val or not val.isascii() or not val.isdecimal():
        raise ValueError(f"{option_name} must be an integer between {lo} and {hi}")
    parsed = int(val)
    if not (lo <= parsed <= hi):
        raise ValueError(f"{option_name} must be between {lo} and {hi}")
    return str(parsed)


def validate_seed_ratio(raw: Any) -> str:
    if not isinstance(raw, str):
        raise ValueError("seed-ratio must be a string")
    val = raw.strip()
    try:
        parsed = float(val)
    except ValueError as exc:
        raise ValueError("seed-ratio must be a non-negative number") from exc
    if math.isnan(parsed) or math.isinf(parsed) or parsed < 0:
        raise ValueError("seed-ratio must be a finite non-negative number")
    return val


def validate_seed_time(raw: Any) -> str:
    if not isinstance(raw, str):
        raise ValueError("seed-time must be a string")
    val = raw.strip()
    if not val or not val.isascii() or not val.isdecimal():
        raise ValueError("seed-time must be a non-negative integer")
    return str(int(val))


def validate_select_file(raw: Any) -> str:
    if not isinstance(raw, str):
        raise ValueError("select-file must be a string")
    val = raw.strip()
    if not _SELECT_FILE_RE.fullmatch(val):
        raise ValueError("select-file must be comma-separated indices or ranges (e.g. '1,3-5')")
    for token in val.split(","):
        if "-" in token:
            start_s, end_s = token.split("-", 1)
            start_i, end_i = int(start_s), int(end_s)
            if start_i < 1 or end_i < start_i:
                raise ValueError(f"Invalid select-file range: {token!r}")
        elif int(token) < 1:
            raise ValueError(f"Invalid select-file index: {token!r}")
    return val


def validate_task_options(
    raw_opts: dict[str, Any] | None,
    *,
    is_torrent: bool = False,
) -> dict[str, str | list[str]]:
    """Validate and normalize per-task aria2 options for create/schedule calls."""
    if not raw_opts:
        return {}
    if not isinstance(raw_opts, dict):
        raise ValueError("options must be an object")

    cleaned: dict[str, str | list[str]] = {}
    for key, value in raw_opts.items():
        if key not in ALLOWED_CREATE_OPTIONS:
            raise ValueError(f"Unsupported download option: {key!r}")
        if is_torrent and key in TORRENT_DISALLOWED_OPTIONS:
            raise ValueError(f"Option {key!r} is not supported for BitTorrent downloads")

        if key == "dir":
            if not isinstance(value, str):
                raise ValueError("dir option must be a string path")
            cleaned["dir"] = validate_download_dir(value)
        elif key == "out":
            cleaned["out"] = validate_out_filename(value)
        elif key == "header":
            if isinstance(value, list) and len(value) == 0:
                continue
            cleaned["header"] = validate_headers(value)
        elif key == "checksum":
            cleaned["checksum"] = validate_checksum(value)
        elif key == "split":
            cleaned["split"] = validate_int_range(value, "split", MIN_SPLIT, MAX_SPLIT)
        elif key == "max-connection-per-server":
            cleaned["max-connection-per-server"] = validate_int_range(
                value, "max-connection-per-server", MIN_CONN_PER_SERVER, MAX_CONN_PER_SERVER
            )
        elif key in ("max-download-limit", "max-upload-limit"):
            cleaned[key] = validate_speed_limit(value, key)
        elif key == "seed-ratio":
            cleaned["seed-ratio"] = validate_seed_ratio(value)
        elif key == "seed-time":
            cleaned["seed-time"] = validate_seed_time(value)
        elif key == "select-file":
            cleaned["select-file"] = validate_select_file(value)

    return cleaned


def validate_update_options(raw_opts: dict[str, Any]) -> dict[str, str]:
    """Filter to live-mutable aria2 options (dropping unknown keys) and validate values."""
    cleaned: dict[str, str] = {}
    for key, value in raw_opts.items():
        if key not in ALLOWED_UPDATE_OPTIONS:
            continue
        str_val = str(value)
        if key in ("max-download-limit", "max-upload-limit"):
            cleaned[key] = validate_speed_limit(str_val, key)
        elif key == "seed-ratio":
            cleaned["seed-ratio"] = validate_seed_ratio(str_val)
        elif key == "seed-time":
            cleaned["seed-time"] = validate_seed_time(str_val)
        elif key == "select-file":
            cleaned["select-file"] = validate_select_file(str_val)
    return cleaned


def _redact_header_line(line: str) -> str:
    name, sep, _value = line.partition(":")
    if sep and name.strip().lower() in SENSITIVE_HEADERS:
        return f"{name.strip()}: [REDACTED]"
    return line


def redact_download_options(opts: dict[str, Any]) -> dict[str, Any]:
    """Return a shallow copy of aria2 options with sensitive header values masked."""
    if not opts:
        return {}
    out = dict(opts)
    hdr = out.get("header")
    if isinstance(hdr, list):
        out["header"] = [
            _redact_header_line(item) if isinstance(item, str) else item for item in hdr
        ]
    elif isinstance(hdr, str):
        out["header"] = "\n".join(_redact_header_line(line) for line in hdr.splitlines())
    return out


def validate_uri(raw: Any) -> str:
    """Validate a single download URI against the allowed scheme list."""
    if not isinstance(raw, str):
        raise ValueError("URI must be a string")
    val = raw.strip()
    if not val:
        raise ValueError("URI must not be empty")
    if _has_ctl(val) or any(ch.isspace() for ch in val):
        raise ValueError("URI must not contain whitespace or control characters")
    parsed = urlsplit(val)
    scheme = parsed.scheme.lower()
    if scheme not in ALLOWED_URI_SCHEMES:
        raise ValueError(
            f"Unsupported URI scheme {scheme!r} (allowed: http, https, ftp, sftp, magnet)"
        )
    if scheme == "magnet":
        if not val.lower().startswith("magnet:?"):
            raise ValueError("Invalid magnet URI")
    elif not parsed.netloc:
        raise ValueError("URI must include a hostname")
    return val


def validate_torrent_b64(raw: Any) -> str:
    """Validate base64-encoded ``.torrent`` payload and enforce ``MAX_TORRENT_BYTES``."""
    if not isinstance(raw, str):
        raise ValueError("torrent data must be a base64 string")
    if len(raw) > 2 * MAX_TORRENT_BYTES:
        raise TorrentTooLargeError("Torrent file exceeds 10 MiB limit")
    compact = "".join(raw.split())
    if not compact:
        raise ValueError("torrent data must not be empty")
    if len(compact) > _MAX_TORRENT_B64_CHARS:
        raise TorrentTooLargeError("Torrent file exceeds 10 MiB limit")
    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("torrent data is not valid base64") from exc
    if not decoded:
        raise ValueError("torrent data must not be empty")
    if len(decoded) > MAX_TORRENT_BYTES:
        raise TorrentTooLargeError("Torrent file exceeds 10 MiB limit")
    return compact


def parse_schedule_at_utc(raw: str) -> datetime:
    """Parse a timezone-aware ISO8601 timestamp (including trailing ``Z``) into UTC."""
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("schedule_at must be a non-empty ISO8601 timestamp")
    text = raw.strip()
    if text.endswith(("Z", "z")):
        text = f"{text[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError as exc:
        raise ValueError("schedule_at must be a valid ISO8601 timestamp") from exc
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("schedule_at must include a timezone offset or trailing 'Z'")
    return dt.astimezone(timezone.utc)


def format_schedule_at_utc(dt: datetime) -> str:
    """Format a UTC-aware datetime into fixed-width canonical ISO8601 string."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f+00:00")
