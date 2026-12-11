"""Base-URL safety for BYOK provider endpoints (review gate P2, P4).

A workspace admin may point a provider at a custom base URL. Left unchecked, that URL turns the
server into a proxy for anything it can reach: loopback services, the cloud metadata endpoint,
other tenants' private networks, or an internal admin API. So a URL is accepted only when it is
plain HTTPS and every address its host resolves to is public.

The check runs twice by design: on save (so the admin is told immediately) and again immediately
before a connection is opened (so a DNS record that changed after the save, a rebind, cannot pass).
"""

from dataclasses import dataclass
import ipaddress
import logging
import socket
from urllib.parse import urlsplit

from mytutoros.platform.errors import PlatformError

logger = logging.getLogger(__name__)

ALLOWED_SCHEMES = frozenset({"https"})
BLOCKED_V4 = (
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
)
BLOCKED_V6 = (
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("ff00::/8"),
    ipaddress.ip_network("2001:db8::/32"),
)
METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "instance-data",
        "169.254.169.254",
        "fd00:ec2::254",
    }
)


@dataclass(frozen=True)
class UrlPolicy:
    """What a valid provider base URL may look like."""

    max_length: int = 500
    max_addresses: int = 32


class UnsafeUrl(ValueError):
    """The URL is unacceptable. The message never contains the URL, because it may carry data."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


#: Refusals that depend on what DNS answered or on the network's address plan. They are one
#: reason to a member: telling "resolves into a blocked range" from "does not resolve" would let
#: any member map the server's network by submitting hostnames. Every other reason is a fact
#: about the text the member typed (scheme, credentials, port, length) and stays specific so the
#: form can say what to fix.
NETWORK_REASONS = frozenset(
    {"private_address", "unresolvable", "too_many_addresses", "metadata_host"}
)
GENERIC_REASON = "not_allowed"


def member_reason(reason):
    """The reason a member may see for an internal one."""
    return GENERIC_REASON if reason in NETWORK_REASONS else reason


def _log_refusal(reason, url):
    """Keep the specific reason for the operator. Host only: never the path, query or userinfo."""
    try:
        host = urlsplit(str(url or "")).hostname or ""
    except ValueError:
        host = ""
    logger.warning("provider endpoint refused: reason=%s host=%.100r", reason, host)


def _invalid(reason, *, field="base_url"):
    raise PlatformError(
        "validation_error",
        "This base URL is not allowed",
        details={"fields": {field: "invalid"}, "reason": member_reason(reason)},
    )


def _system_resolver(host):
    """The default resolver: ``socket.getaddrinfo`` needs a port, the injected contract does not."""
    return socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)


def addresses_from(infos, *, policy=None):
    """Parse a resolver answer into addresses, capped so a hostile answer cannot stall us."""
    policy = policy or UrlPolicy()
    addresses = []
    for info in infos:
        value = info[4][0] if isinstance(info, tuple) else info
        try:
            addresses.append(ipaddress.ip_address(str(value).split("%")[0]))
        except ValueError:
            raise UnsafeUrl("unresolvable") from None
        if len(addresses) > policy.max_addresses:
            raise UnsafeUrl("too_many_addresses")
    if not addresses:
        raise UnsafeUrl("unresolvable")
    return addresses


def _addresses(host, *, resolver, policy):
    """Every address the host resolves to."""
    try:
        infos = resolver(host)
    except (OSError, UnicodeError):
        raise UnsafeUrl("unresolvable") from None
    return addresses_from(infos, policy=policy)


def _blocked(address):
    if isinstance(address, ipaddress.IPv6Address):
        mapped = address.ipv4_mapped
        if mapped is not None:
            return any(mapped in network for network in BLOCKED_V4)
        return any(address in network for network in BLOCKED_V6)
    return any(address in network for network in BLOCKED_V4)


is_blocked = _blocked


def check_url(url, *, resolver=None, policy=None):
    """Return the normalised URL or raise ``UnsafeUrl``. ``resolver`` exists for tests."""
    policy = policy or UrlPolicy()
    text = str(url or "").strip()
    if not text:
        raise UnsafeUrl("required")
    if len(text) > policy.max_length:
        raise UnsafeUrl("too_long")
    parts = urlsplit(text)
    if parts.scheme.lower() not in ALLOWED_SCHEMES:
        raise UnsafeUrl("https_only")
    if not parts.hostname:
        raise UnsafeUrl("missing_host")
    if parts.username or parts.password:
        raise UnsafeUrl("credentials")
    if parts.query or parts.fragment:
        raise UnsafeUrl("query_or_fragment")
    if parts.hostname.lower() in METADATA_HOSTS:
        raise UnsafeUrl("metadata_host")
    try:
        port = parts.port
    except ValueError:
        raise UnsafeUrl("bad_port") from None
    if port is not None and not 1 <= port <= 65535:
        raise UnsafeUrl("bad_port")
    resolve = resolver or _system_resolver
    try:
        literal = ipaddress.ip_address(parts.hostname)
    except ValueError:
        addresses = _addresses(parts.hostname, resolver=resolve, policy=policy)
    else:
        # An address literal is never handed to DNS: a resolver could otherwise answer for
        # something we should have judged directly.
        addresses = [literal]
    for address in addresses:
        if _blocked(address):
            raise UnsafeUrl("private_address")
    return text


def validate_base_url(url, *, resolver=None, policy=None):
    """Route helper: turn a refusal into the platform 422 with a field the screen can mark."""
    try:
        return check_url(url, resolver=resolver, policy=policy)
    except UnsafeUrl as exc:
        _log_refusal(exc.reason, url)
        _invalid(exc.reason)


def require_safe_endpoint(url, *, resolver=None):
    """Pre-connection check. A URL that fails here is a configuration error, not a form error."""
    try:
        return check_url(url, resolver=resolver)
    except UnsafeUrl as exc:
        _log_refusal(exc.reason, url)
        raise PlatformError(
            "provider_unavailable",
            "The configured provider endpoint is not allowed",
            details={"reason": "unsafe_endpoint"},
        ) from None
