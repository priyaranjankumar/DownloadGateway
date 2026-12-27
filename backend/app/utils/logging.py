"""Structured logging configuration using structlog."""

from __future__ import annotations

from collections.abc import Mapping
import logging
import re
import sys
from typing import Any

import structlog

from app.config import settings

_TOKEN_QUERY_RE = re.compile(
    r"([?&](?:token|access_token|x-plex-token|x-emby-token|api_key)=)[^&\s\"']+",
    re.IGNORECASE,
)
_SENSITIVE_KEYS: frozenset[str] = frozenset(
    {
        "token",
        "access_token",
        "secret",
        "secret_key",
        "password",
        "authorization",
        "cookie",
        "proxy-authorization",
        "api_key",
        "x-api-key",
        "rpc_secret",
        "aria2_rpc_secret",
        "webhook_token",
        "media_server_token",
        "private_key",
        "wg_private_key",
        "x-plex-token",
        "x-emby-token",
    }
)
_MAX_REDACT_DEPTH = 16
_NOISY_POLL_RE = re.compile(
    r'"GET /api/(?:downloads/stats|system|system/badge|vpn|vpn/killswitch|health)(?:\?[^"]*)? HTTP/[^"]+"\s+200\b'
)


def _redact_value(value: Any, seen: set[int], depth: int) -> Any:
    """Recursively mask sensitive keys and URL query tokens without mutating inputs."""
    if isinstance(value, str):
        return _TOKEN_QUERY_RE.sub(r"\1[REDACTED]", value)
    if depth >= _MAX_REDACT_DEPTH:
        return value
    if isinstance(value, Mapping):
        obj_id = id(value)
        if obj_id in seen:
            return "[CIRCULAR]"
        seen.add(obj_id)
        try:
            redacted: dict[Any, Any] = {}
            for key, item in value.items():
                if isinstance(key, str) and key.lower() in _SENSITIVE_KEYS and item is not None:
                    redacted[key] = "[REDACTED]"
                else:
                    redacted[key] = _redact_value(item, seen, depth + 1)
            return redacted
        finally:
            seen.remove(obj_id)
    if isinstance(value, list):
        obj_id = id(value)
        if obj_id in seen:
            return "[CIRCULAR]"
        seen.add(obj_id)
        try:
            return [_redact_value(item, seen, depth + 1) for item in value]
        finally:
            seen.remove(obj_id)
    if type(value) is tuple:
        obj_id = id(value)
        if obj_id in seen:
            return "[CIRCULAR]"
        seen.add(obj_id)
        try:
            return tuple(_redact_value(item, seen, depth + 1) for item in value)
        finally:
            seen.remove(obj_id)
    return value


def redact_query_tokens(
    _logger: object, _method_name: str, event_dict: structlog.types.EventDict
) -> structlog.types.EventDict:
    """Mask bearer/JWT query parameters and sensitive kwargs recursively in logs."""
    seen: set[int] = {id(event_dict)}
    for key in list(event_dict.keys()):
        value = event_dict[key]
        if isinstance(key, str) and key.lower() in _SENSITIVE_KEYS and value is not None:
            event_dict[key] = "[REDACTED]"
        else:
            event_dict[key] = _redact_value(value, seen, 1)
    return event_dict


class QuietPollingFilter(logging.Filter):
    """Drop repetitive HTTP 200 access logs from high-frequency dashboard polling."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
        except Exception:
            return True
        return not _NOISY_POLL_RE.search(msg)


def setup_logging() -> None:
    """Configure structlog + stdlib logging for the application.

    In debug mode a coloured console renderer is used; otherwise output is
    JSON-lines so it can be consumed by log aggregators.
    """
    shared_processors: list[structlog.types.Processor] = [
        structlog.contextvars.merge_contextvars,
        structlog.stdlib.add_log_level,
        structlog.stdlib.add_logger_name,
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.StackInfoRenderer(),
        structlog.processors.UnicodeDecoder(),
        redact_query_tokens,
    ]

    if settings.debug:
        renderer: structlog.types.Processor = structlog.dev.ConsoleRenderer()
    else:
        renderer = structlog.processors.JSONRenderer()

    structlog.configure(
        processors=[
            *shared_processors,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )

    formatter_processors: list[structlog.types.Processor] = [
        structlog.stdlib.ProcessorFormatter.remove_processors_meta,
    ]
    if not settings.debug:
        formatter_processors.append(structlog.processors.format_exc_info)
    formatter_processors.append(renderer)

    formatter = structlog.stdlib.ProcessorFormatter(
        processors=formatter_processors,
        foreign_pre_chain=shared_processors,
    )

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(settings.log_level.upper())

    # Tame chatty uvicorn loggers so they flow through structlog
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uv_logger = logging.getLogger(name)
        uv_logger.handlers.clear()
        uv_logger.filters.clear()
        if name == "uvicorn.access" and not settings.debug:
            uv_logger.addFilter(QuietPollingFilter())
        uv_logger.propagate = True
