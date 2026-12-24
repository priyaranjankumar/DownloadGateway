# Download Gateway

A self-contained Linux appliance providing a polished web UI for managing downloads via aria2, with Surfshark VPN integration, kill switch, and system monitoring.

> **An appliance that "just works."**

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   Download Gateway LXC                  │
│                                                         │
│  ┌──────────┐  ┌───────────┐  ┌──────────────────────┐  │
│  │  React   │  │  FastAPI   │  │       aria2          │  │
│  │ Frontend │◄─┤  Backend   ├─►│  Download Engine     │  │
│  │ (Vite)   │  │ (uvicorn)  │  │  (JSON-RPC)          │  │
│  └──────────┘  └─────┬──────┘  └──────────────────────┘  │
│                      │                                    │
│               ┌──────┴──────┐                             │
│               │  WireGuard  │                             │
│               │  (Surfshark)│                             │
│               └─────────────┘                             │
│                                                           │
│  Kill Switch (iptables) ─── DNS Leak Protection           │
└─────────────────────────────────────────────────────────┘
```

## Features

- **Download Management** — HTTP, HTTPS, FTP, SFTP, BitTorrent, Magnet links via aria2
- **VPN Integration** — Surfshark WireGuard with one-click connect/disconnect
- **Kill Switch** — iptables blocks all traffic if VPN drops
- **DNS Leak Protection** — Surfshark DNS servers only
- **IP Monitoring** — Real-time public IP verification every 30 seconds
- **System Monitoring** — CPU, RAM, disk, temperature, network I/O
- **Multi-Directory Support** — Download to multiple mount points (`/downloads`, `/Movies`, `/TVShows`, etc.)
- **File Browser** — Navigate, rename, delete, move files across all configured directories
- **Live Logs** — Tail aria2, WireGuard, and system logs in real-time
- **Authentication** — JWT-based with bcrypt password hashing
- **Real-time Updates** — WebSocket for download progress, VPN events, system stats

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite 6, TailwindCSS v4, shadcn/ui |
| Backend | FastAPI, Python 3.11+, uvicorn |
| Downloads | aria2 (JSON-RPC) |
| VPN | WireGuard + Surfshark |
| Database | SQLite (aiosqlite) |
| State Management | TanStack Query v5 |
| Charts | Recharts |
| Notifications | Sonner (toasts) |

## Project Structure

```
DownloadGateway/
├── backend/                  # FastAPI application
│   ├── app/
│   │   ├── main.py           # App factory + lifespan
│   │   ├── config.py         # Environment configuration
│   │   ├── database.py       # SQLite setup
│   │   ├── dependencies.py   # Dependency injection
│   │   ├── models/           # Data models
│   │   ├── schemas/          # Pydantic request/response models
│   │   ├── services/         # Business logic
│   │   ├── routers/          # API endpoints
│   │   └── utils/            # Helpers (subprocess, logging)
│   ├── requirements.txt
│   └── pyproject.toml
│
├── frontend/                 # React application
│   ├── src/
│   │   ├── components/       # UI components
│   │   ├── pages/            # Route pages
│   │   ├── hooks/            # Custom hooks
│   │   ├── lib/              # Utilities, API client
│   │   └── types/            # TypeScript types
│   ├── vite.config.ts
│   └── package.json
│
├── deploy/                   # Deployment configs
│   ├── aria2/                # aria2 configuration
│   ├── config/               # Persistent config template
│   ├── systemd/              # Systemd service units
│   ├── sudoers/              # Sudo permissions
│   ├── scripts/              # Install, update & management scripts
│   └── proxmox/              # Legacy manual LXC provisioning
│
├── proxmox/                  # One-command Proxmox LXC scripts (community-scripts/core)
│   ├── ct/                   # Host-side container creation/update script
│   └── install/              # In-container bootstrap installer
│
├── docs/                     # Documentation
│   └── proxmox-deployment.md # Proxmox LXC deployment guide
│
└── README.md
```

## Development Setup

### Prerequisites

- Python 3.11+
- Node.js 20+
- aria2 (for full functionality)
- WireGuard (for VPN features)

### Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Copy and configure environment
cp .env.example .env
# Edit .env with your settings

# Run development server
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Frontend

```bash
cd frontend
npm install

# Run development server (proxies API to localhost:8000)
npm run dev
```

### Full Stack Development

1. Start aria2 in RPC mode: `aria2c --enable-rpc --rpc-listen-port=6800`
2. Start backend: `cd backend && uvicorn app.main:app --reload --port 8000`
3. Start frontend: `cd frontend && npm run dev`
4. Open http://localhost:5173

## Production Deployment

See [deploy/](deploy/) for systemd services, install scripts, and manual provisioning, or [docs/proxmox-deployment.md](docs/proxmox-deployment.md) for the full Proxmox LXC guide.

### One-Command Proxmox LXC Deployment

Run directly on your Proxmox VE host shell:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/priyaranjankumar/DownloadGateway/master/proxmox/ct/downloadgateway.sh)"
```

- **Defaults:** Ubuntu 24.04 unprivileged LXC, **2 vCPU, 2048 MB RAM, 8 GB Storage**, nesting and `/dev/net/tun` passthrough enabled for WireGuard VPN.
- **Autologin & MOTD:** Passwordless root console autologin and status banner showing the container IP and `update` hint.
- **Updates:** Run `update` inside the container (or `pct exec <CTID> -- update` from the Proxmox host) for SQLite backup, staged frontend rebuild, config migration, and service verification.

See the [Proxmox LXC Deployment Guide](docs/proxmox-deployment.md) for resource overrides, optional `/downloads` bind mounts, VPN setup, and backup/restore.

### Quick Install (on Ubuntu Server)

```bash
# Clone the repo to the source directory
git clone <repo-url> /opt/download-gateway-src
cd /opt/download-gateway-src

# Run the installer
sudo bash deploy/scripts/install.sh
```

This will:
- Install all system dependencies (Python, Node.js, aria2, WireGuard)
- Generate secrets and create a persistent config file at `/etc/download-gateway/config.env`
- Build and deploy the frontend and backend
- Set up systemd services with security hardening
- Install the `update` command

### Updating

From the LXC terminal, just type:

```bash
update
```

This pulls the latest code, rebuilds the frontend and backend, migrates config (adds new keys without overwriting existing values), and restarts services. Secrets and user configuration are never touched.

### Configuration

All configuration lives in `/etc/download-gateway/config.env`. This file is created during install and **never overwritten** by updates.

```env
# Secrets (auto-generated on first install)
DG_SECRET_KEY=<generated>
DG_ARIA2_RPC_SECRET=<generated>

# Storage
DG_DOWNLOAD_DIR=/downloads
DG_EXTRA_DIRS=["/Movies", "/TVShows"]

# Database
DG_DATABASE_PATH=/opt/download-gateway/data/gateway.db

# Logging
DG_LOG_LEVEL=INFO
```

#### Adding Extra Download Directories

1. Set up bind mounts in your Proxmox LXC config (e.g., `mp1: /srv/data/movies,mp=/Movies`)
2. Edit `/etc/download-gateway/config.env` and set `DG_EXTRA_DIRS=["/Movies", "/TVShows"]`
3. Run `update` — systemd `ReadWritePaths` overrides are applied automatically

## API Documentation

When the backend is running, visit:
- **Swagger UI**: http://localhost:8000/docs
- **ReDoc**: http://localhost:8000/redoc

## Security

- **No root execution** — Dedicated users with least privilege
- **Command allowlist** — Only whitelisted binaries can be executed
- **Input validation** — All inputs validated via Pydantic schemas
- **Path traversal protection** — File operations sandboxed to configured directories
- **JWT authentication** — Short-lived tokens with bcrypt password hashing
- **HTTPS ready** — Works behind Nginx/Caddy/Traefik reverse proxy

## License
MIT
