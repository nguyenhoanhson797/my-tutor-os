"""Network security utilities for partner channels — SSRF protection.

Stricter than ``mytutoros.services.mcp.network`` (which deliberately allows
RFC1918 because MCP servers are often LAN-hosted): channel media URLs come
from external IM platforms, so every private/internal range is blocked.

Ported from nanobot's ``security/network.py``, trimmed to what channels use.
"""

from __future__ import annotations

import asyncio
from contextlib import suppress
import ipaddress
import socket
from urllib.parse import urlparse

import aiohttp

_BLOCKED_NETWORKS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),  # carrier-grade NAT
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),  # link-local / cloud metadata
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),  # unique local
    ipaddress.ip_network("fe80::/10"),  # link-local v6
]


def _normalize_addr(
    addr: ipaddress.IPv4Address | ipaddress.IPv6Address,
) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    """Normalize IPv6-mapped IPv4 addresses (``::ffff:127.0.0.1``) to IPv4."""
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        return addr.ipv4_mapped
    return addr


def _is_private(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    normalized = _normalize_addr(addr)
    return any(normalized in net for net in _BLOCKED_NETWORKS)


def _is_allowed_loopback_target(
    hostname: str,
    addrs: list[ipaddress.IPv4Address | ipaddress.IPv6Address],
) -> bool:
    if not addrs or not all(_normalize_addr(addr).is_loopback for addr in addrs):
        return False
    normalized = hostname.rstrip(".").lower()
    if normalized == "localhost":
        return True
    with suppress(ValueError):
        return ipaddress.ip_address(hostname).is_loopback
    return False


def validate_url_target(url: str, *, allow_loopback: bool = False) -> tuple[bool, str]:
    """Validate a URL is safe to fetch: scheme, hostname, and resolved IPs.

    ``allow_loopback`` is intentionally narrow: it only permits literal
    loopback hosts (localhost, 127.0.0.0/8, ::1) when every resolved address
    is loopback. It does not allow RFC1918, link-local, metadata, or public
    DNS names that happen to resolve to loopback.

    Returns (ok, error_message). When ok is True, error_message is empty.
    """
    try:
        p = urlparse(url)
    except Exception as e:
        return False, str(e)

    if p.scheme not in ("http", "https"):
        return False, f"Only http/https allowed, got '{p.scheme or 'none'}'"
    if not p.netloc:
        return False, "Missing domain"

    hostname = p.hostname
    if not hostname:
        return False, "Missing hostname"

    try:
        infos = socket.getaddrinfo(hostname, None, socket.AF_UNSPEC, socket.SOCK_STREAM)
    except socket.gaierror:
        return False, f"Cannot resolve hostname: {hostname}"

    addrs: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = []
    for info in infos:
        try:
            addr = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        addrs.append(addr)
    if allow_loopback and _is_allowed_loopback_target(hostname, addrs):
        return True, ""
    for addr in addrs:
        if _is_private(addr):
            return False, f"Blocked: {hostname} resolves to private/internal address {addr}"

    return True, ""


class PinnedResolver(aiohttp.abc.AbstractResolver):
    """An aiohttp resolver that connects only to addresses it has itself judged.

    ``validate_url_target`` resolves a hostname and refuses private ranges, but the HTTP
    client then resolves the same name again to connect: an answer that flips between the
    two (DNS rebinding) reaches the blocked range. This resolver removes the second,
    unjudged lookup from the connect path: each connection resolves the host once through
    it, every answer must be non-private (the same ranges ``validate_url_target`` blocks),
    and the validated addresses are what aiohttp dials. The original hostname stays the
    request host and, through aiohttp's ``server_hostname``, the TLS name, so certificate
    verification is unchanged. No loopback allowance: channel media URLs are external.
    """

    def __init__(self, *, lookup=None):
        # ``lookup(host, port, family, type)`` mirrors ``socket.getaddrinfo``; injectable
        # for tests. The default resolves through the system resolver off the event loop.
        self._lookup = lookup or socket.getaddrinfo

    async def resolve(self, host, port=0, family=socket.AF_INET):
        try:
            infos = await asyncio.to_thread(
                self._lookup, host, port or None, family, socket.SOCK_STREAM
            )
        except (OSError, UnicodeError) as exc:
            raise OSError(f"Cannot resolve hostname: {host}") from exc
        results = []
        seen = set()
        for info in infos:
            try:
                addr = ipaddress.ip_address(str(info[4][0]).split("%")[0])
            except (ValueError, IndexError, TypeError) as exc:
                raise OSError(f"Cannot resolve hostname: {host}") from exc
            if _is_private(addr):
                raise OSError(f"Blocked: {host} resolves to a private/internal address")
            text = str(addr)
            if text in seen:
                continue
            seen.add(text)
            results.append(
                {
                    "hostname": host,
                    "host": text,
                    "port": port,
                    "family": socket.AF_INET6 if addr.version == 6 else socket.AF_INET,
                    "proto": 0,
                    "flags": 0,
                }
            )
        if not results:
            raise OSError(f"Cannot resolve hostname: {host}")
        return results

    async def close(self):
        pass
