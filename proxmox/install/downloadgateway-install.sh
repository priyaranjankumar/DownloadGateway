#!/usr/bin/env bash

# Copyright (c) 2021-2026 community-scripts ORG
# Author: priyaranjankumar
# License: MIT | https://github.com/community-scripts/core/raw/main/LICENSE
# Source: https://github.com/priyaranjankumar/DownloadGateway

source /dev/stdin <<<"$FUNCTIONS_FILE_PATH"
color
verb_ip6
catch_errors
setting_up_container
network_check
update_os

APP="DownloadGateway"
SOURCE_DIR="/opt/download-gateway-src"
REPO_URL="https://github.com/priyaranjankumar/DownloadGateway.git"

# ── Detect fresh install vs update ───────────────────────────────────────────
# Updates delegate to the local updater, which preserves /etc/download-gateway/
# config.env, backs up SQLite data, and preserves WireGuard profiles.
if [[ -f /etc/download-gateway/config.env ]]; then
  msg_info "Existing installation detected — delegating to update script"
  if [[ ! -f "${SOURCE_DIR}/deploy/scripts/update.sh" ]]; then
    if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "${SOURCE_DIR}"; then
      git config --global --add safe.directory "${SOURCE_DIR}"
    fi
    git -C "${SOURCE_DIR}" pull --ff-only origin master
  fi
  exec bash "${SOURCE_DIR}/deploy/scripts/update.sh"
fi

msg_info "No existing installation found — running FRESH INSTALL mode"

msg_info "Installing bootstrap dependencies"
$STD apt-get install -y \
  git \
  curl \
  sudo \
  openssl \
  ca-certificates \
  sqlite3
msg_ok "Installed bootstrap dependencies"

# ── Clone repository ──────────────────────────────────────────────────────────
msg_info "Cloning Download Gateway repository"
rm -rf "${SOURCE_DIR}"
$STD git clone "${REPO_URL}" "${SOURCE_DIR}"
if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "${SOURCE_DIR}"; then
  git config --global --add safe.directory "${SOURCE_DIR}"
fi
msg_ok "Cloned Download Gateway repository"

# ── Run Download Gateway installer ────────────────────────────────────────────
msg_info "Running Download Gateway installer (this may take a few minutes)"
DEBIAN_FRONTEND=noninteractive $STD bash "${SOURCE_DIR}/deploy/scripts/install.sh"
msg_ok "Download Gateway installed and started"

# ── Post-install ──────────────────────────────────────────────────────────────
motd_ssh
customize

# Override the update script created by customize to run the local updater
cat <<'EOF' >/usr/bin/update
#!/usr/bin/env bash
set -euo pipefail
SOURCE_DIR="/opt/download-gateway-src"
UPDATE_SCRIPT="$SOURCE_DIR/deploy/scripts/update.sh"
if [[ ! -f "$UPDATE_SCRIPT" ]]; then
    echo "ERROR: Update script not found at $UPDATE_SCRIPT"
    exit 1
fi
cd "$SOURCE_DIR"
exec bash "$UPDATE_SCRIPT" "$@"
EOF
chmod +x /usr/bin/update
msg_ok "Installed local update command (/usr/bin/update)"
