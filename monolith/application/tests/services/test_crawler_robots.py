from __future__ import annotations

import asyncio
import socket

import httpx
import pytest

from mytutoros.services.web_source import crawler, robots
from mytutoros.tools.web_fetch import _is_disallowed_host as _real_is_disallowed_host


@pytest.fixture
def crawl_clock(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(robots.time, "monotonic", lambda: now[0])

    async def sleep(delay):
        now[0] += delay

    monkeypatch.setattr(robots.asyncio, "sleep", sleep)
    monkeypatch.setattr(robots, "_is_disallowed_host", lambda _: False)
    monkeypatch.setattr(crawler, "_is_disallowed_host", lambda _: False)
    return now


def test_specific_agent_groups_merge_and_support_wildcards_queries_and_escaped_paths():
    policy = robots.parse_robots_txt("""
User-agent: *
Disallow: /
User-agent: MyTutorOS
Disallow: /docs/*?private=*
Disallow: /caf%C3%A9
Allow: /docs/open$
Crawl-delay: nan
User-agent: OtherBot
Disallow: /
User-agent: mytutoros
Disallow: /docs/open
Allow: /docs/open
Disallow: /%7Eprivate
Crawl-delay: 2
""")
    assert policy.crawl_delay_s == 2
    assert policy.permits("https://example.com/docs/open")
    assert policy.permits("https://example.com/docs/public")
    assert not policy.permits("https://example.com/docs/x?private=yes")
    assert not policy.permits("https://example.com/café")
    assert not policy.permits("https://example.com/~private")


@pytest.mark.asyncio
async def test_crawl_skips_disallowed_links_and_paces_concurrent_siblings(crawl_clock):
    requested = []

    def handler(request):
        requested.append((request.url.path, crawl_clock[0]))
        if request.url.path == "/robots.txt":
            return httpx.Response(
                200, text="User-agent: *\nDisallow: /docs/private\nCrawl-delay: 2"
            )
        return httpx.Response(
            200,
            text='<html><h1>Guide</h1><a href="/docs/private">private</a><a href="/docs/a">a</a><a href="/docs/b">b</a></html>',
        )

    result = await crawler.crawl_docs_site(
        "https://example.com/docs/",
        max_depth=1,
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    assert len(result.pages) == 3
    assert [path for path, _ in requested] == ["/robots.txt", "/docs/", "/docs/a", "/docs/b"]
    assert all(b[1] - a[1] >= 2 for a, b in zip(requested, requested[1:]))


@pytest.mark.asyncio
@pytest.mark.parametrize("status,expected", [(404, True), (503, False), (429, False)])
async def test_missing_robots_allows_pages_but_unreachable_policy_blocks(
    crawl_clock, status, expected
):
    requested = []

    def handler(request):
        requested.append(request.url.path)
        return httpx.Response(
            status if request.url.path == "/robots.txt" else 200, text="<h1>Docs</h1>"
        )

    result = await crawler.crawl_docs_site(
        "https://example.com/docs/",
        max_depth=0,
        client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    assert bool(result.pages) is expected
    assert ("/docs/" in requested) is expected
    if not expected:
        assert result.errors == ["robots.txt unavailable; crawl blocked"]


@pytest.mark.asyncio
async def test_redirect_target_uses_its_own_origin_policy(crawl_clock):
    requested = []

    def handler(request):
        requested.append(str(request.url))
        if request.url.path == "/robots.txt":
            rule = "Disallow: /private" if request.url.host == "other.example.com" else ""
            return httpx.Response(200, text="User-agent: *\n" + rule)
        return httpx.Response(302, headers={"Location": "https://other.example.com/private"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        assert (
            await crawler._fetch_page(
                "https://example.com/docs", client=client, access=robots.CrawlAccess(client)
            )
            is None
        )
    assert requested == [
        "https://example.com/robots.txt",
        "https://example.com/docs",
        "https://other.example.com/robots.txt",
    ]


@pytest.mark.asyncio
async def test_robots_redirect_cannot_contact_private_network(crawl_clock, monkeypatch):
    requested = []
    monkeypatch.setattr(robots, "_is_disallowed_host", lambda host: host == "127.0.0.1")

    def handler(request):
        requested.append(str(request.url))
        return httpx.Response(302, headers={"Location": "http://127.0.0.1/robots.txt"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        policy = await robots.CrawlAccess(client).policy_for("https://example.com/docs")
    assert not policy.available
    assert requested == ["https://example.com/robots.txt"]


@pytest.mark.asyncio
async def test_concurrent_requests_fetch_robots_once_and_keep_minimum_pacing(crawl_clock):
    requested = []

    async def handler(request):
        requested.append((request.url.path, crawl_clock[0]))
        return httpx.Response(
            404 if request.url.path == "/robots.txt" else 200, text="<h1>Docs</h1>"
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        access = robots.CrawlAccess(client)
        await asyncio.gather(
            *(
                crawler._fetch_page(f"https://example.com/docs/{i}", client=client, access=access)
                for i in range(4)
            )
        )
    assert [path for path, _ in requested].count("/robots.txt") == 1
    assert all(
        b[1] - a[1] >= robots.DEFAULT_REQUEST_INTERVAL_S for a, b in zip(requested, requested[1:])
    )


# ---------------------------------------------------------------------------
# Connect-time pinning (audit F-fb8c1afeba): the host validator resolves and
# discards its answers, so the default crawl client — shared by page fetches
# and robots fetches through CrawlAccess — must connect through the pinned
# transport, which judges the address it actually dials. The validator
# remains as a fail-fast pre-check only. These tests drive the real default
# factory (no injected client_factory).
# ---------------------------------------------------------------------------

_PUBLIC = "93.184.216.34"
_ALLOW_ALL_ROBOTS = "User-agent: *\nAllow: /"


def _dns_rows(*addresses: str) -> list[tuple]:
    return [
        (
            socket.AF_INET,
            socket.SOCK_STREAM,
            socket.IPPROTO_TCP,
            "",
            (address, 0),
        )
        for address in addresses
    ]


def _scripted_dns(monkeypatch, *answers: tuple[str, ...]) -> list[str]:
    """One scripted getaddrinfo answer per lookup, then the last."""
    lookups: list[str] = []
    queue = list(answers)

    def _fake(host, port=None, *_args, **_kwargs):
        lookups.append(host)
        answer = queue.pop(0) if len(queue) > 1 else queue[0]
        return _dns_rows(*answer)

    monkeypatch.setattr(socket, "getaddrinfo", _fake)
    return lookups


def _install_inner(monkeypatch, respond) -> list[tuple[str, str]]:
    """Record every request the innermost transport is asked to dial;
    ``respond(request)`` builds the reply."""
    sent: list[tuple[str, str]] = []

    async def _handle(self, request):
        sent.append((request.url.host, request.url.path))
        return respond(request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", _handle)
    return sent


def test_default_crawl_client_connects_through_the_pinned_transport() -> None:
    client = crawler._default_client_factory(5)
    try:
        assert type(client._transport).__name__ == "PinnedTransport"
    finally:
        asyncio.run(client.aclose())


def _restore_real_validators(monkeypatch) -> None:
    """Undo the crawl_clock fixture's allow-all stubs: pinning tests need the
    real pre-check so the scripted DNS sequence lines up lookup by lookup."""
    monkeypatch.setattr(crawler, "_is_disallowed_host", _real_is_disallowed_host)
    monkeypatch.setattr(robots, "_is_disallowed_host", _real_is_disallowed_host)


@pytest.mark.asyncio
async def test_crawl_refuses_rebound_private_answer_at_robots_connect(crawl_clock, monkeypatch):
    """Public at validation, link-local at the robots.txt connect: the crawl
    is blocked and nothing is dialled (robots fetches share the pinned client)."""
    _restore_real_validators(monkeypatch)
    _scripted_dns(monkeypatch, (_PUBLIC,), (_PUBLIC,), ("169.254.169.254",))
    sent = _install_inner(
        monkeypatch,
        lambda request: httpx.Response(200, text=_ALLOW_ALL_ROBOTS, request=request),
    )

    result = await crawler.crawl_docs_site("https://example.com/docs/", max_depth=0, timeout_s=5)

    assert result.pages == []
    assert result.errors == ["robots.txt unavailable; crawl blocked"]
    assert sent == []


@pytest.mark.asyncio
async def test_crawl_refuses_rebound_private_answer_at_page_connect(crawl_clock, monkeypatch):
    """Robots dialled at its judged public address; the page connect rebounds
    to link-local and is refused before dialling."""
    _restore_real_validators(monkeypatch)
    _scripted_dns(
        monkeypatch,
        (_PUBLIC,),  # seed validator
        (_PUBLIC,),  # robots validator
        (_PUBLIC,),  # robots connect
        (_PUBLIC,),  # page validator
        ("169.254.169.254",),  # page connect: rebound
    )

    def respond(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text=_ALLOW_ALL_ROBOTS, request=request)
        return httpx.Response(200, text="<html><h1>Docs</h1></html>", request=request)

    sent = _install_inner(monkeypatch, respond)

    result = await crawler.crawl_docs_site("https://example.com/docs/", max_depth=0, timeout_s=5)

    assert result.pages == []
    # Only the robots fetch was dialled, at the judged IP — never the page.
    assert sent == [(_PUBLIC, "/robots.txt")]


@pytest.mark.asyncio
async def test_crawl_redirect_to_public_keeps_final_hostname_url(crawl_clock, monkeypatch):
    """302 to a public host, then 200: the crawled page URL is the final
    hostname URL, never the dialled IP (the #424 B1 lesson, applied here)."""
    _scripted_dns(monkeypatch, (_PUBLIC,))

    def respond(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text=_ALLOW_ALL_ROBOTS, request=request)
        if request.url.path == "/docs/":
            return httpx.Response(
                302, headers={"Location": "https://cdn.example/docs/other"}, request=request
            )
        return httpx.Response(200, text="<html><h1>Other</h1></html>", request=request)

    sent = _install_inner(monkeypatch, respond)

    result = await crawler.crawl_docs_site("https://example.com/docs/", max_depth=0, timeout_s=5)

    assert result.ok
    assert [page.url for page in result.pages] == ["https://cdn.example/docs/other"]
    assert (_PUBLIC, "/docs/other") in sent


def test_absurd_crawl_delay_is_ignored_not_honored() -> None:
    """A hostile robots.txt can otherwise park every request to this host on
    one unbounded sleep; RFC 9309 lets crawlers cap unreasonable values."""
    policy = robots.parse_robots_txt(
        """
User-agent: *
Disallow: /private
Crawl-delay: 1000000
User-agent: mytutoros
Crawl-delay: 45
"""
    )
    assert policy.crawl_delay_s == 45
    assert policy.permits("https://example.com/docs/open")
