# Proxmox LXC Deployment Guide for Download Gateway

Deploy Download Gateway in an unprivileged LXC container on Proxmox VE with a single command using the **`community-scripts/core`** helper engine.

---

## Quick Start

Run this command directly in your Proxmox VE host shell:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/priyaranjankumar/DownloadGateway/master/proxmox/ct/downloadgateway.sh)"
```

Because `COMMUNITY_SCRIPTS_URL` points to this repository rather than `community-scripts/ProxmoxVE`, the helper engine displays a one-time **Unofficial Source** confirmation prompt before proceeding.

This command will:
1. Load the interactive setup wizard (Default or Advanced settings).
2. Default to **Ubuntu 24.04**, unprivileged container, nesting enabled, and **TUN/TAP (`/dev/net/tun`) passthrough enabled** for WireGuard VPN support.
3. Provision the container with default resources (**2 vCPU, 2048 MB RAM, 8 GB Storage**).
4. Clone the repository to `/opt/download-gateway-src` and run `deploy/scripts/install.sh` inside the container (installing Python 3, Node.js 20, aria2, WireGuard, iptables, systemd hardening, sudoers, and creating `/etc/download-gateway/config.env`).
5. Create `/downloads/{complete,incomplete,torrents,watch,metadata}` with shared `aria2` group write permissions if `/downloads` is not already bind-mounted.
6. Configure passwordless root console autologin, the console TERM/readline fix, the Download Gateway MOTD banner, and `/usr/bin/update`.

Once finished, open:

```text
http://<container-ip>:8000
```

Visit that URL to create your admin account on first launch.

---

## Customization

Override default variables directly on the Proxmox host command line before running the script:

| Variable | Default | Description |
|----------|---------|-------------|
| `var_cpu` | `2` | CPU cores |
| `var_ram` | `2048` | RAM in MB |
| `var_disk` | `8` | Root disk size in GB (override to `4` if bind-mounting `/downloads`) |
| `var_os` | `ubuntu` | Container OS |
| `var_version` | `24.04` | OS version |
| `var_unprivileged` | `1` | `1` for unprivileged, `0` for privileged |
| `var_nesting` | `1` | Enable nesting (`features: nesting=1`) |
| `var_tun` | `yes` | Enable `/dev/net/tun` passthrough for WireGuard |
| `var_tags` | `downloads;vpn;aria2` | Proxmox container tags |

### Example Custom Installation

```bash
var_cpu=4 var_ram=4096 var_disk=16 bash -c "$(curl -fsSL https://raw.githubusercontent.com/priyaranjankumar/DownloadGateway/master/proxmox/ct/downloadgateway.sh)"
```

> **Note:** A legacy manual host script also remains at [deploy/proxmox/create-lxc.sh](../deploy/proxmox/create-lxc.sh) if you prefer calling `pct create` directly and running `deploy/scripts/install.sh` yourself.

---

## Storage Bind Mounts (Optional)

By default, `/downloads` lives on the container rootfs so the one-click install succeeds immediately without host ACL setup. To store downloads on Proxmox host storage instead:

1. Create the host directory and ensure the unprivileged container's `aria2` and `gateway` UIDs/GIDs (mapped under `100000+` on the host) have write access to `/srv/data/downloads`.
2. Add a bind mount to `/etc/pve/lxc/<CTID>.conf`:
   ```ini
   mp0: /srv/data/downloads,mp=/downloads
   ```
3. Restart the container (`pct reboot <CTID>`).

For extra media roots (for example `/Movies`, `/TVShows`), add additional `mp1:`/`mp2:` entries, list them in `DG_EXTRA_DIRS` inside `/etc/download-gateway/config.env`:

```env
DG_EXTRA_DIRS=["/Movies", "/TVShows"]
```

Then run `update` inside the container to regenerate systemd `ReadWritePaths` overrides automatically.

---

## Managing Services

Inside the LXC container:

```bash
# Check status
systemctl status aria2.service download-gateway-backend.service

# Stream logs
journalctl -u download-gateway-backend.service -f
journalctl -u aria2.service -f

# Restart services
systemctl restart aria2.service download-gateway-backend.service
```

From the Proxmox host:

```bash
pct exec <CTID> -- systemctl status aria2.service download-gateway-backend.service
pct exec <CTID> -- journalctl -u download-gateway-backend.service -n 50 --no-pager
```

---

## WireGuard VPN Setup

TUN/TAP device passthrough (`/dev/net/tun`) is enabled by default via `var_tun=yes`.

1. Download single-peer WireGuard client profiles (`.conf`) from your VPN provider (for example Surfshark).
2. Upload them in the Web UI under **VPN Manager → Upload**, or copy them manually to `/etc/wireguard/configs/` with ownership `root:gateway` and mode `0640`.

See [deploy/wireguard/README.md](../deploy/wireguard/README.md) for naming conventions and allowed fields.

---

## Console Autologin & MOTD Banner

The container is configured for passwordless root console autologin and displays a banner showing:
- Hostname and OS version
- Container IP address
- Hint to run `update`

---

## Updating Download Gateway

The container includes a local updater (`/usr/bin/update` → `/opt/download-gateway-src/deploy/scripts/update.sh`).

### Inside the LXC Container
```bash
update
```

### From the Proxmox Host
```bash
pct exec <CTID> -- update
```

Each update runs with `set -euo pipefail` and will:
1. Back up the SQLite database (`DG_DATABASE_PATH`, default `/opt/download-gateway/data/gateway.db`) to `/var/backups/download-gateway/` (keeping the latest 10 snapshots; uses `sqlite3 .backup` when available, with a Python `sqlite3.backup()` fallback).
2. Fast-forward `/opt/download-gateway-src` via `git pull --ff-only` (ensuring `safe.directory` is configured).
3. Build the frontend into `/opt/download-gateway/frontend.new` and sync/install backend dependencies **before** stopping the backend.
4. Stop `download-gateway-backend.service` briefly and atomically swap `/opt/download-gateway/frontend` (preserving `.venv`, `data/`, `.env`, and `/etc/download-gateway/config.env`).
5. Refresh systemd unit files, killswitch scripts, `ReadWritePaths` overrides, sudoers, and `/usr/bin/update`.
6. Migrate `/etc/download-gateway/config.env` by appending only newly introduced keys from `config.env.template`.
7. Restart `aria2.service` and `download-gateway-backend.service` and verify both are `active`.

---

## Backup & Restore

Automatic pre-update SQLite snapshots are stored in `/var/backups/download-gateway/`. To back up or restore the full container from the Proxmox host:

```bash
# Backup
vzdump <CTID> --compress zstd --storage local --remove 0

# Restore
pct restore <new-CTID> /var/lib/vz/dump/vzdump-lxc-<CTID>-....tar.zst --storage local-lvm
```
