"""Structured logging configuration using structlog."""

from __future__ import annotations

import logging
import re
import sys

import structlog

from app.config import settings

_TOKEN_QUERY_RE = re.compile(r"([?&](?:token|access_token)=)[^&\s\"']+", re.IGNORECASE)
_NOISY_POLL_RE = re.compile(
    r'"GET /api/(?:downloads/stats|system|vpn|vpn/killswitch|health)(?:\?[^"]*)? HTTP/[^"]+"\s+200\b'
)


def redact_query_tokens(
    _logger: object, _method_name: str, event_dict: structlog.types.EventDict
) -> structlog.types.EventDict:
    """Mask bearer/JWT query parameters (e.g. WebSocket ``?token=...``) in logs."""
    event = event_dict.get("event")
    if isinstance(event, str):
        event_dict["event"] = _TOKEN_QUERY_RE.sub(r"\1[REDACTED]", event)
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
