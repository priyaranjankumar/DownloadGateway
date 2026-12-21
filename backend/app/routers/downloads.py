"""FastAPI router for managing aria2 downloads."""

from __future__ import annotations

from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.schemas.downloads import (
    DownloadInfo,
    AddDownloadRequest,
    GlobalStats,
    MoveRequest,
    DownloadHistoryItem,
)
from app.services.aria2 import Aria2Client
from app.services.roots import check_disk_space, parse_nonneg_int, validate_download_dir
from app.dependencies import get_current_user, get_aria2_client
from app.database import execute_query, fetch_all, fetch_one


class UpdateDownloadOptionsRequest(BaseModel):
    options: dict[str, str]

router = APIRouter(prefix="/downloads", tags=["downloads"])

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
        options = await client.get_option(gid)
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
    allowed = {"select-file", "max-download-limit", "max-upload-limit", "seed-ratio", "seed-time", "out"}
    filtered = {k: str(v) for k, v in req.options.items() if k in allowed}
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
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    """Add a new download from URIs, magnet, or base64 torrent upload."""
    opts = dict(req.options or {})
    if opts.get("dir"):
        if not isinstance(opts["dir"], str):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="dir option must be a string path",
            )
        try:
            opts["dir"] = validate_download_dir(opts["dir"])
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )
    if "header" in opts:
        hdr = opts["header"]
        if not (isinstance(hdr, str) or (isinstance(hdr, list) and all(isinstance(h, str) for h in hdr))):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="header option must be a string or list of strings",
            )
    if not req.torrent and not req.uris:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Must provide either uris or torrent data",
        )
    guard_row = await fetch_one(
        "SELECT value FROM settings WHERE key = 'disk_guard_min_free_gb'"
    )
    min_free_gb = parse_nonneg_int(guard_row["value"], default=0) if guard_row else 0
    if min_free_gb and min_free_gb > 0:
        ok, free_gb = check_disk_space(opts.get("dir"), min_free_gb)
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
                detail=f"Insufficient disk space ({free_gb} GB free, minimum {min_free_gb} GB required)",
            )
    try:
        if req.torrent:
            gid = await client.add_torrent(req.torrent, opts)
            return {"gid": gid}
        gid = await client.add_uri(req.uris or [], opts)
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
    client: Aria2Client = Depends(get_aria2_client),
    username: str = Depends(get_current_user),
):
    """Remove a download. Stops active downloads first."""
    try:
        # Check status first to decide which remove to call
        d = await client.tell_status(gid)
        if d["status"] in ("active", "waiting", "paused"):
            await client.remove(gid)
        else:
            # completed/error/removed — clear from aria2's stopped list
            await client.remove_download_result(gid)
        return {"status": "removed", "gid": gid}
    except Exception:
        # Fallback: try both removal methods
        try:
            await client.remove_download_result(gid)
            return {"status": "removed", "gid": gid}
        except Exception:
            pass
        try:
            await client.force_remove(gid)
            return {"status": "removed", "gid": gid}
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
