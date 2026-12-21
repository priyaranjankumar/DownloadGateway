#!/bin/bash
# VPN Kill Switch - Disable
# Restores normal network access

set -euo pipefail

MARKER="DG_KILLSWITCH"
echo "[Kill Switch] Disabling..."

# Remove only dedicated kill-switch jumps and chains; preserve unrelated rules
for pair in "INPUT:DG_KILLSWITCH_IN" "FORWARD:DG_KILLSWITCH_FWD" "OUTPUT:DG_KILLSWITCH_OUT"; do
    parent="${pair%%:*}"
    chain="${pair##*:}"
    while iptables -D "$parent" -j "$chain" -m comment --comment "$MARKER" 2>/dev/null; do :; done
    iptables -F "$chain" 2>/dev/null || true
    iptables -X "$chain" 2>/dev/null || true
done

echo "[Kill Switch] Disabled. Normal network access restored."
