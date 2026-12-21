"""Sandboxed file-manager service."""

from __future__ import annotations

import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

import structlog

from app.schemas.files import FileEntry
from app.services.roots import allowed_download_roots

log = structlog.get_logger(__name__)


class FileService:
    """CRUD operations on files and directories, sandboxed under
    ``settings.download_dir`` and ``settings.extra_dirs``."""

    # -- public API ----------------------------------------------------------

    def list_dir(self, rel_path: str = "", root: str | None = None) -> list[FileEntry]:
        """Return the contents of *rel_path* under the selected sandbox root."""
        base_root = self._resolve_root(root)
        target = self._resolve_path(rel_path, base_root)
        if not target.is_dir():
            raise FileNotFoundError(f"Not a directory: {rel_path}")

        entries: list[FileEntry] = []
        for child in sorted(target.iterdir()):
            entries.append(self._file_entry(child, base_root))
        return entries

    def list_dirs_recursive(
        self, rel_path: str = "", root: str | None = None
    ) -> list[str]:
        """Return a flat sorted list of all sub-directory paths under *rel_path*."""
        base_root = self._resolve_root(root)
        target = self._resolve_path(rel_path, base_root)
        if not target.is_dir():
            raise FileNotFoundError(f"Not a directory: {rel_path}")

        dirs: list[str] = []
        for current, subdirs, _ in os.walk(target):
            # Skip hidden directories
            subdirs[:] = sorted(d for d in subdirs if not d.startswith("."))
            root_path = Path(current)
            if root_path == base_root:
                continue
            dirs.append(str(root_path.relative_to(base_root)))
        return sorted(dirs)

    def list_all_roots_dirs(self) -> list[dict[str, object]]:
        """Return directories grouped by root, including extra_dirs."""
        groups: list[dict[str, object]] = []
        for base_root in self._get_roots():
            if not base_root.is_dir():
                continue
            groups.append({
                "root": str(base_root),
                "dirs": self.list_dirs_recursive("", root=str(base_root)),
            })
        return groups

    def rename(
        self, rel_path: str, new_name: str, root: str | None = None
    ) -> FileEntry:
        """Rename a file or directory (same parent)."""
        base_root = self._resolve_root(root)
        source = self._resolve_path(rel_path, base_root)
        if not source.exists():
            raise FileNotFoundError(rel_path)
        if source == base_root:
            raise PermissionError("Cannot rename a download root")

        # new_name must be a bare name, not a path or dot segment
        safe_name = Path(new_name).name
        if safe_name in ("", ".", ".."):
            raise PermissionError("Invalid destination name")
        destination = source.parent / safe_name
        self._assert_inside_sandbox(destination, base_root)
        source.rename(destination)
        log.info("file_renamed", root=str(base_root), src=rel_path, dst=safe_name)
        return self._file_entry(destination, base_root)

    def delete(self, rel_path: str, root: str | None = None) -> None:
        """Delete a file or directory (recursively)."""
        base_root = self._resolve_root(root)
        target = self._resolve_path(rel_path, base_root)
        if not target.exists():
            raise FileNotFoundError(rel_path)
        if target == base_root:
            raise PermissionError("Cannot delete a download root")

        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()
        log.info("file_deleted", root=str(base_root), path=rel_path)

    def move(
        self,
        src: str,
        dst: str,
        src_root: str | None = None,
        dst_root: str | None = None,
    ) -> FileEntry:
        """Move *src* to *dst* within or across configured sandbox roots."""
        source_base = self._resolve_root(src_root)
        dest_base = self._resolve_root(dst_root if dst_root is not None else src_root)
        source = self._resolve_path(src, source_base)
        destination = self._resolve_path(dst, dest_base)
        if not source.exists():
            raise FileNotFoundError(src)
        if source == source_base:
            raise PermissionError("Cannot move a download root")

        # If destination is an existing directory, move *into* it
        if destination.is_dir():
            destination = destination / source.name

        self._assert_inside_sandbox(destination, dest_base)
        shutil.move(str(source), str(destination))
        log.info(
            "file_moved",
            src_root=str(source_base),
            src=src,
            dst_root=str(dest_base),
            dst=str(destination.relative_to(dest_base)),
        )
        return self._file_entry(destination, dest_base)

    def create_dir(self, rel_path: str, root: str | None = None) -> FileEntry:
        """Create a directory (including parents)."""
        base_root = self._resolve_root(root)
        target = self._resolve_path(rel_path, base_root)
        target.mkdir(parents=True, exist_ok=True)
        log.info("dir_created", root=str(base_root), path=rel_path)
        return self._file_entry(target, base_root)

    # -- helpers -------------------------------------------------------------

    @staticmethod
    def _get_roots() -> list[Path]:
        return allowed_download_roots()

    def _resolve_root(self, root: str | None) -> Path:
        roots = self._get_roots()
        if not roots:
            raise PermissionError("No download roots are configured")
        if not root:
            return roots[0]
        candidate = Path(root).resolve()
        if candidate not in roots:
            raise PermissionError(f"Root {root!r} is not in configured download roots")
        return candidate

    def _resolve_path(self, rel_path: str, base_root: Path) -> Path:
        """Resolve *rel_path* to an absolute path within *base_root*."""
        if not rel_path or rel_path in (".", "/"):
            return base_root

        resolved = (base_root / rel_path).resolve()
        self._assert_inside_sandbox(resolved, base_root)
        return resolved

    @staticmethod
    def _assert_inside_sandbox(path: Path, base_root: Path) -> None:
        """Raise if *path* escapes *base_root*."""
        try:
            path.relative_to(base_root)
        except ValueError:
            raise PermissionError(
                f"Path {path} is outside the sandbox {base_root}"
            )

    @staticmethod
    def _file_entry(path: Path, base_root: Path) -> FileEntry:
        """Build a ``FileEntry`` for an existing path (resilient to broken links)."""
        try:
            stat = path.stat()
            modified = datetime.fromtimestamp(
                stat.st_mtime, tz=timezone.utc
            ).isoformat()
        except OSError:
            stat = None
            modified = None

        is_dir = path.is_dir()
        children_count: int | None = None
        if is_dir:
            try:
                children_count = sum(1 for _ in path.iterdir())
            except OSError:
                children_count = None

        return FileEntry(
            name=path.name,
            path=str(path.relative_to(base_root)),
            is_dir=is_dir,
            size=stat.st_size if stat and not is_dir else None,
            modified=modified,
            children_count=children_count,
            root=str(base_root),
        )
