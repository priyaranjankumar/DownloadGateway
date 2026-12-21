"""FastAPI router for managing application settings."""

from __future__ import annotations

import json
from typing import Any
from pydantic import ValidationError
import structlog
from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.config import settings as app_config
from app.schemas.settings import AppSettings
from app.database import execute_query, fetch_all
from app.dependencies import get_current_user
from app.services.bandwidth_scheduler import evaluate_bandwidth_target
from app.services.roots import (
    MAX_CONCURRENT_DOWNLOADS,
    MIN_CONCURRENT_DOWNLOADS,
    parse_nonneg_int,
    validate_download_dir,
)

log = structlog.get_logger(__name__)
router = APIRouter(prefix="/settings", tags=["settings"])

_BW_KEYS = {"bw_day_start", "bw_day_end", "bw_day_limit", "bw_night_limit"}


def _parse_val(val: str, field_type: Any) -> Any:
    """Parse string database value back to target Python type."""
    if val is None:
        return None
    if field_type == bool or field_type == bool | None:
        return val.lower() == "true"
    if field_type == int or field_type == int | None:
        try:
            return int(val)
        except ValueError:
            return None
    return val


@router.get("", response_model=AppSettings)
async def get_settings(
    request: Request,
    username: str = Depends(get_current_user),
) -> AppSettings:
    """Retrieve all current application settings (secrets are never returned)."""
    rows = await fetch_all("SELECT key, value FROM settings")
    settings_dict = {row["key"]: row["value"] for row in rows}

    parsed_settings: dict[str, Any] = {}
    for field_name, field_info in AppSettings.model_fields.items():
        if field_name in (
            "aria2_rpc_secret",
            "aria2_rpc_secret_set",
            "webhook_token",
            "webhook_token_set",
            "media_server_token",
            "media_server_token_set",
        ):
            continue
        val = settings_dict.get(field_name)
        if val is None:
            continue
        parsed_val = _parse_val(val, field_info.annotation)
        if parsed_val is None:
            continue
        try:
            AppSettings.model_validate({field_name: parsed_val})
        except ValidationError as exc:
            log.warning(
                "invalid_persisted_setting_ignored",
                key=field_name,
                error=str(exc),
            )
            continue
        parsed_settings[field_name] = parsed_val

    parsed_settings["aria2_rpc_secret"] = None
    parsed_settings["aria2_rpc_secret_set"] = bool(
        (settings_dict.get("aria2_rpc_secret") or "").strip()
        or app_config.aria2_rpc_secret
    )
    parsed_settings["webhook_token"] = None
    parsed_settings["webhook_token_set"] = bool(
        (settings_dict.get("webhook_token") or "").strip()
    )
    parsed_settings["media_server_token"] = None
    parsed_settings["media_server_token_set"] = bool(
        (settings_dict.get("media_server_token") or "").strip()
    )

    needs_aria2_fallback = any(
        parsed_settings.get(k) in (None, "")
        for k in (
            "max_concurrent_downloads",
            "max_download_speed",
            "max_upload_speed",
            "download_dir",
        )
    )
    if needs_aria2_fallback:
        aria2 = getattr(request.app.state, "aria2", None)
        if aria2 is not None:
            try:
                opts = await aria2.get_global_option()
                if parsed_settings.get("max_concurrent_downloads") is None:
                    raw_limit = opts.get("max-concurrent-downloads")
                    if raw_limit is not None:
                        live_limit = int(raw_limit)
                        if MIN_CONCURRENT_DOWNLOADS <= live_limit <= MAX_CONCURRENT_DOWNLOADS:
                            parsed_settings["max_concurrent_downloads"] = live_limit
                if parsed_settings.get("max_download_speed") is None:
                    raw_dl = opts.get("max-overall-download-limit")
                    if raw_dl is not None:
                        parsed_settings["max_download_speed"] = parse_nonneg_int(raw_dl, default=0)
                if parsed_settings.get("max_upload_speed") is None:
                    raw_ul = opts.get("max-overall-upload-limit")
                    if raw_ul is not None:
                        parsed_settings["max_upload_speed"] = parse_nonneg_int(raw_ul, default=0)
                if not parsed_settings.get("download_dir"):
                    live_dir = opts.get("dir")
                    if live_dir:
                        parsed_settings["download_dir"] = live_dir
            except Exception as exc:
                log.warning("settings_aria2_fallback_failed", error=str(exc))

    return AppSettings(**parsed_settings)


@router.put("", response_model=AppSettings)
async def update_settings(
    req: AppSettings,
    request: Request,
    username: str = Depends(get_current_user),
) -> AppSettings:
    """Update application settings and apply aria2 options atomically in one RPC."""
    update_data = req.model_dump(exclude_unset=True)
    update_data.pop("aria2_rpc_secret_set", None)
    update_data.pop("webhook_token_set", None)
    update_data.pop("media_server_token_set", None)

    if "webhook_token" in update_data:
        raw_wh_token = update_data.pop("webhook_token")
        if isinstance(raw_wh_token, str) and raw_wh_token.strip():
            update_data["webhook_token"] = raw_wh_token.strip()

    if "media_server_token" in update_data:
        raw_ms_token = update_data.pop("media_server_token")
        if isinstance(raw_ms_token, str) and raw_ms_token.strip():
            update_data["media_server_token"] = raw_ms_token.strip()

    # Blank/whitespace/null secret means "keep existing secret".
    new_secret: str | None = None
    if "aria2_rpc_secret" in update_data:
        raw_secret = update_data.pop("aria2_rpc_secret")
        if isinstance(raw_secret, str):
            stripped = raw_secret.strip()
            if stripped:
                new_secret = stripped
                update_data["aria2_rpc_secret"] = stripped

    if "download_dir" in update_data and update_data["download_dir"]:
        try:
            update_data["download_dir"] = validate_download_dir(
                update_data["download_dir"]
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

    rows = await fetch_all("SELECT key, value FROM settings")
    merged = {row["key"]: row["value"] for row in rows}
    for key, val in update_data.items():
        merged[key] = "" if val is None else str(val)

    bw_changed = bool(_BW_KEYS.intersection(update_data)) or (
        "max_download_speed" in update_data
    )
    window_name, target_dl_limit, _ = evaluate_bandwidth_target(merged)

    aria2_options: dict[str, str] = {}
    if update_data.get("max_concurrent_downloads") is not None:
        aria2_options["max-concurrent-downloads"] = str(
            update_data["max_concurrent_downloads"]
        )
    if update_data.get("max_upload_speed") is not None:
        aria2_options["max-overall-upload-limit"] = str(update_data["max_upload_speed"])
    if update_data.get("download_dir"):
        aria2_options["dir"] = update_data["download_dir"]
    if bw_changed:
        aria2_options["max-overall-download-limit"] = str(target_dl_limit)

    aria2 = getattr(request.app.state, "aria2", None)
    bw_scheduler = getattr(request.app.state, "bw_scheduler", None)
    # Apply only non-bandwidth options or all options when aria2 is available;
    # pure bandwidth updates still succeed when no aria2/scheduler exists in tests.
    requires_aria2 = bool(
        set(aria2_options) - {"max-overall-download-limit"}
    ) or (
        "max-overall-download-limit" in aria2_options
        and ("max_download_speed" in update_data or bw_scheduler is not None)
    )
    if aria2_options and requires_aria2:
        if aria2 is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Aria2 client not initialized; could not apply aria2 settings",
            )
        old_secret = aria2.get_secret() if new_secret else None
        if new_secret:
            aria2.set_secret(new_secret)
        try:
            await aria2.change_global_option(aria2_options)
        except Exception as exc:
            if new_secret and old_secret is not None:
                aria2.set_secret(old_secret)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to apply settings to aria2: {exc}",
            )
        if bw_changed and bw_scheduler is not None:
            bw_scheduler.record_applied(window_name, target_dl_limit)
    elif new_secret and aria2 is not None:
        old_secret = aria2.get_secret()
        aria2.set_secret(new_secret)
        try:
            await aria2.get_global_option()
        except Exception as exc:
            aria2.set_secret(old_secret)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to verify new aria2 RPC secret: {exc}",
            )

    for key, val in update_data.items():
        db_val = "" if val is None else str(val)
        await execute_query(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?",
            (key, db_val, db_val),
        )

    return await get_settings(request=request, username=username)
