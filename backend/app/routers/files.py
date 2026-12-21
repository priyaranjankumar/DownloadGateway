"""FastAPI router for sandboxed file operations."""

from __future__ import annotations

import mimetypes
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.schemas.files import (
    FileEntry,
    RenameRequest,
    MoveFileRequest,
    CreateDirRequest,
    DirGroup,
)
from app.services.files import FileService
from app.dependencies import get_current_user

router = APIRouter(prefix="/files", tags=["files"])

# Instantiate the service
file_service = FileService()

_SAFE_INLINE_PREFIXES = ("video/", "audio/", "image/png", "image/jpeg", "image/webp", "image/gif", "text/plain", "application/pdf")
_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


class ExtractRequest(BaseModel):
    path: str
    root: str | None = None
    delete_after: bool = False


def _iter_file_range(file_path: Path, start: int, end: int, chunk_size: int = 64 * 1024):
    with open(file_path, "rb") as fh:
        fh.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            data = fh.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


@router.get("/download")
def download_file(
    request: Request,
    path: str = Query(..., description="Relative file path under sandbox root"),
    root: str | None = Query(None, description="Configured root path"),
    inline: bool = Query(False, description="Allow inline preview for safe media/text types"),
    username: str = Depends(get_current_user),
):
    """Stream a file from the sandbox with HTTP Range support."""
    try:
        file_path, _ = file_service.resolve_file(path, root=root)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))

    file_size = file_path.stat().st_size
    mime, _ = mimetypes.guess_type(file_path.name)
    content_type = mime or "application/octet-stream"
    allow_inline = inline and any(content_type.startswith(p) for p in _SAFE_INLINE_PREFIXES)
    disposition = "inline" if allow_inline else "attachment"
    safe_name = file_path.name.replace('"', "").replace("\r", "").replace("\n", "")
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": f'{disposition}; filename="{safe_name}"',
        "X-Content-Type-Options": "nosniff",
    }

    range_header = request.headers.get("range")
    if range_header and file_size > 0:
        match = _RANGE_RE.match(range_header.strip())
        if not match:
            raise HTTPException(status_code=416, detail="Invalid Range header")
        raw_start, raw_end = match.groups()
        if raw_start == "" and raw_end == "":
            raise HTTPException(status_code=416, detail="Invalid Range header")
        if raw_start == "":
            length = int(raw_end)
            start = max(0, file_size - length)
            end = file_size - 1
        else:
            start = int(raw_start)
            end = int(raw_end) if raw_end else file_size - 1
        if start >= file_size or start > end:
            raise HTTPException(
                status_code=416,
                detail="Range not satisfiable",
                headers={"Content-Range": f"bytes */{file_size}"},
            )
        end = min(end, file_size - 1)
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
        headers["Content-Length"] = str(end - start + 1)
        return StreamingResponse(
            _iter_file_range(file_path, start, end),
            status_code=206,
            media_type=content_type,
            headers=headers,
        )

    headers["Content-Length"] = str(file_size)
    return StreamingResponse(
        _iter_file_range(file_path, 0, file_size - 1) if file_size > 0 else iter(()),
        media_type=content_type,
        headers=headers,
    )


@router.get("/sizes")
def get_directory_sizes(
    path: str = Query("", description="Relative path under sandbox root"),
    root: str | None = Query(None, description="Configured root path"),
    limit: int = Query(20, ge=1, le=100),
    username: str = Depends(get_current_user),
) -> list[dict[str, object]]:
    """Return largest entries under a directory for storage analysis."""
    try:
        return file_service.get_sizes(path, root=root, limit=limit)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))


@router.post("/extract", response_model=FileEntry)
def extract_archive(
    req: ExtractRequest,
    username: str = Depends(get_current_user),
) -> FileEntry:
    """Safely extract a zip/tar archive inside a configured sandbox root."""
    try:
        return file_service.extract_archive(
            req.path, root=req.root, delete_after=req.delete_after
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get("", response_model=list[FileEntry])
def list_directory(
    path: str = Query("", description="Relative path under sandbox root"),
    root: str | None = Query(None, description="Configured root path (defaults to download_dir)"),
    username: str = Depends(get_current_user),
) -> list[FileEntry]:
    """List directory contents under a configured sandbox root."""
    try:
        return file_service.list_dir(path, root=root)
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

@router.get("/dirs", response_model=list[DirGroup])
def list_all_directories(
    username: str = Depends(get_current_user),
) -> list[DirGroup]:
    """Return directories grouped by root (primary + extra dirs)."""
    try:
        return file_service.list_all_roots_dirs()
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

@router.post("/rename", response_model=FileEntry)
def rename_file(
    req: RenameRequest,
    username: str = Depends(get_current_user),
) -> FileEntry:
    """Rename a file or folder inside a configured sandbox root."""
    try:
        return file_service.rename(req.path, req.new_name, root=req.root)
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

@router.post("/move", response_model=FileEntry)
def move_file(
    req: MoveFileRequest,
    username: str = Depends(get_current_user),
) -> FileEntry:
    """Move or copy a file/directory within or across configured sandbox roots."""
    try:
        return file_service.move(
            req.src, req.dst, src_root=req.src_root, dst_root=req.dst_root
        )
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

@router.post("/mkdir", response_model=FileEntry)
def create_directory(
    req: CreateDirRequest,
    username: str = Depends(get_current_user),
) -> FileEntry:
    """Create a new folder path under a configured sandbox root."""
    try:
        return file_service.create_dir(req.path, root=req.root)
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

@router.delete("")
def delete_file(
    path: str = Query(..., description="Relative path of file/directory to delete"),
    root: str | None = Query(None, description="Configured root path (defaults to download_dir)"),
    username: str = Depends(get_current_user),
):
    """Recursively delete a file or directory inside a configured sandbox root."""
    try:
        file_service.delete(path, root=root)
        return {"detail": "File deleted successfully"}
    except FileNotFoundError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
