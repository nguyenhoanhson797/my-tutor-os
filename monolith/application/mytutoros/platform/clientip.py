"""The client address used for rate limits, honouring X-Forwarded-For only from the trusted proxy."""

import ipaddress


def client_ip(request):
    peer = request.client.host if request.client else "unknown"
    trusted = request.app.state.settings.trusted_proxy
    forwarded = request.headers.get("x-forwarded-for", "")
    if trusted and peer == trusted and forwarded:
        # The trusted proxy appends the address it saw, so the last entry is the real client.
        return forwarded.split(",")[-1].strip() or peer
    return peer


def source_key(address):
    """The rate-limit source for a client address: its IPv6 /64 network, else the address.

    A single IPv6 /64 holds 2^64 addresses, so keying sign-in limits on the full address
    would hand a rotating attacker a fresh budget per address. Sign-in limits key on the
    /64 instead; IPv4 addresses (and anything that is not an IP literal) are unchanged.
    """
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return address
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network(f"{ip}/64", strict=False).network_address)
    return str(ip)
