#!/bin/bash
# Download Gateway - Apply ReadWritePaths (Base + Extra Dirs)
# Reads DG_EXTRA_DIRS from config.env and creates systemd overrides
# ensuring both base paths and user extra mount points are writable.
# Called by both install.sh and update.sh.

set -euo pipefail

CONFIG_FILE="/etc/download-gateway/config.env"

# Base required write paths
ARIA2_BASE_RWP="/downloads /var/lib/aria2 /var/log/aria2"
BACKEND_BASE_RWP="/downloads /opt/download-gateway/backend/data /var/log"

EXTRA_DIRS_RAW=""
if [[ -f "$CONFIG_FILE" ]]; then
    EXTRA_DIRS_RAW=$(grep '^DG_EXTRA_DIRS=' "$CONFIG_FILE" | cut -d= -f2- || true)
fi

EXTRA_PATHS=""
if [[ -n "$EXTRA_DIRS_RAW" && "$EXTRA_DIRS_RAW" != "[]" ]]; then
    EXTRA_PATHS=$(echo "$EXTRA_DIRS_RAW" | python3 -c "
import sys, json
try:
    dirs = json.load(sys.stdin)
    for d in dirs:
        print(d)
except Exception:
    pass
" 2>/dev/null || true)
fi

# Build combined ReadWritePaths
ARIA2_RWP="$ARIA2_BASE_RWP"
BACKEND_RWP="$BACKEND_BASE_RWP"

while IFS= read -r p; do
    [[ -z "$p" ]] && continue
    ARIA2_RWP="$ARIA2_RWP $p"
    BACKEND_RWP="$BACKEND_RWP $p"
done <<< "$EXTRA_PATHS"

echo "[INFO] aria2 ReadWritePaths: $ARIA2_RWP"
echo "[INFO] backend ReadWritePaths: $BACKEND_RWP"

# aria2 override
mkdir -p /etc/systemd/system/aria2.service.d
cat > /etc/systemd/system/aria2.service.d/extra-paths.conf << EOF
[Service]
ReadWritePaths=$ARIA2_RWP
EOF

# backend override
mkdir -p /etc/systemd/system/download-gateway-backend.service.d
cat > /etc/systemd/system/download-gateway-backend.service.d/extra-paths.conf << EOF
[Service]
ReadWritePaths=$BACKEND_RWP
EOF

echo "[OK] Systemd overrides created for base and extra paths"
