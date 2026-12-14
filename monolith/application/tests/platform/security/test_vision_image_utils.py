"""Image URL and base64 intake guards (audit #201, #365, #691, #692)."""

from __future__ import annotations

import base64

import httpx
import pytest

from mytutoros.tools.vision import image_utils
from mytutoros.tools.vision.image_utils import (
    ImageError,
    fetch_image_from_url,
    is_base64_image,
    resolve_image_input,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"png payload"
JPEG = b"\xff\xd8\xff\xe0" + b"jpeg payload"
HTML = b"<html><script>alert(1)</script></html>"


def _factory(handler, calls: list[httpx.Request] | None = None):
    def inner(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        return handler(request)

    transport = httpx.MockTransport(inner)

    def factory(*, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=transport)

    return factory


@pytest.mark.asyncio
async def test_a_declared_oversize_body_is_refused_before_reading() -> None:
    """Audit #201: Content-Length over the cap fails before a body read."""
    handler = lambda request: httpx.Response(  # noqa: E731
        200,
        headers={
            "content-type": "image/png",
            "content-length": str(image_utils.MAX_IMAGE_SIZE + 1),
        },
        content=PNG,
    )
    with pytest.raises(ImageError, match="too large"):
        await fetch_image_from_url(
            "https://cdn.example.com/a.png",
            client_factory=_factory(handler),
            host_validator=lambda host: False,
        )


@pytest.mark.asyncio
async def test_a_streamed_body_over_the_cap_is_refused(monkeypatch) -> None:
    """Audit #201: the streamed read is the real bound, not the header."""
    monkeypatch.setattr(image_utils, "MAX_IMAGE_SIZE", 1024)
    handler = lambda request: httpx.Response(  # noqa: E731
        200, headers={"content-type": "image/png"}, content=PNG + b"x" * 4096
    )
    with pytest.raises(ImageError, match="too large"):
        await fetch_image_from_url(
            "https://cdn.example.com/a.png",
            client_factory=_factory(handler),
            host_validator=lambda host: False,
        )


@pytest.mark.asyncio
async def test_a_private_literal_host_is_refused_without_a_request() -> None:
    """Audit #365: no connection to a private literal, not even one request."""
    calls: list[httpx.Request] = []
    handler = lambda request: httpx.Response(200, headers={"content-type": "image/png"})  # noqa: E731
    with pytest.raises(ImageError, match="private/loopback"):
        await fetch_image_from_url(
            "http://127.0.0.1/a.png", client_factory=_factory(handler, calls)
        )
    assert calls == []


@pytest.mark.asyncio
async def test_a_redirect_to_a_private_host_is_refused_before_contact() -> None:
    """Audit #365: every hop is validated, so a redirect cannot slip past."""
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://10.0.0.7/secret.png"})

    with pytest.raises(ImageError, match="private/loopback"):
        await fetch_image_from_url(
            "https://cdn.example.com/a.png",
            client_factory=_factory(handler, calls),
            host_validator=lambda host: host == "10.0.0.7",
        )
    assert len(calls) == 1
    assert calls[0].url.host == "cdn.example.com"


@pytest.mark.asyncio
async def test_a_public_redirect_chain_is_followed() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "cdn.example.com":
            return httpx.Response(302, headers={"location": "https://cdn2.example.com/real.png"})
        return httpx.Response(200, headers={"content-type": "image/png"}, content=PNG)

    content, mime = await fetch_image_from_url(
        "https://cdn.example.com/a.png",
        client_factory=_factory(handler, calls),
        host_validator=lambda host: False,
    )
    assert content == PNG
    assert mime == "image/png"
    assert [request.url.host for request in calls] == ["cdn.example.com", "cdn2.example.com"]


@pytest.mark.asyncio
async def test_the_default_client_connects_through_the_pinned_transport() -> None:
    """Audit #365: validation and connect must not resolve the name twice."""
    client = image_utils._default_client_factory(timeout=5)
    try:
        assert type(client._transport).__name__ == "PinnedTransport"
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_the_type_comes_from_the_magic_bytes_not_the_header() -> None:
    """Audit #691: header, URL and default no longer label arbitrary bytes."""
    cases = [
        # declared png, bytes are HTML: refused
        ({"content-type": "image/png"}, HTML, "not a supported image"),
        # declared jpeg, bytes are PNG: mismatch refused
        ({"content-type": "image/jpeg"}, PNG, "does not match"),
        # no declared type: refused rather than defaulted to jpeg
        ({}, PNG, "missing image format"),
        # octet-stream is not a supported type: refused rather than inferred
        ({"content-type": "application/octet-stream"}, PNG, "Unsupported or missing"),
        # declared type matches the bytes: accepted, canonical type returned
        ({"content-type": "image/jpg"}, JPEG, None),
        ({"content-type": "image/png"}, PNG, None),
    ]
    for headers, body, error in cases:
        handler = lambda request, headers=headers, body=body: httpx.Response(  # noqa: E731
            200, headers=headers, content=body
        )
        factory = _factory(handler)
        if error is None:
            content, mime = await fetch_image_from_url(
                "https://cdn.example.com/a.png",
                client_factory=factory,
                host_validator=lambda host: False,
            )
            assert content == body
            assert mime == ("image/jpeg" if body is JPEG else "image/png")
        else:
            with pytest.raises(ImageError, match=error):
                await fetch_image_from_url(
                    "https://cdn.example.com/a.png",
                    client_factory=factory,
                    host_validator=lambda host: False,
                )


@pytest.mark.asyncio
async def test_the_url_substring_does_not_decide_the_type() -> None:
    """Audit #691: a ``.png`` URL serving JPEG bytes is typed by the bytes."""
    handler = lambda request: httpx.Response(  # noqa: E731
        200, headers={"content-type": "image/jpeg"}, content=JPEG
    )
    _content, mime = await fetch_image_from_url(
        "https://cdn.example.com/looks-like.png",
        client_factory=_factory(handler),
        host_validator=lambda host: False,
    )
    assert mime == "image/jpeg"


def test_base64_allowlist_rejects_scriptable_and_unlisted_subtypes() -> None:
    """Audit #692: the data-URL path uses the same allowlist as the URL path."""
    assert is_base64_image("data:image/png;base64," + base64.b64encode(PNG).decode())
    assert not is_base64_image("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")
    assert not is_base64_image("data:text/html;base64,PGh0bWw+")


@pytest.mark.asyncio
async def test_base64_input_is_size_and_magic_checked(monkeypatch) -> None:
    """Audit #692: declared type, decoded size and bytes are all verified."""
    valid = "data:image/png;base64," + base64.b64encode(PNG).decode()
    assert await resolve_image_input(image_base64=valid) == valid

    mismatched = "data:image/png;base64," + base64.b64encode(HTML).decode()
    with pytest.raises(ImageError, match="not a supported image"):
        await resolve_image_input(image_base64=mismatched)

    declared_wrong = "data:image/png;base64," + base64.b64encode(JPEG).decode()
    with pytest.raises(ImageError, match="does not match"):
        await resolve_image_input(image_base64=declared_wrong)

    svg = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="
    with pytest.raises(ImageError, match="Invalid base64 image format"):
        await resolve_image_input(image_base64=svg)

    monkeypatch.setattr(image_utils, "MAX_IMAGE_SIZE", 1024)
    oversized = "data:image/png;base64," + base64.b64encode(PNG + b"x" * 4096).decode()
    with pytest.raises(ImageError, match="too large"):
        await resolve_image_input(image_base64=oversized)
