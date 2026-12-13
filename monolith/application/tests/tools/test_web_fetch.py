"""Unit tests for the ``web_fetch`` tool's pure helpers."""

from __future__ import annotations

import asyncio
import ipaddress
from pathlib import Path
import re
import socket

import httpx
import pytest

from mytutoros.tools.web_fetch import (
    DEFAULT_MAX_CHARS,
    FetchOutcome,
    _default_client_factory,
    _extract_readable,
    _is_disallowed_host,
    _is_disallowed_ip,
    fetch_url_as_markdown,
)

_ARTICLE_FIXTURE = Path(__file__).parents[1] / "fixtures" / "web" / "vector_article.html"

# ---------------------------------------------------------------------------
# Host validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "host",
    [
        "127.0.0.1",
        "localhost",
        "10.0.0.1",
        "192.168.1.1",
        "169.254.1.1",
        "::1",
        "[::1]",
        "metadata.local",
    ],
)
def test_is_disallowed_host_blocks_private_addresses(host: str) -> None:
    assert _is_disallowed_host(host) is True, f"{host!r} should be disallowed"


def _dns_rows(*addresses: str) -> list[tuple]:
    return [
        (
            socket.AF_INET6 if ":" in address else socket.AF_INET,
            socket.SOCK_STREAM,
            socket.IPPROTO_TCP,
            "",
            (address, 0, 0, 0) if ":" in address else (address, 0),
        )
        for address in addresses
    ]


def test_is_disallowed_host_allows_public_hostname(monkeypatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _host, _port: _dns_rows("93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"),
    )

    assert _is_disallowed_host("public.example") is False


def test_mixed_public_and_private_dns_answers_are_blocked(monkeypatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _host, _port: _dns_rows("2001::1", "93.184.216.34"),
    )

    assert _is_disallowed_host("mixed.example") is True


def test_all_unsafe_dns_answers_are_blocked(monkeypatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _host, _port: _dns_rows("127.0.0.1", "169.254.169.254", "2001::1"),
    )

    assert _is_disallowed_host("unsafe.example") is True


@pytest.mark.parametrize(
    ("host", "disallowed"),
    [("8.8.8.8", False), ("127.0.0.1", True), ("169.254.169.254", True), ("::1", True)],
)
def test_ip_literal_validation_is_unchanged(host: str, disallowed: bool) -> None:
    assert _is_disallowed_host(host) is disallowed


# ---------------------------------------------------------------------------
# HTML readability extraction
# ---------------------------------------------------------------------------


def test_extract_readable_strips_scripts_and_styles() -> None:
    html = """
    <html><head><title>Hello</title><style>body {color:red;}</style></head>
    <body><p>Visible.</p><script>alert('no');</script></body></html>
    """
    title, body = _extract_readable(html)
    assert title == "Hello"
    assert "Visible." in body
    assert "alert" not in body
    assert "color:red" not in body
    # Title is prepended as h1 markdown
    assert body.startswith("# Hello")


def test_extract_readable_prefers_article_over_navigation_chrome() -> None:
    html = """
    <html><head><title>Research note</title></head><body>
      <nav>Home Products Pricing</nav>
      <main><article><h1>Reward models</h1><p>Pairwise comparisons.</p></article></main>
      <footer>Legal sitemap</footer>
    </body></html>
    """
    title, body = _extract_readable(html)
    assert title == "Research note"
    assert "Reward models" in body
    assert "Pairwise comparisons" in body
    assert "Products Pricing" not in body
    assert "Legal sitemap" not in body


def test_extract_readable_keeps_fixture_heading_hierarchy_without_page_chrome() -> None:
    title, body = _extract_readable(_ARTICLE_FIXTURE.read_text(encoding="utf-8"))

    assert title == "Transformer (deep learning)"
    assert re.findall(r"^#{1,6} .+$", body, re.MULTILINE) == [
        "# Transformer (deep learning)",
        "## History",
        "### Predecessors",
        "## Applications",
    ]
    assert "Jump to content" not in body
    assert "Toggle History subsection" not in body
    assert "Privacy policy" not in body
    assert "navigation footer" not in body
    assert "Vector/Parsoid" not in body


def test_extract_readable_passes_through_plain_text() -> None:
    title, body = _extract_readable("Plain text payload\nwith two lines.")
    assert title == ""
    assert "Plain text payload" in body
    assert "with two lines" in body


# ---------------------------------------------------------------------------
# Top-level fetch — uses injected client_factory so no real network I/O.
# ---------------------------------------------------------------------------


class _StubResponse:
    def __init__(
        self,
        *,
        body: bytes = b"<html><title>T</title><body><p>x</p></body></html>",
        status: int = 200,
        url: str = "https://example.com/p",
        encoding: str = "utf-8",
        headers: dict[str, str] | None = None,
    ) -> None:
        self._body = body
        self.status_code = status
        self.url = url
        self.encoding = encoding
        self.headers = headers or {"content-type": "text/html; charset=utf-8"}

    async def aiter_bytes(self):
        yield self._body

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class _StubAsyncClient:
    def __init__(self, response: _StubResponse) -> None:
        self._response = response
        self.requests = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    def stream(self, method, url, **kwargs):
        self.requests.append((method, url, kwargs))
        outer = self

        class _Ctx:
            async def __aenter__(self):
                return outer._response

            async def __aexit__(self, exc_type, exc, tb):
                return False

        return _Ctx()


def _factory_returning(response: _StubResponse):
    def _factory(*, timeout: float, user_agent: str):
        return _StubAsyncClient(response)

    return _factory


@pytest.mark.asyncio
async def test_fetch_rejects_unsupported_scheme() -> None:
    outcome = await fetch_url_as_markdown("ftp://example.com/x")
    assert outcome.ok is False
    assert "scheme" in outcome.error.lower()


@pytest.mark.asyncio
async def test_fetch_rejects_private_host() -> None:
    outcome = await fetch_url_as_markdown("http://127.0.0.1/x")
    assert outcome.ok is False
    assert "private" in outcome.error.lower() or "loopback" in outcome.error.lower()


# Bypass DNS in every stubbed-network test — the validator is treated as
# trusted here because ``client_factory`` already pins the response.
_ALLOW_ALL = lambda host: False  # noqa: E731 — single-use stub


@pytest.mark.asyncio
async def test_fetch_extracts_html_via_stubbed_client() -> None:
    outcome = await fetch_url_as_markdown(
        "https://example.com/p",
        client_factory=_factory_returning(_StubResponse()),
        host_validator=_ALLOW_ALL,
    )
    assert outcome.ok is True
    assert outcome.title == "T"
    assert "x" in outcome.markdown


@pytest.mark.asyncio
async def test_default_fetch_connects_by_hostname_not_by_address(
    monkeypatch,
) -> None:
    """The request must keep the hostname, even though DNS was checked.

    Substituting the validated IP into the URL would break TLS certificate
    verification, and behind an HTTP proxy it fails outright — there the proxy
    resolves the name, so an address chosen here is not the one connected to.
    """
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _host, _port: _dns_rows("93.184.216.34"),
    )
    client = _StubAsyncClient(_StubResponse())

    outcome = await fetch_url_as_markdown(
        "https://example.com/p",
        client_factory=lambda **_kwargs: client,
    )

    assert outcome.ok is True
    _method, request_url, kwargs = client.requests[0]
    assert request_url == "https://example.com/p"
    assert "Host" not in kwargs["headers"]
    # Redirects are followed by hand so each hop is validated before it is
    # contacted; letting the client follow them would skip that check.
    assert kwargs["follow_redirects"] is False


@pytest.mark.asyncio
async def test_default_fetch_revalidates_redirect_before_connecting(monkeypatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _host, _port: _dns_rows("93.184.216.34"),
    )
    client = _StubAsyncClient(
        _StubResponse(
            status=302,
            headers={"location": "http://127.0.0.1/private"},
        )
    )

    outcome = await fetch_url_as_markdown(
        "https://example.com/p",
        client_factory=lambda **_kwargs: client,
    )

    assert outcome.ok is False
    assert "Redirect to private/loopback host blocked" in outcome.error
    assert len(client.requests) == 1


@pytest.mark.asyncio
async def test_fetch_truncates_at_max_chars() -> None:
    big_body = b"<html><body>" + (b"a" * 5000) + b"</body></html>"
    outcome = await fetch_url_as_markdown(
        "https://example.com/big",
        max_chars=200,
        client_factory=_factory_returning(_StubResponse(body=big_body)),
        host_validator=_ALLOW_ALL,
    )
    assert outcome.ok is True
    assert outcome.truncated is True
    assert outcome.markdown.endswith("…[truncated]")
    assert len(outcome.markdown) <= 220  # cap + marker headroom


# "喆" is outside GB2312, so pages labelled gb2312 only render it when the
# label is decoded as its GBK superset, as browsers do.
_GBK_TEXT = "傅里叶变换将信号分解为不同频率的正弦波。——喆"


@pytest.mark.parametrize(
    "meta",
    [
        '<meta charset="gbk">',
        '<meta http-equiv="Content-Type" content="text/html; charset=gb2312">',
    ],
)
@pytest.mark.asyncio
async def test_fetch_honours_meta_charset_when_header_has_none(meta: str) -> None:
    body = f"<html><head>{meta}<title>笔记</title></head><body><p>{_GBK_TEXT}</p></body></html>"
    response = _StubResponse(
        body=body.encode("gbk"),
        headers={"content-type": "text/html"},
    )

    outcome = await fetch_url_as_markdown(
        "https://example.com/gbk",
        client_factory=_factory_returning(response),
        host_validator=_ALLOW_ALL,
    )

    assert outcome.ok is True
    assert outcome.title == "笔记"
    assert _GBK_TEXT in outcome.markdown
    assert "�" not in outcome.markdown


@pytest.mark.asyncio
async def test_fetch_header_charset_wins_over_meta_and_bom_wins_over_both() -> None:
    body = f'<html><head><meta charset="gbk"></head><body><p>{_GBK_TEXT}</p></body></html>'
    header_utf8 = _StubResponse(
        body=body.encode("utf-8"),
        headers={"content-type": 'text/html; charset="UTF-8"'},
    )
    bom_utf8 = _StubResponse(
        body=b"\xef\xbb\xbf" + body.encode("utf-8"),
        headers={"content-type": "text/html; charset=iso-8859-1"},
    )

    for response in (header_utf8, bom_utf8):
        outcome = await fetch_url_as_markdown(
            "https://example.com/utf8",
            client_factory=_factory_returning(response),
            host_validator=_ALLOW_ALL,
        )
        assert outcome.ok is True
        assert _GBK_TEXT in outcome.markdown
        assert "﻿" not in outcome.markdown


@pytest.mark.asyncio
async def test_fetch_propagates_http_error_as_outcome_not_exception() -> None:
    outcome = await fetch_url_as_markdown(
        "https://example.com/missing",
        client_factory=_factory_returning(_StubResponse(status=404, body=b"<p>missing</p>")),
        host_validator=_ALLOW_ALL,
    )
    assert outcome.ok is False
    assert "404" in outcome.error


# ---------------------------------------------------------------------------
# Connect-time pinning (audit F-061d065827): the bool host validator resolves
# and discards its answers, so the default client must connect through the
# pinned transport, which judges the address it actually dials. The
# validator remains as a fail-fast pre-check only.
# ---------------------------------------------------------------------------


def test_default_client_connects_through_the_pinned_transport() -> None:
    client = _default_client_factory(timeout=5, user_agent="test")
    try:
        assert type(client._transport).__name__ == "PinnedTransport"
    finally:
        asyncio.run(client.aclose())


def _scripted_dns(monkeypatch, *answers: tuple[str, ...]) -> list[str]:
    """One scripted getaddrinfo answer per lookup, then the last; records hosts."""
    lookups: list[str] = []
    queue = list(answers)

    def _fake(host, port=None, *_args, **_kwargs):
        lookups.append(host)
        answer = queue.pop(0) if len(queue) > 1 else queue[0]
        return _dns_rows(*answer)

    monkeypatch.setattr(socket, "getaddrinfo", _fake)
    return lookups


def _record_connections(monkeypatch) -> list[tuple[str, str, str]]:
    """Record every request the innermost transport is asked to dial."""
    sent: list[tuple[str, str, str]] = []

    async def _handle(self, request):
        sent.append(
            (
                request.url.host,
                request.headers.get("host", ""),
                request.extensions.get("sni_hostname", ""),
            )
        )
        return httpx.Response(
            200,
            content=b"<html><title>T</title><body><p>ok</p></body></html>",
            headers={"content-type": "text/html; charset=utf-8"},
            request=request,
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", _handle)
    return sent


@pytest.mark.asyncio
async def test_default_fetch_refuses_rebound_private_answer_at_connect(monkeypatch) -> None:
    """Public on validation, link-local on connect: refused before dialling.

    Through the real default client — no injected factory — so the transport
    itself is on trial. The inner transport must never see the request.
    """
    _scripted_dns(monkeypatch, ("93.184.216.34",), ("169.254.169.254",))
    sent = _record_connections(monkeypatch)

    outcome = await fetch_url_as_markdown("http://rebind.example/page", timeout_s=5)

    assert outcome.ok is False
    assert "blocked" in outcome.error.lower()
    assert sent == []


@pytest.mark.asyncio
async def test_default_fetch_refuses_rebound_cgnat_answer_at_connect(monkeypatch) -> None:
    """Public on validation, CGNAT on connect: refused before dialling.

    QA B2 on PR #424: 100.100.100.200 (CGNAT, a cloud metadata range) was
    dialled with ok=True because ``ipaddress`` flags alone miss 100.64.0.0/10.
    """
    _scripted_dns(monkeypatch, ("93.184.216.34",), ("100.100.100.200",))
    sent = _record_connections(monkeypatch)

    outcome = await fetch_url_as_markdown("http://rebind.example/page", timeout_s=5)

    assert outcome.ok is False
    assert "blocked" in outcome.error.lower()
    assert sent == []


@pytest.mark.asyncio
async def test_default_fetch_dials_judged_address_with_host_preserved(monkeypatch) -> None:
    """A public answer is dialled by IP with Host/SNI still naming the host.

    QA B1 on PR #424: the pinned transport rewrites the request URL to the
    dialled IP, so the outcome URL must come from the hand-tracked URL —
    the citable address stays the original hostname URL.
    """
    _scripted_dns(monkeypatch, ("93.184.216.34",))
    sent = _record_connections(monkeypatch)

    outcome = await fetch_url_as_markdown("https://example.com/p", timeout_s=5)

    assert outcome.ok is True
    assert outcome.url == "https://example.com/p"
    assert sent == [("93.184.216.34", "example.com", "example.com")]


def _scripted_connections(monkeypatch, *specs) -> list[tuple[str, str, str]]:
    """Record dialled requests; answer each with the next scripted
    ``(status, headers)`` response, then repeat the last."""
    sent: list[tuple[str, str, str]] = []
    queue = list(specs)

    async def _handle(self, request):
        sent.append(
            (
                request.url.host,
                request.headers.get("host", ""),
                request.extensions.get("sni_hostname", ""),
            )
        )
        status, headers = queue.pop(0) if len(queue) > 1 else queue[0]
        return httpx.Response(
            status,
            content=b"<html><title>T</title><body><p>ok</p></body></html>",
            headers=headers,
            request=request,
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", _handle)
    return sent


@pytest.mark.asyncio
async def test_default_fetch_redirect_to_public_keeps_final_hostname_url(monkeypatch) -> None:
    """302 to a public host, then 200: outcome URL is the final hostname URL,
    never the dialled IP of either hop (QA B1, redirect case)."""
    _scripted_dns(monkeypatch, ("93.184.216.34",))
    sent = _scripted_connections(
        monkeypatch,
        (302, {"location": "https://cdn.example/q"}),
        (200, {"content-type": "text/html; charset=utf-8"}),
    )

    outcome = await fetch_url_as_markdown("https://example.com/p", timeout_s=5)

    assert outcome.ok is True
    assert outcome.url == "https://cdn.example/q"
    assert sent == [
        ("93.184.216.34", "example.com", "example.com"),
        ("93.184.216.34", "cdn.example", "cdn.example"),
    ]


# QA B2 on PR #424: the address predicate must cover every non-public range
# class of the public-only contract, aligned with network_guard.
@pytest.mark.parametrize(
    "address",
    [
        # private (RFC1918 + ULA)
        "10.0.0.1",
        "172.16.5.4",
        "192.168.1.1",
        "fd00:ec2::254",
        # loopback
        "127.0.0.1",
        "::1",
        # link-local (incl. cloud metadata)
        "169.254.169.254",
        "fe80::1",
        # CGNAT shared address space 100.64.0.0/10 (incl. metadata range)
        "100.64.0.1",
        "100.100.100.200",
        "100.127.255.255",
        # multicast
        "224.0.0.1",
        "ff02::1",
        # reserved / special
        "240.0.0.1",
        "192.0.0.1",
        "2001:db8::1",
        "198.18.0.1",
        # unspecified
        "0.0.0.0",
        "::",
        # IPv4-mapped forms of the above
        "::ffff:127.0.0.1",
        "::ffff:100.100.100.200",
    ],
)
def test_is_disallowed_ip_blocks_every_non_public_range_class(address: str) -> None:
    assert _is_disallowed_ip(ipaddress.ip_address(address)) is True, address


@pytest.mark.parametrize(
    "address",
    [
        "8.8.8.8",
        "93.184.216.34",
        "100.63.255.255",  # just below CGNAT 100.64.0.0/10
        "100.128.0.1",  # just above it
        "172.32.0.1",  # just above 172.16.0.0/12
        "198.20.0.1",  # just above benchmarking 198.18.0.0/15
        "2606:2800:220:1:248:1893:25c8:1946",
        "2001:4860:4860::8888",
    ],
)
def test_is_disallowed_ip_allows_public_addresses(address: str) -> None:
    assert _is_disallowed_ip(ipaddress.ip_address(address)) is False, address
