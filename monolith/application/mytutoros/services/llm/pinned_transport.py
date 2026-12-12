"""An HTTP transport that connects only to an address it has itself checked.

The endpoint check (``platform/agent/network_guard.py``) resolves a hostname and refuses a blocked
range, but the HTTP client then resolves the same name again to connect. A DNS answer that changes
between the two (rebinding) reaches a blocked range. This transport removes the second lookup: for
each request it resolves the host once, requires every address in the answer to be public (the
same rule as the check), and connects to the first one that accepts a connection. The original
host stays in the ``Host`` header and, through the ``sni_hostname`` extension, in the TLS server
name, so certificate verification is unchanged.

It is used for member-set (BYOK) endpoints only. It does not follow redirects (the client is built
with ``follow_redirects=False``), and it never resolves an address literal.

:func:`pinned_sync_transport` is the same transport for a synchronous client (the settings
test-connection probe), where the async variant cannot be used.

One pool per client talks to one configured host, so connections are not shared across hosts.
"""

from __future__ import annotations

import asyncio
import importlib
import ipaddress
import socket


def pinned_transport(client_class, *, resolver=None, inner=None):
    """A transport for ``client_class`` (the SDK client class: httpx or httpx2 flavoured).

    ``resolver(host, port)`` returns ``getaddrinfo``-style tuples; ``inner`` is the transport that
    performs the connection (default: the library's own, with the SDK's connection limits).
    """
    base = next(c for c in client_class.__mro__ if c.__name__ == "AsyncClient")
    library = importlib.import_module(base.__module__.split(".")[0])
    resolve = resolver or _resolve

    class PinnedTransport(library.AsyncBaseTransport):
        def __init__(self):
            self._inner = inner or library.AsyncHTTPTransport(
                limits=library.Limits(max_connections=1000, max_keepalive_connections=100)
            )

        async def handle_async_request(self, request):
            host = request.url.host
            default_port = 443 if request.url.scheme == "https" else 80
            try:
                addresses = await _validated(resolve, host, request.url.port or default_port)
            except PinnedRefusal as refusal:
                raise library.ConnectError(str(refusal)) from None
            request.extensions = {**request.extensions, "sni_hostname": host}
            error = None
            for address in addresses:
                request.url = request.url.copy_with(host=address)
                try:
                    return await self._inner.handle_async_request(request)
                except library.ConnectError as exc:
                    error = exc
            raise error

        async def aclose(self):
            await self._inner.aclose()

    return PinnedTransport()


def pinned_sync_transport(client_class, *, resolver=None, inner=None):
    """The synchronous twin of :func:`pinned_transport`, for a sync ``httpx.Client``.

    ``client_class`` is the sync client class (``httpx.Client``); ``resolver`` and ``inner``
    mean the same as there. The settings test-connection probe connects through this so its
    connect goes to the address the endpoint check judged, never to a second DNS answer.
    """
    base = next(c for c in client_class.__mro__ if c.__name__ == "Client")
    # A test double may replace the client class wholesale; only trust the derivation when the
    # class really comes from an HTTP library module.
    top = base.__module__.split(".")[0]
    library = importlib.import_module(top if top in {"httpx", "httpx2"} else "httpx")
    resolve = resolver or _resolve

    class PinnedSyncTransport(library.BaseTransport):
        def __init__(self):
            self._inner = inner or library.HTTPTransport(
                limits=library.Limits(max_connections=1000, max_keepalive_connections=100)
            )

        def handle_request(self, request):
            host = request.url.host
            default_port = 443 if request.url.scheme == "https" else 80
            try:
                addresses = _validated_sync(resolve, host, request.url.port or default_port)
            except PinnedRefusal as refusal:
                raise library.ConnectError(str(refusal)) from None
            request.extensions = {**request.extensions, "sni_hostname": host}
            error = None
            for address in addresses:
                request.url = request.url.copy_with(host=address)
                try:
                    return self._inner.handle_request(request)
                except library.ConnectError as exc:
                    error = exc
            raise error

        def close(self):
            self._inner.close()

    return PinnedSyncTransport()


def _resolve(host, port):
    return socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)


def _judge(addresses):
    """Every address must be public, else the whole request is refused."""
    from mytutoros.platform.agent import network_guard

    if any(network_guard.is_blocked(address) for address in addresses):
        raise PinnedRefusal("the endpoint resolved to a blocked address")
    return [str(address) for address in addresses]


def _validated_sync(resolver, host, port):
    """Resolve once, synchronously; every answer must be public. Raises ``PinnedRefusal``."""
    from mytutoros.platform.agent import network_guard

    try:
        literal = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        try:
            infos = resolver(host, port)
            addresses = network_guard.addresses_from(infos)
        except (OSError, UnicodeError, network_guard.UnsafeUrl):
            raise PinnedRefusal("the endpoint did not resolve to a usable address") from None
    else:
        addresses = [literal]
    return _judge(addresses)


async def _validated(resolver, host, port):
    """Resolve once; every answer must be public, else the whole request is refused.

    An address literal is not looked up, only judged. Raises ``PinnedRefusal``.
    """
    from mytutoros.platform.agent import network_guard

    try:
        literal = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        try:
            infos = await asyncio.get_running_loop().run_in_executor(None, resolver, host, port)
            addresses = network_guard.addresses_from(infos)
        except (OSError, UnicodeError, network_guard.UnsafeUrl):
            raise PinnedRefusal("the endpoint did not resolve to a usable address") from None
    else:
        addresses = [literal]
    return _judge(addresses)


class PinnedRefusal(OSError):
    """The host did not resolve to public addresses only. Carries no host, address or URL."""
