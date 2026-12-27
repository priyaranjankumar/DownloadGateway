"""System / hardware monitoring schemas."""

from __future__ import annotations

from pydantic import BaseModel


class DiskInfo(BaseModel):
    """Disk usage snapshot for a single configured directory/mount."""

    path: str
    used: int
    total: int
    percent: float


class SystemStats(BaseModel):
    """Snapshot of system resource usage."""

    cpu_percent: float
    cpu_count: int
    ram_used: int
    ram_total: int
    ram_percent: float
    disk_used: int
    disk_total: int
    disk_percent: float
    disks: list[DiskInfo] = []
    cpu_temp: float | None = None
    uptime: int
    load_avg: list[float]
    net_sent: int
    net_recv: int
    net_speed_up: int
    net_speed_down: int


class BadgeStatus(BaseModel):
    """Lightweight status payload for browser extension live badge polling."""

    aria2_ok: bool
    num_active: int | None = None
    num_waiting: int | None = None
    num_stopped: int | None = None
    download_speed: int | None = None
    upload_speed: int | None = None
    vpn_connected: bool | None = None
    vpn_country: str | None = None
    killswitch_enabled: bool | None = None
