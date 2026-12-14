"""Snapshot image fetch bounds and pinning (audit #357, #358)."""

from __future__ import annotations

import asyncio

import httpx
import pytest

from mytutoros.services.web_source import snapshot_assets
from mytutoros.services.web_source.snapshot_assets import (
    DEFAULT_TIMEOUT_S,
    fetch_snapshot_image,
    localize_snapshot_images,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"payload"


@pytest.mark.asyncio
async def test_the_default_client_connects_through_the_pinned_transport() -> None:
    """Audit #358: validation and connect must not resolve the name twice."""
    client = snapshot_assets._default_client_factory(timeout=5)
    try:
        assert type(client._transport).__name__ == "PinnedTransport"
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_a_redirect_to_a_private_host_is_never_contacted() -> None:
    """Audit #358: the per-hop check stays in front of the pinned connect."""
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(302, headers={"location": "http://127.0.0.1/x.png"})

    transport = httpx.MockTransport(handler)

    def factory(*, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=transport)

    result = await fetch_snapshot_image(
        "https://cdn.example.com/a.png",
        client_factory=factory,
        host_validator=lambda host: host == "127.0.0.1",
    )
    assert result is None
    assert len(calls) == 1


class _HangingStream:
    async def __aenter__(self):
        await asyncio.sleep(30)

    async def __aexit__(self, *args):
        return False


class _HangingClient:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    def stream(self, *args, **kwargs):
        return _HangingStream()


@pytest.mark.asyncio
async def test_a_slow_drip_fetch_is_bounded_by_the_total_deadline() -> None:
    """Audit #357: one total budget covers redirects plus the body read."""
    result = await asyncio.wait_for(
        fetch_snapshot_image(
            "https://cdn.example.com/a.png",
            client_factory=lambda *, timeout: _HangingClient(),
            host_validator=lambda host: False,
            total_timeout_s=0.05,
        ),
        timeout=2,
    )
    assert result is None


@pytest.mark.asyncio
async def test_a_localize_with_a_hanging_fetcher_finishes(monkeypatch) -> None:
    """Audit #357: even an injected fetcher cannot hang the ingestion."""
    monkeypatch.setattr(snapshot_assets, "SNAPSHOT_IMAGE_DEADLINE_S", 0.05)

    async def hanging(url: str):
        await asyncio.sleep(30)

    markdown, assets = await asyncio.wait_for(
        localize_snapshot_images(
            "![A](https://cdn.example.com/a.png)",
            "0123456789abcdef",
            fetcher=hanging,
        ),
        timeout=2,
    )
    assert "Image unavailable: A" in markdown
    assert assets == {}


@pytest.mark.asyncio
async def test_the_default_budget_is_a_few_operation_timeouts() -> None:
    # A total budget exists and is independent of the per-operation timeout.
    assert snapshot_assets.SNAPSHOT_IMAGE_DEADLINE_S == DEFAULT_TIMEOUT_S * 3


@pytest.mark.asyncio
async def test_a_healthy_image_still_localizes() -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=PNG))

    def factory(*, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=transport)

    result = await fetch_snapshot_image(
        "https://cdn.example.com/a.png",
        client_factory=factory,
        host_validator=lambda host: False,
    )
    assert result is not None
    assert result.data == PNG
    assert result.mime == "image/png"
