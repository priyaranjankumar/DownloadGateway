"""Parse uploaded client profiles as data, never as wg-quick scripts."""

import base64
import ipaddress
import re

MAX_CONFIG_SIZE = 10 * 1024

_REQUIRED = {
    "Interface": {"PrivateKey", "Address"},
    "Peer": {"PublicKey", "Endpoint", "AllowedIPs"},
}
_OPTIONAL = {
    "Interface": {"DNS", "MTU", "ListenPort"},
    "Peer": {"PresharedKey", "PersistentKeepalive"},
}


def _number(value: str, minimum: int = 0) -> None:
    if not re.fullmatch(r"[0-9]{1,5}", value) or not minimum <= int(value) <= 65535:
        raise ValueError("Invalid number")


def _endpoint(value: str) -> None:
    host, _, port = value.rpartition(":")
    _number(port, 1)
    if host.startswith("[") and host.endswith("]") and "%" not in host:
        ipaddress.IPv6Address(host[1:-1])
    elif len(host) > 253 or not all(
        re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
        for label in host.split(".")
    ):
        raise ValueError("Invalid endpoint")


def _validate_value(key: str, value: str) -> None:
    if key.endswith("Key"):
        raw = base64.b64decode(value, validate=True)
        if len(raw) != 32 or base64.b64encode(raw).decode() != value:
            raise ValueError("Invalid key")
    elif key in {"Address", "DNS", "AllowedIPs"}:
        for part in value.split(","):
            item = part.strip()
            if not re.fullmatch(r"[0-9A-Fa-f:.]+(?:/[0-9]{1,3})?", item):
                raise ValueError("Invalid IP")
            if key == "DNS":
                ipaddress.ip_address(item)
            else:
                ipaddress.ip_interface(item)
    elif key == "Endpoint":
        _endpoint(value)
    else:
        _number(value, 576 if key == "MTU" else 0)


def _looks_like_placeholder(value: str) -> bool:
    low = value.lower()
    return (
        not value
        or ("<" in value and ">" in value)
        or any(tok in low for tok in ("insert", "your_private", "private_key", "replace"))
    )


def parse_profile(content: bytes, fallback_private_key: str | None = None) -> bytes:
    """Return a canonical single-peer config without comments or unknown directives."""
    if len(content) > MAX_CONFIG_SIZE:
        raise ValueError("Each config must be at most 10 KiB")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("Expected a UTF-8 WireGuard config") from None

    sections: dict[str, dict[str, str]] = {}
    section = ""
    for raw in text.splitlines():
        line = raw.partition("#")[0].strip()
        if not line:
            continue
        if line in ("[Interface]", "[Peer]"):
            section = line[1:-1]
            if section in sections:
                raise ValueError("Expected one interface and one peer")
            sections[section] = {}
            continue
        key, sep, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not section or not sep or key not in _REQUIRED[section] | _OPTIONAL[section]:
            raise ValueError("Unsupported WireGuard directive or section")
        if key in sections[section]:
            raise ValueError(f"Duplicate {key} field")
        if key == "PrivateKey" and fallback_private_key and _looks_like_placeholder(value):
            value = fallback_private_key.strip()
        try:
            _validate_value(key, value)
        except ValueError:
            if key == "PrivateKey" and _looks_like_placeholder(value):
                raise ValueError(
                    "PrivateKey contains a placeholder — replace it with your WireGuard private key or save a default key in VPN Manager"
                ) from None
            raise ValueError(f"Invalid {key} field") from None
        sections[section][key] = value

    lines = []
    for name, required in _REQUIRED.items():
        fields = sections.get(name, {})
        if not required.issubset(fields):
            raise ValueError(f"Missing required fields in [{name}]")
        lines.append(f"[{name}]")
        lines.extend(f"{key} = {value}" for key, value in fields.items())
    return ("\n".join(lines) + "\n").encode()
