# Surfshark WireGuard Configuration Files

## Setup Instructions

1. **Log in** to your Surfshark account at https://surfshark.com/
2. Navigate to **VPN → Manual setup**
3. Select **Desktop or mobile** → click **WireGuard**
4. Generate a key pair if you don't have one (save the private key immediately!)
5. Download config files for your preferred server locations

## File Naming Convention

Rename downloaded config files to follow this pattern:

```
surfshark-{country_code}-{city_code}.conf
```

### Examples:
```
surfshark-us-nyc.conf     # USA - New York
surfshark-us-lax.conf     # USA - Los Angeles
surfshark-de-fra.conf     # Germany - Frankfurt
surfshark-de-ber.conf     # Germany - Berlin
surfshark-nl-ams.conf     # Netherlands - Amsterdam
surfshark-uk-lon.conf     # UK - London
surfshark-sg-sng.conf     # Singapore
surfshark-jp-tok.conf     # Japan - Tokyo
surfshark-in-mum.conf     # India - Mumbai
surfshark-in-chn.conf     # India - Chennai
surfshark-ca-mon.conf     # Canada - Montreal
surfshark-au-syd.conf     # Australia - Sydney
surfshark-se-sto.conf     # Sweden - Stockholm
surfshark-ch-zur.conf     # Switzerland - Zurich
surfshark-br-sao.conf     # Brazil - São Paulo
```

## Placement

Open **VPN Manager → Upload** over a trusted HTTPS connection. Select up to
32 single-peer WireGuard client profiles, each at most 10 KiB. These files
contain private keys. Uploading a profile does not connect to it.

Use letters, digits, underscores, dots and hyphens in filenames. Start with
a letter, digit or underscore. The interface name (usually `wg0.conf`) is
reserved. Duplicate names are rejected. To replace a profile, disconnect
from it and delete it before uploading a new copy.

The web uploader accepts the fields in the example below plus `MTU`,
`ListenPort` and `PresharedKey`. Use one line per field and comma-separated
IP lists. The uploader strips comments and rejects scripts, unknown fields
and multiple peers.

## Config File Structure

Each file should look like:
```ini
[Interface]
PrivateKey = <your_private_key>
Address = 10.14.0.2/16
DNS = 162.252.172.57, 149.154.159.92

[Peer]
PublicKey = <server_public_key>
AllowedIPs = 0.0.0.0/0
Endpoint = xx-xxx.prod.surfshark.com:51820
PersistentKeepalive = 25
```

## Important Notes

- The **PrivateKey** must be the same across all config files (it's YOUR key)
- The **PublicKey** and **Endpoint** differ per server
- **DNS** servers are Surfshark's own (prevents DNS leaks)
- **AllowedIPs = 0.0.0.0/0** routes ALL traffic through the VPN
- Default port is **51820/UDP**

## Permissions

The service creates uploaded profiles with mode `0600` in
`/etc/wireguard/configs/`. For manual installation, use the installer's
`root:gateway` ownership and mode `0640` so the service can read the file.
