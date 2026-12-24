#!/bin/bash
# Download Gateway - Update Script
# Pulls latest code, rebuilds, and restarts services.
# Config and secrets are never touched.
# Usage: type 'update' in the LXC terminal (calls this via /usr/bin/update)

set -euo pipefail

INSTALL_DIR="/opt/download-gateway"
CONFIG_FILE="/etc/download-gateway/config.env"
BACKUP_DIR="/var/backups/download-gateway"
MAX_BACKUPS=10
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Colors
GREEN='\e[1;32m'
CYAN='\e[1;36m'
YELLOW='\e[1;33m'
RED='\e[1;31m'
RESET='\e[0m'

header() { echo -e "\n${CYAN}▸ $1${RESET}"; }
ok()     { echo -e "  ${GREEN}✓${RESET} $1"; }
warn()   { echo -e "  ${YELLOW}⚠${RESET} $1"; }
fail()   { echo -e "  ${RED}✗${RESET} $1"; }

cleanup_staging() {
    rm -rf "$INSTALL_DIR/frontend.new" "$INSTALL_DIR/frontend.old"
}
trap cleanup_staging EXIT

echo ""
echo -e "${CYAN}============================================${RESET}"
echo -e "${CYAN}  Download Gateway — Update${RESET}"
echo -e "${CYAN}============================================${RESET}"

# Check root
if [[ $EUID -ne 0 ]]; then
    echo "ERROR: This script must be run as root (use sudo)"
    exit 1
fi

# Verify config exists
if [[ ! -f "$CONFIG_FILE" ]]; then
    fail "Config file not found at $CONFIG_FILE"
    echo "  Run install.sh first to set up the system."
    exit 1
fi

# --- Step 1: Backup SQLite database ---
header "Backing up database"
DB_FILE=$(grep -E '^DG_DATABASE_PATH=' "$CONFIG_FILE" | tail -n1 | cut -d= -f2- | tr -d '[:space:]"' || true)
DB_FILE="${DB_FILE:-/opt/download-gateway/data/gateway.db}"
if [[ -f "$DB_FILE" ]]; then
    mkdir -p "$BACKUP_DIR"
    chmod 700 "$BACKUP_DIR"
    BACKUP_FILE="$BACKUP_DIR/gateway.db.bak-$(date +%Y%m%d%H%M%S)"
    if command -v sqlite3 >/dev/null 2>&1; then
        sqlite3 "$DB_FILE" ".backup '$BACKUP_FILE'"
    elif [[ -x "$INSTALL_DIR/backend/.venv/bin/python" ]]; then
        "$INSTALL_DIR/backend/.venv/bin/python" -c 'import sqlite3, sys; src=sqlite3.connect(sys.argv[1]); dst=sqlite3.connect(sys.argv[2]); src.backup(dst); dst.close(); src.close()' "$DB_FILE" "$BACKUP_FILE"
    else
        cp -p "$DB_FILE" "$BACKUP_FILE"
    fi
    chmod 600 "$BACKUP_FILE"
    ok "Database backup saved to $BACKUP_FILE"

    mapfile -t OLD_BACKUPS < <(ls -1t "$BACKUP_DIR"/gateway.db.bak-* 2>/dev/null | tail -n +$((MAX_BACKUPS + 1)) || true)
    if [[ ${#OLD_BACKUPS[@]} -gt 0 ]]; then
        rm -f "${OLD_BACKUPS[@]}"
        ok "Pruned ${#OLD_BACKUPS[@]} old backup(s) (keeping latest $MAX_BACKUPS)"
    fi
else
    warn "No database file found yet at $DB_FILE — skipping backup"
fi

# --- Step 2: Pull latest code ---
header "Pulling latest changes"
if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "$SOURCE_DIR"; then
    git config --global --add safe.directory "$SOURCE_DIR"
fi
cd "$SOURCE_DIR"
BEFORE=$(git rev-parse --short HEAD)
git pull --ff-only
AFTER=$(git rev-parse --short HEAD)
if [[ "$BEFORE" == "$AFTER" ]]; then
    ok "Already up to date ($AFTER)"
else
    ok "Updated $BEFORE → $AFTER"
fi

# --- Step 3: Build frontend BEFORE stopping running services ---
header "Building frontend"
cd "$SOURCE_DIR/frontend"
if [[ -f package-lock.json ]]; then
    npm ci --no-audit --no-fund --silent
else
    npm install --no-audit --no-fund --silent
fi
npm run build --silent 2>&1

rm -rf "$INSTALL_DIR/frontend.new"
mkdir -p "$INSTALL_DIR/frontend.new"
cp -r dist/* "$INSTALL_DIR/frontend.new/"
chown -R gateway:gateway "$INSTALL_DIR/frontend.new"
ok "Frontend built and staged"

# --- Step 4: Stage & install backend dependencies while old service stays up ---
header "Preparing backend"
mkdir -p "$INSTALL_DIR/backend"
rm -rf "$INSTALL_DIR/backend/backend" \
    "$INSTALL_DIR/backend/scratch" \
    "$INSTALL_DIR/backend/tests" \
    "$INSTALL_DIR/backend/reset_db.py" \
    "$INSTALL_DIR/backend/.pytest_cache"

# Preserve .venv, data, .env — sync source code and exclude dev/test artifacts
rsync -a --delete \
    --exclude='.venv' \
    --exclude='data' \
    --exclude='__pycache__' \
    --exclude='.env' \
    --exclude='scratch' \
    --exclude='tests' \
    --exclude='reset_db.py' \
    --exclude='.pytest_cache' \
    "$SOURCE_DIR/backend/" "$INSTALL_DIR/backend/"

cd "$INSTALL_DIR/backend"
source .venv/bin/activate
pip install -q -r requirements.txt
deactivate

chown -R gateway:gateway "$INSTALL_DIR/backend"
find "$INSTALL_DIR/backend" -path "$INSTALL_DIR/backend/.venv" -prune -o -type d -exec chmod 750 {} +
find "$INSTALL_DIR/backend" -path "$INSTALL_DIR/backend/.venv" -prune -o -type f -exec chmod 640 {} +
ok "Backend updated"

# --- Step 5: Swap frontend atomically & stop backend briefly ---
header "Stopping backend & swapping frontend"
systemctl stop download-gateway-backend.service
rm -rf "$INSTALL_DIR/frontend.old"
if [[ -d "$INSTALL_DIR/frontend" ]]; then
    mv "$INSTALL_DIR/frontend" "$INSTALL_DIR/frontend.old"
fi
mv "$INSTALL_DIR/frontend.new" "$INSTALL_DIR/frontend"
rm -rf "$INSTALL_DIR/frontend.old"
trap - EXIT
ok "Frontend swapped atomically"

# --- Step 6: Update systemd service files ---
header "Updating systemd services"
cp "$SOURCE_DIR/deploy/systemd/download-gateway-backend.service" /etc/systemd/system/
cp "$SOURCE_DIR/deploy/systemd/aria2.service" /etc/systemd/system/

# Copy kill switch scripts
if [[ -f "$SOURCE_DIR/deploy/systemd/vpn-killswitch.service" ]]; then
    cp "$SOURCE_DIR/deploy/systemd/vpn-killswitch.service" /etc/systemd/system/
    sed -i "s|/opt/download-gateway/deploy/scripts|$INSTALL_DIR|g" \
        /etc/systemd/system/vpn-killswitch.service
fi

for script in killswitch-enable.sh killswitch-disable.sh; do
    if [[ -f "$SOURCE_DIR/deploy/scripts/$script" ]]; then
        cp "$SOURCE_DIR/deploy/scripts/$script" "$INSTALL_DIR/$script"
        chmod +x "$INSTALL_DIR/$script"
    fi
done

# Apply extra ReadWritePaths from config
bash "$SCRIPT_DIR/apply-extra-paths.sh"

# Update sudoers if changed
if [[ -f "$SOURCE_DIR/deploy/sudoers/gateway" ]]; then
    cp "$SOURCE_DIR/deploy/sudoers/gateway" /etc/sudoers.d/gateway
    chmod 440 /etc/sudoers.d/gateway
    visudo -c -f /etc/sudoers.d/gateway >/dev/null 2>&1
fi

systemctl daemon-reload
ok "Systemd services updated"

# --- Step 7: Migrate config (add new keys only) ---
header "Checking config for new keys"
TEMPLATE="$SOURCE_DIR/deploy/config/config.env.template"
if [[ -f "$TEMPLATE" ]]; then
    ADDED=0
    while IFS= read -r line; do
        # Skip comments and blank lines
        [[ "$line" =~ ^[[:space:]]*# ]] && continue
        [[ -z "$line" ]] && continue

        KEY=$(echo "$line" | cut -d= -f1)
        if ! grep -q "^${KEY}=" "$CONFIG_FILE"; then
            echo "$line" >> "$CONFIG_FILE"
            ok "Added new config key: $KEY"
            ADDED=$((ADDED + 1))
        fi
    done < "$TEMPLATE"
    if [[ $ADDED -eq 0 ]]; then
        ok "Config is up to date"
    fi
else
    warn "Template not found — skipping config migration"
fi

# --- Step 8: Update /usr/bin/update itself ---
header "Updating update command"
cat > /usr/bin/update << 'UPDATEEOF'
#!/bin/bash
set -euo pipefail
SOURCE_DIR="/opt/download-gateway-src"
if [[ ! -d "$SOURCE_DIR" ]]; then
    echo "ERROR: Source directory not found at $SOURCE_DIR"
    echo "Clone the repo there first: git clone <repo-url> $SOURCE_DIR"
    exit 1
fi
cd "$SOURCE_DIR"
exec bash deploy/scripts/update.sh "$@"
UPDATEEOF
chmod +x /usr/bin/update
ok "Update command refreshed"

# --- Step 9: Restart services & verify ---
header "Restarting services"
systemctl restart aria2.service
systemctl restart download-gateway-backend.service
sleep 2

for svc in aria2.service download-gateway-backend.service; do
    if ! systemctl is-active --quiet "$svc"; then
        fail "$svc failed to start!"
        systemctl status "$svc" --no-pager || true
        exit 1
    fi
done
ok "Services restarted"

# --- Summary ---
echo ""
echo -e "${GREEN}============================================${RESET}"
echo -e "${GREEN}  Update complete!${RESET}"
echo -e "${GREEN}============================================${RESET}"
echo ""
echo "  aria2:    $(systemctl is-active aria2.service)"
echo "  backend:  $(systemctl is-active download-gateway-backend.service)"
echo ""
echo "  Web UI: http://$(hostname -I | awk '{print $1}'):8000"
echo ""
