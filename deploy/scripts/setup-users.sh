#!/bin/bash
# Download Gateway - System User Setup
# Creates dedicated users for each service component

set -euo pipefail

echo "=== Creating Download Gateway system users ==="

# Create aria2 user (for download engine)
if ! id -u aria2 &>/dev/null; then
    useradd --system --no-create-home --shell /usr/sbin/nologin --comment "aria2 download daemon" aria2
    echo "[OK] Created user: aria2"
else
    echo "[SKIP] User aria2 already exists"
fi

# Create gateway user (for backend application)
if ! id -u gateway &>/dev/null; then
    useradd --system --no-create-home --shell /usr/sbin/nologin --comment "Download Gateway backend" gateway
    echo "[OK] Created user: gateway"
else
    echo "[SKIP] User gateway already exists"
fi

# Create directories with proper ownership
echo "=== Creating directories ==="

# aria2 directories
mkdir -p /var/lib/aria2 /var/log/aria2 /etc/aria2
chown aria2:aria2 /var/lib/aria2 /var/log/aria2
chown root:aria2 /etc/aria2
chmod 750 /var/lib/aria2 /var/log/aria2 /etc/aria2

# Create empty session file
touch /var/lib/aria2/aria2.session
chown aria2:aria2 /var/lib/aria2/aria2.session

# Add gateway user to aria2 group (so it can read and share write access to download files)
usermod -aG aria2 gateway

# Download directories: on a fresh rootfs where /downloads does not exist yet,
# create it with shared aria2 group write permissions (setgid). Leave existing
# or bind-mounted paths untouched so host ACLs are preserved.
if [[ ! -d /downloads ]]; then
    mkdir -p /downloads/{complete,incomplete,torrents,watch,metadata}
    chown -R aria2:aria2 /downloads
    chmod -R 2775 /downloads
    echo "[OK] Created /downloads with shared aria2 group permissions"
fi

# Ensure subdirectories exist (use gateway user — in unprivileged LXC, root inside
# the container is mapped to a non-root UID on the host and may lack write
# access to bind-mounted paths)
sudo -u gateway mkdir -p /downloads/{complete,incomplete,torrents,watch,metadata}

# Verify directories and permissions (W access check for service users)
echo "=== Verifying download directories access ==="
for dir in complete incomplete torrents watch metadata; do
    target="/downloads/$dir"
    if [ ! -d "$target" ]; then
        echo "ERROR: $target directory does not exist!"
        exit 1
    fi
    
    # Check if gateway user has write access
    if ! sudo -u gateway test -w "$target"; then
        echo "ERROR: User 'gateway' does not have write access to $target. Please verify host ACLs."
        exit 1
    fi
    
    # Check if aria2 user has write access
    if ! sudo -u aria2 test -w "$target"; then
        echo "ERROR: User 'aria2' does not have write access to $target. Please verify host ACLs."
        exit 1
    fi
    echo "[OK] Access verified for: $target"
done

# Application data directory
mkdir -p /opt/download-gateway/data
chown -R gateway:gateway /opt/download-gateway/data
chmod 750 /opt/download-gateway/data

# WireGuard config directory (readable/writable by gateway for server listing and configuration copying)
mkdir -p /etc/wireguard/configs
chown -R root:gateway /etc/wireguard
chmod 770 /etc/wireguard /etc/wireguard/configs
if [ -d /etc/wireguard/configs ]; then
    find /etc/wireguard/configs -type f -exec chmod 640 {} + 2>/dev/null || true
    find /etc/wireguard/configs -type f -exec chown root:gateway {} + 2>/dev/null || true
fi

echo "=== Done ==="
echo ""
echo "Users created:"
echo "  aria2   - Download engine daemon"
echo "  gateway - Backend application"
echo ""
echo "Directories created:"
echo "  /var/lib/aria2        - aria2 session data"
echo "  /var/log/aria2        - aria2 logs"
echo "  /etc/aria2            - aria2 configuration"
echo "  /downloads            - Download storage"
echo "  /opt/download-gateway - Application data"
echo "  /etc/wireguard        - VPN configurations"
