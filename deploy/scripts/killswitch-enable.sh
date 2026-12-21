#!/bin/bash
# VPN Kill Switch - Enable
# Blocks all internet traffic except through the VPN tunnel
# Allows LAN access for the web UI

set -euo pipefail

WG_IFACE="${WG_IFACE:-wg0}"
WG_PORT="${WG_PORT:-51820}"

# Auto-detect default interface and its subnet to prevent lockouts on non-standard subnets
DEFAULT_IFACE=$(ip route | grep default | awk '{print $5}' | head -n1 || echo "")
DETECTED_SUBNET=""
if [[ -n "$DEFAULT_IFACE" ]]; then
    DETECTED_SUBNET=$(ip route | grep "$DEFAULT_IFACE" | grep -v default | grep link | awk '{print $1}' | head -n1 || echo "")
fi

LAN_SUBNET="${LAN_SUBNET:-${DETECTED_SUBNET:-192.168.1.0/24}}"

MARKER="DG_KILLSWITCH"
CHAIN_IN="DG_KILLSWITCH_IN"
CHAIN_FWD="DG_KILLSWITCH_FWD"
CHAIN_OUT="DG_KILLSWITCH_OUT"

echo "[Kill Switch] Enabling..."

# Remove any prior kill-switch jumps/chains without flushing unrelated rules
for pair in "INPUT:$CHAIN_IN" "FORWARD:$CHAIN_FWD" "OUTPUT:$CHAIN_OUT"; do
    parent="${pair%%:*}"
    chain="${pair##*:}"
    while iptables -D "$parent" -j "$chain" -m comment --comment "$MARKER" 2>/dev/null; do :; done
    iptables -F "$chain" 2>/dev/null || true
    iptables -X "$chain" 2>/dev/null || true
    iptables -N "$chain"
done

# Allow loopback (required for local services)
iptables -A "$CHAIN_IN" -i lo -j ACCEPT -m comment --comment "$MARKER"
iptables -A "$CHAIN_OUT" -o lo -j ACCEPT -m comment --comment "$MARKER"

# Allow established/related connections
iptables -A "$CHAIN_IN" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT -m comment --comment "$MARKER"
iptables -A "$CHAIN_OUT" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT -m comment --comment "$MARKER"

# Allow LAN access (web UI, SSH, etc.)
iptables -A "$CHAIN_IN" -s "$LAN_SUBNET" -j ACCEPT -m comment --comment "$MARKER"
iptables -A "$CHAIN_OUT" -d "$LAN_SUBNET" -j ACCEPT -m comment --comment "$MARKER"

# Allow WireGuard UDP handshake to VPN server
iptables -A "$CHAIN_OUT" -p udp --dport "$WG_PORT" -j ACCEPT -m comment --comment "$MARKER"

# Allow all traffic through VPN tunnel interface (includes DNS)
iptables -A "$CHAIN_IN" -i "$WG_IFACE" -j ACCEPT -m comment --comment "$MARKER"
iptables -A "$CHAIN_OUT" -o "$WG_IFACE" -j ACCEPT -m comment --comment "$MARKER"

# Drop everything else in dedicated kill-switch chains
iptables -A "$CHAIN_IN" -j DROP -m comment --comment "$MARKER"
iptables -A "$CHAIN_FWD" -j DROP -m comment --comment "$MARKER"
iptables -A "$CHAIN_OUT" -j DROP -m comment --comment "$MARKER"

# Jump to kill-switch chains first
iptables -I INPUT 1 -j "$CHAIN_IN" -m comment --comment "$MARKER"
iptables -I FORWARD 1 -j "$CHAIN_FWD" -m comment --comment "$MARKER"
iptables -I OUTPUT 1 -j "$CHAIN_OUT" -m comment --comment "$MARKER"

echo "[Kill Switch] Enabled. All non-VPN traffic is blocked."
echo "[Kill Switch] LAN subnet: $LAN_SUBNET"
echo "[Kill Switch] VPN interface: $WG_IFACE"
