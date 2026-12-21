"""iptables-based VPN kill switch service."""

from __future__ import annotations

import structlog

from app.utils.process import run_command

log = structlog.get_logger(__name__)

# Marker comment and dedicated chains so we never flush unrelated firewall rules.
_MARKER = "DG_KILLSWITCH"
_CHAINS: dict[str, str] = {
    "INPUT": "DG_KILLSWITCH_IN",
    "FORWARD": "DG_KILLSWITCH_FWD",
    "OUTPUT": "DG_KILLSWITCH_OUT",
}


class KillSwitchService:
    """Manage dedicated iptables chains that block all traffic except through
    the WireGuard tunnel and the local LAN."""

    async def enable(
        self,
        lan_subnet: str,
        wg_interface: str,
        wg_port: int = 51820,
    ) -> None:
        """Install dedicated ``DG_KILLSWITCH_*`` chains at the top of filter chains."""
        # Remove any prior kill-switch chains/jumps without touching other rules.
        await self.disable()

        try:
            for chain in _CHAINS.values():
                await run_command("iptables", "-N", chain, sudo=True)

            rules: list[tuple[str, ...]] = [
                # -- loopback
                ("-A", _CHAINS["INPUT"], "-i", "lo", "-j", "ACCEPT"),
                ("-A", _CHAINS["OUTPUT"], "-o", "lo", "-j", "ACCEPT"),
                # -- established / related
                (
                    "-A", _CHAINS["INPUT"], "-m", "conntrack",
                    "--ctstate", "ESTABLISHED,RELATED", "-j", "ACCEPT",
                ),
                (
                    "-A", _CHAINS["OUTPUT"], "-m", "conntrack",
                    "--ctstate", "ESTABLISHED,RELATED", "-j", "ACCEPT",
                ),
                # -- LAN
                ("-A", _CHAINS["INPUT"], "-s", lan_subnet, "-j", "ACCEPT"),
                ("-A", _CHAINS["OUTPUT"], "-d", lan_subnet, "-j", "ACCEPT"),
                # -- WireGuard UDP (let the tunnel establish)
                ("-A", _CHAINS["OUTPUT"], "-p", "udp", "--dport", str(wg_port), "-j", "ACCEPT"),
                # -- all traffic through wg interface
                ("-A", _CHAINS["INPUT"], "-i", wg_interface, "-j", "ACCEPT"),
                ("-A", _CHAINS["OUTPUT"], "-o", wg_interface, "-j", "ACCEPT"),
                # -- drop everything else handled by the kill switch
                ("-A", _CHAINS["INPUT"], "-j", "DROP"),
                ("-A", _CHAINS["FORWARD"], "-j", "DROP"),
                ("-A", _CHAINS["OUTPUT"], "-j", "DROP"),
            ]

            for rule_args in rules:
                await run_command(
                    "iptables", *rule_args, "-m", "comment", "--comment", _MARKER, sudo=True
                )

            for parent, chain in _CHAINS.items():
                await run_command(
                    "iptables", "-I", parent, "1", "-j", chain,
                    "-m", "comment", "--comment", _MARKER,
                    sudo=True,
                )
        except Exception:
            await self.disable()
            raise

        log.info("killswitch_enabled", lan=lan_subnet, interface=wg_interface)

    async def disable(self) -> None:
        """Remove only kill-switch jumps and chains, leaving other rules intact."""
        for parent, chain in _CHAINS.items():
            # Remove duplicate jumps if present (capped to avoid infinite loops).
            for _ in range(16):
                res = await run_command(
                    "iptables", "-D", parent, "-j", chain,
                    "-m", "comment", "--comment", _MARKER,
                    sudo=True, check=False,
                )
                if res.returncode != 0:
                    break
            await run_command("iptables", "-F", chain, sudo=True, check=False)
            await run_command("iptables", "-X", chain, sudo=True, check=False)
        log.info("killswitch_disabled")

    async def is_enabled(self) -> bool:
        """Check whether jump rules for all kill-switch chains are installed."""
        result = await run_command("iptables-save", sudo=True, check=False)
        if result.returncode != 0:
            return False
        lines = result.stdout.splitlines()
        return all(
            any(
                line.startswith(f"-A {parent} ")
                and f"-j {chain}" in line
                and _MARKER in line
                for line in lines
            )
            for parent, chain in _CHAINS.items()
        )
