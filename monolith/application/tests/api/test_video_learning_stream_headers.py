"""Video-learning stream proxy responses must stay inert media (item 416).

The stream route proxies remote Invidious bytes. A mis-typed upstream
response (active HTML served as ``text/html``) must not become a second
rendering surface on this origin: the descriptor-validated media type wins,
``X-Content-Type-Options: nosniff`` forbids sniffing upgrades, and the
established sandbox CSP keeps direct navigation inert. Status, range
headers, and body bytes for legitimate media pass through unchanged.

Venue: ``tests/api`` is collected by a PR job, so these arms run on the PR.
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from mytutoros.api.routers import video_learning

_STREAM_URL = "https://r1.googlevideo.com/videoplayback"


class _UpstreamClient:
    def __init__(self) -> None:
        self.closed = False

    async def aclose(self) -> None:
        self.closed = True


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(video_learning.router, prefix="/api/video-learning")
    return TestClient(app)


def _install_upstream(
    monkeypatch: pytest.MonkeyPatch,
    response: httpx.Response,
) -> _UpstreamClient:
    upstream_client = _UpstreamClient()

    async def live_stream(_material_id: str, _format_id: str) -> tuple[str, str]:
        return _STREAM_URL, "video/mp4"

    async def open_upstream(_url: str, _mime: str, _range_header: str | None):
        return upstream_client, response

    monkeypatch.setattr(video_learning, "_live_stream_url", live_stream)
    monkeypatch.setattr(video_learning, "_open_upstream", open_upstream)
    return upstream_client


def _assert_inert_media_headers(response) -> None:
    assert response.headers.get("x-content-type-options") == "nosniff"
    csp = response.headers.get("content-security-policy", "")
    assert "sandbox" in csp
    assert "default-src 'none'" in csp


def test_stream_mistype_html_is_served_as_validated_media(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    payload = b"<script>alert(1)</script>"
    upstream = httpx.Response(
        206,
        content=payload,
        headers={
            "Content-Type": "text/html; charset=utf-8",
            "Content-Range": "bytes 0-24/25",
            "Content-Length": str(len(payload)),
        },
        request=httpx.Request("GET", _STREAM_URL),
    )
    upstream_client = _install_upstream(monkeypatch, upstream)

    response = client.get(
        "/api/video-learning/materials/material-1/stream/18",
        headers={"Range": "bytes=0-24"},
    )

    assert response.status_code == 206
    assert response.content == payload
    assert response.headers["content-range"] == "bytes 0-24/25"
    # The upstream essence does not match the descriptor-validated stream
    # type, so it is not forwarded as a renderable HTML response.
    assert response.headers["content-type"] == "video/mp4"
    _assert_inert_media_headers(response)
    assert upstream_client.closed is True


def test_stream_legitimate_mp4_passthrough_keeps_status_and_body(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    payload = b"video-bytes"
    content_type = 'video/mp4; codecs="avc1.640028"'
    upstream = httpx.Response(
        200,
        content=payload,
        headers={"Content-Type": content_type, "Content-Length": str(len(payload))},
        request=httpx.Request("GET", _STREAM_URL),
    )
    _install_upstream(monkeypatch, upstream)

    response = client.get("/api/video-learning/materials/material-1/stream/18")

    assert response.status_code == 200
    assert response.content == payload
    assert response.headers["content-type"] == content_type
    _assert_inert_media_headers(response)


def test_stream_head_carries_the_same_inert_headers(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def live_stream(_material_id: str, _format_id: str) -> tuple[str, str]:
        return _STREAM_URL, "video/mp4"

    monkeypatch.setattr(video_learning, "_live_stream_url", live_stream)

    response = client.head("/api/video-learning/materials/material-1/stream/18")

    assert response.status_code == 200
    assert response.content == b""
    assert response.headers["content-type"] == "video/mp4"
    assert response.headers["accept-ranges"] == "bytes"
    _assert_inert_media_headers(response)
