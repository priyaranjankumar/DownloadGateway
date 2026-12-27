"""FastAPI router for managing aria2 downloads."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
import shutil
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.schemas.downloads import (
    AddDownloadRequest,
    BatchDownloadRequest,
    BatchDownloadResponse,
    BatchItemResult,
    BulkDownloadRequest,
    BulkDownloadResponse,
    BulkItemResult,
    ClearStoppedRequest,
    ClearStoppedResponse,
    DownloadHistoryItem,
    DownloadInfo,
    GlobalStats,
    MoveRequest,
)
from app.services.aria2 import Aria2Client
from app.services.download_options import (
    TorrentTooLargeError,
    merge_header_options,
    redact_download_options,
    validate_task_options,
    validate_torrent_b64,
    validate_update_options,
    validate_uri,
)
from app.services.rate_limit import SlidingWindowRateLimiter
from app.services.roots import (
    allowed_download_roots,
    check_disk_space,
    parse_nonneg_int,
    validate_download_dir,
)
from app.dependencies import get_current_user, get_aria2_client
from app.database import execute_query, fetch_all, fetch_one


class UpdateDownloadOptionsRequest(BaseModel):
    options: dict[str, str]


router = APIRouter(prefix="/downloads", tags=["downloads"])
batch_limiter = SlidingWindowRateLimiter(max_attempts=15, window_seconds=60)


async def _collect_active_waiting_uris(client: Aria2Client) -> dict[str, dict[str, Any]]:
    """Map primary URI to download status dict across active and waiting tasks."""
    mapping: dict[str, dict[str, Any]] = {}
    for item in await client.tell_active() + await client.tell_waiting(0, 1000):
        uri = item.get("uri")
        if uri and uri not in mapping:
            mapping[uri] = item
    return mapping


async def _check_disk_guard(target_dir: str | None) -> None:
    guard_row = await fetch_one(
        "SELECT value FROM settings WHERE key = 'disk_guard_min_free_gb'"
    )
    min_free_gb = parse_nonneg_int(guard_row["value"], default=0) if guard_row else 0
    if min_free_gb and min_free_gb > 0:
        ok, free_gb = check_disk_space(target_dir, min_free_gb)
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
                detail=f"Insufficient disk space ({free_gb} GB free, minimum {min_free_gb} GB required)",
            )


def _delete_single_entry(
    candidate: Path,
    src_dir: Path,
    roots: list[Path],
    *,
    file_only: bool = False,
) -> bool:
    """Safely delete a file, directory tree, or symlink strictly inside *src_dir*."""
    parent_resolved = candidate.parent.resolve()
    if parent_resolved != src_dir and not parent_resolved.is_relative_to(src_dir):
        return False
    if candidate.is_symlink():
        if candidate not in roots and candidate != src_dir:
            candidate.unlink(missing_ok=True)
            return True
        return False
    try:
        resolved = candidate.resolve()
    except OSError:
        return False
    if resolved == src_dir or resolved in roots or not resolved.is_relative_to(src_dir):
        return False
    if resolved.is_file():
        resolved.unlink(missing_ok=True)
        return True
    if not file_only and resolved.is_dir():
        deleted_any = False
        for dirpath, dirnames, filenames in os.walk(resolved, topdown=False, followlinks=False):
            base = Path(dirpath)
            for fname in filenames:
                fp = base / fname
                try:
                    fp.unlink(missing_ok=True)
                    deleted_any = True
                except OSError:
                    pass
            for dname in dirnames:
                dp = base / dname
                try:
                    if dp.is_symlink():
                        dp.unlink(missing_ok=True)
                        deleted_any = True
                    else:
                        dp.rmdir()
                except OSError:
                    pass
        try:
            resolved.rmdir()
        except OSError:
            pass
        return deleted_any
    return False


def _select_removable_file_paths(files: list[dict[str, Any]]) -> list[str]:
    """Return exact file paths safe to delete for a download."""
    if len(files) <= 1:
        return [str(f["path"]) for f in files if f.get("path")]

    selected_paths: list[str] = []
    for f in files:
        raw_path = f.get("path")
        if not raw_path:
            continue
        is_selected = str(f.get("selected", "true")).lower() == "true"
        try:
            completed_len = int(f.get("completedLength") or 0)
        except (TypeError, ValueError):
            completed_len = 0
        if is_selected or completed_len > 0:
            selected_paths.append(str(raw_path))
    return selected_paths


def _remove_paths_sync(raw_dir: str, file_paths: list[str], is_torrent: bool) -> int:
    """Remove only exact downloaded files (and ``.aria2`` control files) without following symlinks."""
    src_dir = Path(validate_download_dir(raw_dir)).resolve()
    roots = [r.resolve() for r in allowed_download_roots()]
    parents_to_prune: set[Path] = set()
    torrent_top_levels: set[str] = set()
    deleted_count = 0

    for raw_fp in file_paths:
        p = Path(os.path.normpath(raw_fp))
        if not p.is_absolute():
            continue
        if is_torrent:
            try:
                parent_rel = p.parent.resolve().relative_to(src_dir)
                rel = parent_rel / p.name
                if len(rel.parts) >= 2:
                    torrent_top_levels.add(rel.parts[0])
            except (OSError, ValueError):
                pass
        if _delete_single_entry(p, src_dir, roots, file_only=True):
            deleted_count += 1
        if _delete_single_entry(
            Path(os.path.normpath(f"{raw_fp}.aria2")), src_dir, roots, file_only=True
        ):
            deleted_count += 1
        if is_torrent:
            parents_to_prune.add(p.parent)

    if is_torrent and len(torrent_top_levels) == 1:
        top_folder = next(iter(torrent_top_levels))
        if (
            top_folder not in ("", ".", "..")
            and "/" not in top_folder
            and "\\" not in top_folder
        ):
            top_sidecar = Path(os.path.normpath(f"{src_dir / top_folder}.aria2"))
            if _delete_single_entry(top_sidecar, src_dir, roots, file_only=True):
                deleted_count += 1

    for start_parent in sorted(parents_to_prune, key=lambda item: len(item.parts), reverse=True):
        cur = start_parent
        while True:
            try:
                cur_res = cur.resolve()
            except OSError:
                break
            if cur_res == src_dir or cur_res in roots or not cur_res.is_relative_to(src_dir):
                break
            try:
                cur_res.rmdir()
            except OSError:
                break
            cur = cur.parent

    return deleted_count


def _assert_no_escaping_symlinks(folder: Path, src_dir: Path) -> None:
    """Reject any symlink anywhere under *folder* whose target escapes *src_dir*."""
    for dirpath, dirnames, filenames in os.walk(folder, followlinks=False):
        base = Path(dirpath)
        for name in (*dirnames, *filenames):
            entry = base / name
            if entry.is_symlink():
                try:
                    resolved = entry.resolve()
                except OSError as exc:
                    raise PermissionError("Torrent contains unreadable symlink") from exc
                if not resolved.is_relative_to(src_dir):
                    raise PermissionError("Torrent contains symlink escaping download root")


def _move_one_sync(
    raw_dir: str,
    file_paths: list[str],
    dest_dir: Path,
    create_dir: bool,
) -> str:
    """Move a completed download's file(s) safely within/across sandbox roots."""
    src_dir = Path(validate_download_dir(raw_dir)).resolve()
    dest_dir_resolved = Path(validate_download_dir(str(dest_dir))).resolve()
    if dest_dir_resolved.exists() and not dest_dir_resolved.is_dir():
        raise ValueError("Destination path exists and is not a directory")

    unique_paths = list(dict.fromkeys(fp for fp in file_paths if fp))
    if not unique_paths:
        raise FileNotFoundError("Download has no file paths to move")

    validated_entries: list[tuple[Path, Path]] = []
    for raw_fp in unique_paths:
        raw_p = Path(os.path.normpath(raw_fp))
        if not raw_p.is_absolute():
            raise PermissionError("Download file path must be absolute")
        parent_res = raw_p.parent.resolve()
        if parent_res != src_dir and not parent_res.is_relative_to(src_dir):
            raise PermissionError("Source file is outside download directory")
        if raw_p.is_symlink():
            if not raw_p.resolve().is_relative_to(src_dir):
                raise PermissionError("Source contains symlink escaping download root")
        elif not raw_p.resolve().is_relative_to(src_dir) or raw_p.resolve() == src_dir:
            raise PermissionError("Source file is outside download directory")
        if not raw_p.exists() and not raw_p.is_symlink():
            raise FileNotFoundError(
                "Source file not found (may have already been moved or auto-routed)"
            )
        rel = parent_res.relative_to(src_dir) / raw_p.name
        validated_entries.append((raw_p, rel))

    if len(validated_entries) == 1:
        src_path, _rel = validated_entries[0]
        target = dest_dir_resolved / src_path.name
        if target.resolve() == src_path.resolve():
            return str(target)
        if target.exists() or target.is_symlink():
            raise FileExistsError("Destination already exists")
        if create_dir:
            dest_dir_resolved.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src_path), str(target))
        return str(target)

    top_levels = {rel.parts[0] for _p, rel in validated_entries if len(rel.parts) >= 2}
    if len(top_levels) == 1 and all(len(rel.parts) >= 2 for _p, rel in validated_entries):
        top = next(iter(top_levels))
        folder = src_dir / top
        if folder.is_symlink() and not folder.resolve().is_relative_to(src_dir):
            raise PermissionError("Torrent contains symlink escaping download root")
        _assert_no_escaping_symlinks(folder, src_dir)
        folder_res = folder.resolve()
        if dest_dir_resolved == folder_res or dest_dir_resolved.is_relative_to(folder_res):
            raise ValueError("Cannot move directory into itself")
        target = dest_dir_resolved / folder.name
        if target.resolve() == folder_res:
            return str(target)
        if target.exists() or target.is_symlink():
            raise FileExistsError("Destination already exists")
        if create_dir:
            dest_dir_resolved.mkdir(parents=True, exist_ok=True)
        shutil.move(str(folder), str(target))
        return str(target)

    # Flat multi-file download without a single wrapper directory: pre-check all targets.
    plan: list[tuple[Path, Path]] = []
    for src_path, rel in validated_entries:
        target = dest_dir_resolved / rel
        if not target.resolve().is_relative_to(dest_dir_resolved):
            raise PermissionError("Destination path escapes target directory")
        if target.resolve() == src_path.resolve():
            continue
        if target.exists() or target.is_symlink():
            raise FileExistsError(f"Destination already exists: {rel}")
        plan.append((src_path, target))

    if plan and create_dir:
        dest_dir_resolved.mkdir(parents=True, exist_ok=True)
    for src_path, target in plan:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src_path), str(target))
    return str(dest_dir_resolved)


async def _remove_one_download(
    client: Aria2Client,
    gid: str,
    *,
    delete_files: bool = False,
) -> tuple[str, int]:
    """Remove a single download from aria2 and optionally delete its sandboxed files."""
    raw_dir: str | None = None
    file_paths: list[str] = []
    is_torrent = False

    info: dict[str, Any] | None = None
    try:
        info = await client.tell_status(gid)
    except Exception:
        info = None

    was_live = info is not None and info["status"] in ("active", "waiting", "paused")

    if delete_files and info is not None:
        raw_dir = info.get("dir")
        is_torrent = bool(info.get("is_torrent"))
        try:
            files = await client.get_files(gid)
            file_paths = _select_removable_file_paths(files)
        except Exception:
            file_paths = []

    try:
        if info is None:
            raise RuntimeError("status unavailable")
        if was_live:
            await client.remove(gid)
        else:
            await client.remove_download_result(gid)
    except Exception:
        removed = False
        try:
            await client.remove_download_result(gid)
            removed = True
        except Exception:
            pass
        if not removed:
            await client.force_remove(gid)

    post_info: dict[str, Any] | None = None
    if delete_files and was_live:
        for attempt in range(10):
            try:
                post_info = await client.tell_status(gid)
            except Exception:
                post_info = None
                break
            if post_info.get("status") not in ("active", "waiting", "paused"):
                break
            if attempt == 4:
                try:
                    await client.force_remove(gid)
                except Exception:
                    pass
            await asyncio.sleep(0.05)

        if not file_paths:
            try:
                files = await client.get_files(gid)
                file_paths = _select_removable_file_paths(files)
            except Exception:
                file_paths = []

    deleted_count = 0
    if delete_files and raw_dir and file_paths:
        deleted_count = await asyncio.to_thread(_remove_paths_sync, raw_dir, file_paths, is_torrent)

    if (
        delete_files
        and was_live
        and post_info is not None
        and post_info.get("status") in ("complete", "error", "removed")
    ):
        try:
            await client.remove_download_result(gid)
        except Exception:
            pass

    return "removed", deleted_count

@router.get("", response_model=list[DownloadInfo])
async def list_downloads(
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> list[DownloadInfo]:
    """List all downloads (active, waiting, and stopped)."""
    try:
        active = await client.tell_active()
        waiting = await client.tell_waiting(0, 1000)
        stopped = await client.tell_stopped(0, 1000)
        
        # Combine all items
        downloads = []
        for d in active:
            downloads.append(DownloadInfo(**d))
        for d in waiting:
            downloads.append(DownloadInfo(**d))
        for d in stopped:
            downloads.append(DownloadInfo(**d))
            
        return downloads
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to query aria2: {e}",
        )

@router.get("/active", response_model=list[DownloadInfo])
async def list_active_downloads(
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> list[DownloadInfo]:
    """List active downloads only."""
    try:
        active = await client.tell_active()
        return [DownloadInfo(**d) for d in active]
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to query aria2: {e}",
        )

@router.get("/stats", response_model=GlobalStats)
async def get_global_stats(
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> GlobalStats:
    """Get aggregate download speeds and counts."""
    try:
        stats = await client.get_global_stat()
        return GlobalStats(**stats)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get global stats: {e}",
        )

@router.get("/history", response_model=list[DownloadHistoryItem])
async def get_download_history(
    limit: int = Query(500, ge=1, le=5000),
    offset: int = Query(0, ge=0),
    search: str | None = Query(None),
    status_filter: str | None = Query(None, alias="status"),
    username: str = Depends(get_current_user),
) -> list[DownloadHistoryItem]:
    """Retrieve completed/failed download history records from database."""
    clauses: list[str] = []
    params: list[Any] = []
    if search and search.strip():
        clauses.append("(name LIKE ? OR uri LIKE ?)")
        like = f"%{search.strip()}%"
        params.extend([like, like])
    if status_filter and status_filter.strip():
        clauses.append("status = ?")
        params.append(status_filter.strip())
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.extend([limit, offset])
    rows = await fetch_all(
        "SELECT id, gid, COALESCE(name, '') AS name, size, COALESCE(status, '') AS status, "
        f"download_speed, COALESCE(completed_at, '') AS completed_at, uri FROM download_history {where} "
        "ORDER BY id DESC LIMIT ? OFFSET ?",
        tuple(params),
    )
    return [DownloadHistoryItem(**row) for row in rows]


@router.get("/analytics")
async def get_download_analytics(
    days: int = Query(14, ge=1, le=90),
    username: str = Depends(get_current_user),
) -> dict[str, Any]:
    """Return aggregate download stats and per-day volume from history."""
    rows = await fetch_all(
        "SELECT size, status, completed_at FROM download_history ORDER BY id DESC LIMIT 5000"
    )
    total_bytes = 0
    completed = 0
    failed = 0
    daily: dict[str, int] = {}
    for row in rows:
        st = (row.get("status") or "").lower()
        sz = int(row.get("size") or 0)
        if st == "complete":
            completed += 1
            total_bytes += sz
            ts = (row.get("completed_at") or "")[:10]
            if ts:
                daily[ts] = daily.get(ts, 0) + sz
        elif st == "error":
            failed += 1
    series = [{"date": k, "bytes": daily[k]} for k in sorted(daily)[-days:]]
    return {
        "total_bytes": total_bytes,
        "completed_count": completed,
        "failed_count": failed,
        "daily": series,
    }


@router.get("/check-duplicate")
async def check_duplicate_download(
    uri: str | None = Query(None),
    info_hash: str | None = Query(None),
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, Any]:
    """Check whether *uri* or *info_hash* already exists in queue or history."""
    if uri and uri.strip():
        needle = uri.strip()
        active_waiting = await _collect_active_waiting_uris(client)
        queued = active_waiting.get(needle)
        if queued is not None:
            return {
                "duplicate": True,
                "source": "queue",
                "name": queued.get("name") or needle,
                "gid": queued.get("gid"),
                "status": queued.get("status"),
            }
        row = await fetch_one(
            "SELECT name, status FROM download_history WHERE uri = ? ORDER BY id DESC LIMIT 1",
            (needle,),
        )
        if row:
            return {"duplicate": True, "source": "history", "name": row["name"] or needle}
    if info_hash and info_hash.strip():
        target = info_hash.strip().lower()
        for item in await client.tell_active() + await client.tell_waiting(0, 1000):
            if (item.get("info_hash") or "").lower() == target:
                return {"duplicate": True, "source": "queue", "name": item.get("name") or target}
    return {"duplicate": False, "source": None, "name": None}


@router.post("/history/{history_id}/retry", response_model=dict[str, str], status_code=status.HTTP_201_CREATED)
async def retry_history_item(
    history_id: int,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    row = await fetch_one("SELECT uri FROM download_history WHERE id = ?", (history_id,))
    if not row or not row.get("uri"):
        raise HTTPException(status_code=404, detail="Retryable URI not found for this history item")
    gid = await client.add_uri([row["uri"]])
    return {"gid": gid}


@router.delete("/history/{history_id}")
async def delete_history_item(
    history_id: int,
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    await execute_query("DELETE FROM download_history WHERE id = ?", (history_id,))
    return {"status": "deleted", "id": str(history_id)}


@router.delete("/history")
async def clear_download_history(
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    await execute_query("DELETE FROM download_history")
    return {"status": "cleared"}


@router.post("/batch", response_model=BatchDownloadResponse)
async def batch_add_downloads(
    req: BatchDownloadRequest,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> BatchDownloadResponse:
    """Queue multiple downloads in a single rate-limited request."""
    allowed, retry_after = batch_limiter.check(username)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many batch download requests; try again later",
            headers={"Retry-After": str(retry_after)},
        )

    if len(req.items) > 1 and req.options:
        if "out" in req.options:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Shared 'out' option is not allowed when adding multiple items",
            )
        if "checksum" in req.options:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Shared 'checksum' option is not allowed when adding multiple items",
            )

    try:
        shared_opts = validate_task_options(req.options, is_torrent=False)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    shared_dir = shared_opts.get("dir") if isinstance(shared_opts.get("dir"), str) else None
    await _check_disk_guard(shared_dir)

    existing_uris: set[str] = set()
    if req.skip_duplicates:
        existing_uris = set((await _collect_active_waiting_uris(client)).keys())

    results: list[BatchItemResult] = []
    succeeded = 0
    skipped = 0
    failed = 0

    for idx, item in enumerate(req.items):
        raw_first = item.uris[0] if item.uris else ""
        try:
            item_uris = [validate_uri(u) for u in item.uris]
        except ValueError as exc:
            failed += 1
            results.append(BatchItemResult(index=idx, uri=raw_first, ok=False, error=str(exc)))
            continue

        if req.skip_duplicates and any(u in existing_uris for u in item_uris):
            skipped += 1
            results.append(BatchItemResult(index=idx, uri=item_uris[0], ok=True, skipped=True))
            continue

        try:
            item_opts = validate_task_options(item.options, is_torrent=False)
            merged_opts: dict[str, str | list[str]] = {**shared_opts, **item_opts}
            if "header" in shared_opts and "header" in item_opts:
                merged_opts["header"] = merge_header_options(
                    shared_opts["header"], item_opts["header"]
                )
        except ValueError as exc:
            failed += 1
            results.append(BatchItemResult(index=idx, uri=item_uris[0], ok=False, error=str(exc)))
            continue

        item_dir = item_opts.get("dir") if isinstance(item_opts.get("dir"), str) else None
        if item_dir and item_dir != shared_dir:
            try:
                await _check_disk_guard(item_dir)
            except HTTPException as exc:
                failed += 1
                results.append(
                    BatchItemResult(index=idx, uri=item_uris[0], ok=False, error=str(exc.detail))
                )
                continue

        try:
            gid = await client.add_uri(item_uris, merged_opts)
            succeeded += 1
            if req.skip_duplicates:
                existing_uris.update(item_uris)
            results.append(BatchItemResult(index=idx, uri=item_uris[0], ok=True, gid=gid))
        except Exception as exc:
            failed += 1
            results.append(BatchItemResult(index=idx, uri=item_uris[0], ok=False, error=str(exc)))

    return BatchDownloadResponse(
        total=len(req.items),
        succeeded=succeeded,
        skipped=skipped,
        failed=failed,
        results=results,
    )


@router.post("/bulk", response_model=BulkDownloadResponse)
async def bulk_download_action(
    req: BulkDownloadRequest,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> BulkDownloadResponse:
    """Apply pause, resume, remove, or move-to-directory across multiple GIDs."""
    dest_dir: Path | None = None
    if req.action == "move":
        if not req.dir or not req.dir.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="dir is required for bulk move",
            )
        try:
            dest_dir = Path(validate_download_dir(req.dir)).resolve()
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        if dest_dir.exists() and not dest_dir.is_dir():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Destination path exists and is not a directory",
            )

    results: list[BulkItemResult] = []
    succeeded = 0
    failed = 0

    for gid in req.gids:
        try:
            if req.action == "pause":
                await client.pause(gid)
                succeeded += 1
                results.append(BulkItemResult(gid=gid, ok=True, status="paused"))
            elif req.action == "resume":
                await client.unpause(gid)
                succeeded += 1
                results.append(BulkItemResult(gid=gid, ok=True, status="active"))
            elif req.action == "remove":
                st, _deleted_files = await _remove_one_download(
                    client, gid, delete_files=req.delete_files
                )
                succeeded += 1
                results.append(BulkItemResult(gid=gid, ok=True, status=st))
            else:
                assert dest_dir is not None
                info = await client.tell_status(gid)
                item_status = info.get("status", "")
                if item_status != "complete":
                    raise ValueError(
                        f"Cannot move download in '{item_status}' state; only completed non-seeding downloads can be moved"
                    )
                raw_dir = info.get("dir")
                if not raw_dir:
                    raise ValueError("Download has no directory metadata")
                files = await client.get_files(gid)
                file_paths = [str(f["path"]) for f in files if f.get("path")]
                moved_to = await asyncio.to_thread(
                    _move_one_sync, raw_dir, file_paths, dest_dir, req.create_dir
                )
                succeeded += 1
                results.append(
                    BulkItemResult(gid=gid, ok=True, status="complete", moved_to=moved_to)
                )
        except Exception as exc:
            failed += 1
            results.append(BulkItemResult(gid=gid, ok=False, error=str(exc)))

    return BulkDownloadResponse(
        action=req.action,
        total=len(req.gids),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


@router.post("/stopped/clear", response_model=ClearStoppedResponse)
async def clear_stopped_downloads(
    req: ClearStoppedRequest | None = None,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> ClearStoppedResponse:
    """Clear entries from aria2's stopped result list without touching disk files or history."""
    body = req or ClearStoppedRequest()
    all_statuses = {"complete", "error", "removed"}
    if body.statuses is not None and len(body.statuses) == 0:
        return ClearStoppedResponse(cleared=0, failed=0, mode="selective")
    target_statuses = set(body.statuses) if body.statuses is not None else all_statuses

    if target_statuses == all_statuses:
        num_stopped = 0
        try:
            stat = await client.get_global_stat()
            num_stopped = int(stat.get("num_stopped", 0))
        except Exception:
            num_stopped = 0
        try:
            await client.purge_download_result()
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to clear stopped downloads: {exc}",
            )
        return ClearStoppedResponse(cleared=num_stopped, failed=0, mode="purge")

    try:
        stat = await client.get_global_stat()
        total_stopped = int(stat.get("num_stopped", 0))
    except Exception:
        total_stopped = 0

    snapshot: list[dict[str, Any]] = []
    offset = 0
    page_size = 1000
    while True:
        try:
            page = await client.tell_stopped(offset, page_size)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to list stopped downloads: {exc}",
            )
        if not page:
            break
        snapshot.extend(page)
        offset += len(page)
        if len(page) < page_size:
            break
        if total_stopped > 0 and offset >= total_stopped:
            break

    target_gids = [
        item["gid"]
        for item in snapshot
        if item.get("gid") and item.get("status") in target_statuses
    ]
    cleared = 0
    failed = 0
    for gid in target_gids:
        try:
            await client.remove_download_result(gid)
            cleared += 1
        except Exception:
            failed += 1
    return ClearStoppedResponse(cleared=cleared, failed=failed, mode="selective")


@router.get("/{gid}/detail")
async def get_download_detail(
    gid: str,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, Any]:
    """Return full download status, files (for selective BT), peers, and options."""
    try:
        info = await client.tell_status(gid)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Download {gid} not found: {exc}")
    files = []
    peers = []
    options = {}
    try:
        files = await client.get_files(gid)
    except Exception:
        pass
    try:
        if info.get("is_torrent"):
            peers = await client.get_peers(gid)
    except Exception:
        pass
    try:
        options = redact_download_options(await client.get_option(gid))
    except Exception:
        pass
    return {"status": info, "files": files, "peers": peers, "options": options}


@router.post("/{gid}/options")
async def update_download_options(
    gid: str,
    req: UpdateDownloadOptionsRequest,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    """Update per-download aria2 options (e.g. select-file, max-download-limit)."""
    try:
        filtered = validate_update_options(req.options)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not filtered:
        raise HTTPException(status_code=400, detail="No supported per-download options provided")
    try:
        await client.change_option(gid, filtered)
        return {"status": "updated", "gid": gid}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to update options: {exc}")

@router.get("/{gid}", response_model=DownloadInfo)
async def get_download_status(
    gid: str,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> DownloadInfo:
    """Retrieve details for a specific download."""
    try:
        d = await client.tell_status(gid)
        return DownloadInfo(**d)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Download {gid} not found in aria2: {e}",
        )

@router.post("", response_model=dict[str, str], status_code=status.HTTP_201_CREATED)
async def add_download(
    req: AddDownloadRequest,
    reject_duplicates: bool = Query(False),
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    """Add a new download from URIs, magnet, or base64 torrent upload."""
    if not req.torrent and not req.uris:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Must provide either uris or torrent data",
        )
    if req.torrent and req.uris:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either uris or torrent data, not both",
        )

    is_torrent = bool(req.torrent)
    torrent_b64: str | None = None
    uris: list[str] = []
    try:
        if is_torrent:
            torrent_b64 = validate_torrent_b64(req.torrent)
        else:
            uris = [validate_uri(u) for u in (req.uris or [])]
            if not uris:
                raise ValueError("Must provide at least one URI")
        opts = validate_task_options(req.options, is_torrent=is_torrent)
    except TorrentTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )

    target_dir = opts.get("dir") if isinstance(opts.get("dir"), str) else None
    await _check_disk_guard(target_dir)

    if reject_duplicates and uris:
        try:
            active_waiting = await _collect_active_waiting_uris(client)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to check duplicate downloads: {exc}",
            )
        for uri in uris:
            dup = active_waiting.get(uri)
            if dup is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Duplicate download already in queue: {dup.get('name') or uri}",
                )

    try:
        if torrent_b64 is not None:
            gid = await client.add_torrent(torrent_b64, opts)
            return {"gid": gid}
        gid = await client.add_uri(uris, opts)
        return {"gid": gid}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to add download: {e}",
        )

@router.post("/{gid}/pause")
async def pause_download(
    gid: str,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Pause a running download."""
    try:
        await client.pause(gid)
        return {"status": "paused", "gid": gid}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to pause download: {e}",
        )

@router.post("/{gid}/resume")
async def resume_download(
    gid: str,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Resume a paused download."""
    try:
        await client.unpause(gid)
        return {"status": "active", "gid": gid}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to resume download: {e}",
        )

@router.delete("/{gid}")
async def remove_download(
    gid: str,
    delete_files: bool = Query(False),
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Remove a download. Stops active downloads first; optionally deletes files."""
    try:
        _st, deleted_files = await _remove_one_download(client, gid, delete_files=delete_files)
        return {"status": "removed", "gid": gid, "deleted_files": deleted_files}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to remove download: {e}",
        )

@router.post("/{gid}/move")
async def move_download_position(
    gid: str,
    req: MoveRequest,
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Reposition download queue priority index."""
    if gid != req.gid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="GID mismatch",
        )
    try:
        new_pos = await client.change_position(gid, req.position, req.how)
        return {"gid": gid, "position": new_pos}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to change download position: {e}",
        )

@router.post("/pause-all")
async def pause_all_downloads(
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Pause all active downloads."""
    try:
        await client.pause_all()
        return {"detail": "All downloads paused"}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to pause all: {e}",
        )

@router.post("/resume-all")
async def resume_all_downloads(
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Resume all paused downloads."""
    try:
        await client.unpause_all()
        return {"detail": "All downloads resumed"}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to resume all: {e}",
        )
