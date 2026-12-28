<div align="center">

# Download Gateway

**A self-hosted download appliance powered by `aria2`, WireGuard VPN, and a matching Chrome extension.**

*One clean dashboard. Zero babysitting. An appliance that "just works."*

<p>
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img alt="WireGuard" src="https://img.shields.io/badge/WireGuard-88171A?style=for-the-badge&logo=wireguard&logoColor=white" />
  <a href="https://chromewebstore.google.com/detail/download-gateway/jcannfkjncbbcaobogieccppnahpjlcf">
    <img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome_Web_Store-v2.2.0-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" />
  </a>
  <a href="https://buymeacoffee.com/priyaranjankumar">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" />
  </a>
</p>

<p>
  <a href="#architecture">Architecture</a> •
  <a href="#features">Features</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#chrome-extension">Chrome Extension</a> •
  <a href="#configuration">Configuration</a> •
  <a href="#api-highlights">API</a> •
  <a href="#security">Security</a> •
  <a href="#support-the-project">Support</a>
</p>

</div>

---

Welcome to **Download Gateway**! It bundles `aria2`, WireGuard VPN routing (supporting single-peer `.conf` profiles including Surfshark), an `iptables` kill switch, a React 19 dashboard/PWA, and a companion Chrome extension into one tidy self-hosted box — whether you deploy it in a Proxmox LXC container or on a Linux server.

## Architecture

```text
+------------------------------------------------------------------------+
|                        Clients (Browser / MV3)                         |
|  React 19 Web UI / PWA  •  WebSocket (/ws)  •  Chrome Ext v2.2.0       |
|  (JWT sessions)            (live telemetry)    (API token, Shadow DOM) |
+-----------------------------------+------------------------------------+
                                    | HTTP(S) / WS
+-----------------------------------v------------------------------------+
|                      Download Gateway Host (Linux)                     |
|                                                                        |
|  +-------------------------------+   +------------------------------+  |
|  |       FastAPI (uvicorn)       |   |       SQLite (aiosqlite)     |  |
|  |  • Auth, API tokens & limits  |-->|  • History & schedules       |  |
|  |  • Downloads / batch / bulk   |   |  • Tokens, rules & RSS       |  |
|  |  • Scheduler & bw limits      |   |  • App settings & metrics    |  |
|  |  • Watch folder & auto-route  |   +------------------------------+  |
|  |  • Extract, Plex/JF, webhooks |                                     |
|  |  • Disk guard & log streamer  |   +------------------------------+  |
|  +---------------+---------------+   |  Sandboxed Multi-Root Disk   |  |
|                  | JSON-RPC / WS     |  DG_DOWNLOAD_DIR + EXTRA     |  |
|                  v                   +--------------^---------------+  |
|  +-------------------------------+                  |                  |
|  |     aria2 Download Daemon     |------------------+                  |
|  +---------------+---------------+                                     |
|                  | Tunnel traffic                                      |
|                  v                                                     |
|  +------------------------------------------------------------------+  |
|  |  WireGuard (wg0)  •  iptables kill switch  •  DNS & IP checker   |  |
|  +------------------------------------------------------------------+  |
+------------------------------------------------------------------------+
```

## Features

### Downloads & Queue Management
- **Multi-Protocol Engine** — HTTP, HTTPS, FTP, SFTP, BitTorrent, and Magnet links powered by `aria2`.
- **Advanced Per-Task Add Options** — Set custom filenames (`out`), custom HTTP headers (`Referer`, `Cookie`, `Authorization`, `User-Agent` with key-value + raw paste editors and sensitive masking), checksum verification (`adler32`, `md5`, `sha-1`, `sha-224`, `sha-256`, `sha-384`, `sha-512`), `split` (`1–64`), `max-connection-per-server` (`1–16`), and per-task download/upload speed limits.
- **Batch & `.torrent` Uploads** — Queue up to 100 URLs at once via `POST /api/downloads/batch` (with optional duplicate skipping and per-item results), or drag-and-drop `.torrent` files (`5 MiB` soft warning, `10 MiB` hard cap).
- **Bulk Queue Operations** — Multi-select downloads (with header select-all/indeterminate and `Shift+Click` range selection) to pause, resume, remove (optionally deleting files and `.aria2` sidecars), move completed files to another folder, or clear stopped items (`Completed`, `Failed`, or `All Stopped`).
- **One-Time Scheduling** — Schedule URL, magnet, or `.torrent` downloads for a future local date/time (normalized to UTC on the server), complete with forwarded headers and dispatch-time disk-space checks.
- **Live Detail Drawer** — Inspect progress, choose torrent files, adjust download/upload limits live, and view read-only creation options (with sensitive headers redacted).

### VPN & Safety
- **WireGuard VPN Integration** — Upload standard single-peer `.conf` profiles (including Surfshark) with one-click connect/disconnect, latency probing, and optional auto-connect.
- **Kill Switch & Leak Protection** — Dedicated `iptables` kill-switch chains block non-VPN traffic if the tunnel drops, alongside DNS leak checks, pause-on-VPN-drop, and optional idle auto-disconnect.
- **Public IP Monitoring** — Tracks your active exit IP and geolocation over IPv4 HTTPS.

### Automation & Integrations
- **Multi-Directory File Browser** — Browse, rename, move, extract, and delete files safely across configured download roots (`/downloads`, `/Movies`, `/TVShows`, etc.).
- **Routing Rules, Watch Folder & RSS** — Auto-route completed downloads, watch a folder for `.torrent`/`.magnet`/`.uri` files, poll RSS/Atom feeds, auto-extract archives, and trigger Plex/Jellyfin library refreshes.
- **Bandwidth Scheduler & Disk Guard** — Apply day/night speed caps automatically and pause/reject new downloads when free disk space drops below your threshold (`HTTP 507`).
- **Webhooks & Live Logs** — Send download and VPN alerts to Discord, Slack, ntfy, Telegram, or generic webhooks, and stream `aria2`, WireGuard, and system logs in real time.

### Chrome Extension (`v2.2.0`)
Matches the main app's **Ayu Mirage × OneDark** theme, light/dark modes, text scales, and 5 terminal accent presets:
- **Automatic Download Interception** — Optionally intercepts browser downloads matching extensions (`.iso`, `.zip`, `.mkv`, etc.) or a minimum size threshold (`OR` logic, with unknown-size support). Only cancels Chrome's download **after** Gateway confirms receipt (or `409` already queued); offline/auth/disk errors keep the download safely in Chrome.
- **All-Websites Toggle & Allowlist** — Intercept everywhere (minus **Excluded domains / paths**) or toggle off to restrict interception strictly to your **Allowed websites** list (matching URL, final URL, and referrer so CDN redirects still work; exclusions always win).
- **Near-Extension Nudge & Desktop Notifications** — Shows a Shadow-DOM toast card right under the toolbar icon (filename, size, folder, host, `Open Downloads`, pause-on-hover timer), a **Latest** banner inside the popup, a transient badge flash + tooltip, and desktop OS notifications.
- **Page Media / Link Grabber (`Scan`)** — Scan links, video, audio, images, and magnets on the active tab; filter by category/extension/search; batch-queue via `/api/downloads/batch`; and optionally forward `Referer` + `Cookie` headers (with on-demand `cookies` permission for `HttpOnly` cookies).
- **`.torrent` & Schedule Parity** — Drag-and-drop `.torrent` files (plus an **Open in tab** fallback so the file picker never closes the popup) and schedule one-time tasks right from the popup.
- **Live Extension Badge** — Optional `chrome.alarms`-backed badge showing active download count, VPN country/status, or `Auto` mode (`Off` by default for zero background requests).

### Monitoring & Polish
- **Real-Time Telemetry & PWA** — Installable PWA with share-target support and live WebSocket updates for speeds, progress, VPN state, CPU, RAM, disk, temperature, and network I/O.
- **Full-Screen Settings & Keyboard Shortcuts** — Command palette (`Ctrl/⌘+K`), quick navigation, settings export/import (secrets stripped), and customizable themes.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS v4, Base UI / shadcn/ui, TanStack Query v5, Recharts, Sonner |
| **Backend** | FastAPI, Python 3.11+, uvicorn, Pydantic v2, SQLite (`aiosqlite`), `structlog` |
| **Extension** | Chrome Extension Manifest V3 (vanilla JS, zero build step, Shadow DOM nudges) |
| **Downloads** | `aria2` (JSON-RPC + WebSocket events) |
| **VPN** | WireGuard (generic single-peer `.conf` / Surfshark-compatible) + `iptables` kill switch |

---

## Quick Start

### 1. One-Command Proxmox LXC (Recommended)

Run directly on your Proxmox VE host shell:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/priyaranjankumar/DownloadGateway/master/proxmox/ct/downloadgateway.sh)"
```

- **Defaults:** Unprivileged LXC (`Ubuntu 24.04`, configurable via `var_os` / `var_version`), **2 vCPU, 2048 MB RAM, 8 GB storage**, nesting + `/dev/net/tun` passthrough enabled for WireGuard.
- **Updates:** Run `update` inside the container (or `pct exec <CTID> -- update` from the host) to back up SQLite, rebuild cleanly, migrate config, and restart services.

Check out the full [Proxmox LXC Deployment Guide](docs/proxmox-deployment.md) for resource overrides, `/downloads` bind mounts, VPN setup, and backup/restore tips.

### 2. Linux Server Install

On a fresh Debian/Ubuntu-based (`apt`) Linux server:

```bash
git clone https://github.com/priyaranjankumar/DownloadGateway.git /opt/download-gateway-src
cd /opt/download-gateway-src
sudo bash deploy/scripts/install.sh
```

This installs system dependencies, generates secrets into `/etc/download-gateway/config.env` (never overwritten on updates), builds the frontend and backend, configures hardened systemd units, and installs the `update` command.

### 3. Updating an Existing Install

```bash
update
```

### 4. Local Development

**Prerequisites:** Python 3.11+, Node.js 20+, `aria2` (optional for UI work), WireGuard (for VPN testing).

```bash
# Terminal 1 — aria2 RPC daemon
aria2c --enable-rpc --rpc-listen-port=6800

# Terminal 2 — Backend API (http://localhost:8000)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# Terminal 3 — Frontend dev server (http://localhost:5173)
cd frontend
npm install
npm run dev
```

**Running Tests & Checks:**

```bash
# Backend unit tests
cd backend && python -m unittest discover -s tests

# Frontend lint & production build
cd frontend && npm run lint && npm run build

# Extension syntax check
for f in extension/*.js; do node --check "$f"; done
```

---

## Chrome Extension

Install **Download Gateway** (`v2.2.0`) directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/download-gateway/jcannfkjncbbcaobogieccppnahpjlcf).

### Setup

1. In the **Download Gateway web UI**, go to **Settings → Browser Extension & API Tokens** and create a revocable API token.
2. Click the extension icon → **⚙ Settings**, enter your **Gateway URL** (e.g. `https://downloads.example.com` or `http://192.0.2.10:8000`) and paste your token, then click **Test Connection** and **Save Settings**.
3. *(Optional)* Under **Notifications & Nudges**, click **Allow on all websites** so the floating toast card appears directly beneath the extension icon on any `http`/`https` tab (without granting cookie access). Grant **Cookie access** separately only if you want `HttpOnly` cookies forwarded to your server.

<details>
<summary>Load unpacked (local development)</summary>

The extension lives in [`extension/`](extension/) with no build step required.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.

</details>

> **Tip:** Press `Ctrl/⌘+S` on the extension settings page to save quickly, and use **Open in tab** on the `.torrent` view if your OS file picker closes popups on focus loss.

---

## Configuration

Production configuration lives in `/etc/download-gateway/config.env` (all keys use the `DG_` prefix and are never overwritten during `update`). Local development uses `backend/.env` (see [`backend/.env.example`](backend/.env.example)).

| Variable | Default | Description |
|----------|---------|-------------|
| `DG_SECRET_KEY` | *(auto-generated)* | JWT signing secret |
| `DG_ARIA2_RPC_URL` | `http://localhost:6800/jsonrpc` | `aria2` JSON-RPC endpoint |
| `DG_ARIA2_RPC_SECRET` | *(auto-generated)* | `aria2` RPC secret token |
| `DG_DOWNLOAD_DIR` | `/downloads` | Primary download directory |
| `DG_EXTRA_DIRS` | `[]` | Additional mount points, e.g. `["/Movies", "/TVShows"]` |
| `DG_DATABASE_PATH` | `./data/gateway.db` | SQLite database path |
| `DG_WIREGUARD_CONFIG_DIR` | `/etc/wireguard/configs` | Stored WireGuard `.conf` profiles |
| `DG_WIREGUARD_INTERFACE` | `wg0` | WireGuard interface name |
| `DG_JWT_EXPIRE_MINUTES` | `1440` | Web session JWT lifetime (minutes) |
| `DG_LAN_SUBNET` | `192.168.1.0/24` | LAN subnet allowed through kill switch |
| `DG_CORS_ORIGINS` | `[]` | Optional explicit CORS origins (e.g. `["chrome-extension://jcannfkjncbbcaobogieccppnahpjlcf"]`) |
| `DG_LOG_LEVEL` | `INFO` | Application log level |

### Adding Extra Download Directories

1. Add bind mounts to your Proxmox LXC config (e.g. `mp1: /srv/data/movies,mp=/Movies`).
2. Set `DG_EXTRA_DIRS=["/Movies", "/TVShows"]` in `/etc/download-gateway/config.env`.
3. Run `update` so systemd `ReadWritePaths` overrides are applied automatically.

---

## API Highlights

When the backend is running, interactive docs are available at:
- **Swagger UI:** `http://localhost:8000/docs`
- **ReDoc:** `http://localhost:8000/redoc`

| Endpoint | Description |
|----------|-------------|
| `POST /api/downloads` | Queue a URL/mirror set or base64 `.torrent` (`?reject_duplicates=true` returns `409`) |
| `POST /api/downloads/batch` | Queue up to 100 items in one call (rate-limited, header merging, partial results) |
| `POST /api/downloads/bulk` | Bulk `pause`, `resume`, `remove` (`delete_files`), or `move` (completed downloads) |
| `POST /api/downloads/stopped/clear` | Clear `complete` / `error` / `removed` items from `aria2`'s stopped list |
| `GET /api/downloads/check-duplicate` | Check active/waiting queue URIs and download history |
| `GET/POST /api/schedules` | Manage one-time scheduled downloads (supports forwarded headers & `.torrent`) |
| `GET /api/system/badge` | Lightweight authenticated endpoint for extension badge counts & VPN state |

---

## Security

- **Least-Privilege Execution** — Dedicated non-root users, strict sudo/command allowlists, and sandboxed file paths across configured roots (symlink-safe deletes and moves, root-directory protection).
- **Strict Input & Header Validation** — Pydantic validation, `out` filename traversal/UTF-8 checks, CRLF/HTAB injection rejection, forbidden framing-header denylist, sensitive header redaction in API responses and logs, and `.torrent` base64/size caps (`10 MiB`).
- **Authentication & Rate Limiting** — Bcrypt password hashing, JWT sessions, revocable API tokens (with throttled `last_used_at` updates), and sliding-window rate limiting.
- **Extension Safety** — Zero `innerHTML`/`eval`/inline handlers (DOM built with `createElement`/`textContent`), Shadow-DOM isolated nudges, optional `cookies` permission kept strictly separate from display access, and clear warnings for plain non-local HTTP URLs.
- **HTTPS Ready** — Works cleanly behind Nginx, Caddy, or Traefik.

---

## Support the Project

If **Download Gateway** saved you some time or earned a spot in your homelab, consider buying me a coffee — it genuinely keeps the late-night features and fixes coming! ☕

<a href="https://buymeacoffee.com/priyaranjankumar">
  <img src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&emoji=&slug=priyaranjankumar&button_colour=FFDD00&font_colour=000000&font_family=Cookie&outline_colour=000000&coffee_colour=ffffff" alt="Buy Me a Coffee" />
</a>

- **Found a bug or have an idea?** Feel free to open an [issue](https://github.com/priyaranjankumar/DownloadGateway/issues).
- **Want to contribute?** Fork the repo, create a branch, run the backend tests and frontend lint/build checks, and send over a pull request!

---

## License

[MIT License](LICENSE)
