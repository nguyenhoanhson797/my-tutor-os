"""FastAPI application for the MyTutorOS mail relay.

Run with the factory::

    uvicorn relay.app:create_default_app --factory --host 0.0.0.0 --port 8080

``create_app`` is also the test seam: it accepts a fake provider and a clock.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .audit import AuditLog
from .canonical import (
    SIGNATURE_HEADER,
    InvalidBody,
    canonical_body,
    parse_body,
    signature_matches,
)
from .config import RelaySettings, load_settings
from .limits import NonceCache, RateLimiter
from .providers import FakeProvider, MailProvider, OutgoingMessage, build_provider
from .templates import PURPOSES, render

MAX_ADDRESS_LENGTH = 254
MAX_LOCAL_LENGTH = 64
_LOCAL = r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*"
_DOMAIN = r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}"
_ADDRESS = re.compile(_LOCAL + "@" + _DOMAIN + r"\Z", re.ASCII)


class Refusal(Exception):
    def __init__(self, status: int, code: str, retry_after: int | None = None):
        self.status = status
        self.code = code
        self.retry_after = retry_after
        super().__init__(code)


@dataclass
class RelayState:
    settings: RelaySettings
    provider: MailProvider
    audit: AuditLog
    clock: Callable[[], float]
    nonces: NonceCache
    limiter: RateLimiter


def is_valid_recipient(value: str) -> bool:
    """One bare addr-spec. No display name, no whitespace, no header injection."""
    if not value or len(value) > MAX_ADDRESS_LENGTH:
        return False
    if value != value.strip() or any(character.isspace() for character in value):
        return False
    local, separator, _domain = value.rpartition("@")
    if not separator or not local or len(local) > MAX_LOCAL_LENGTH:
        return False
    return _ADDRESS.match(value) is not None


def _client_ip(request: Request, trust_proxy: bool) -> str:
    if trust_proxy:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            # A single trusted proxy appends the peer address, so the rightmost
            # entry is the one to trust. Earlier entries can be client-supplied.
            last = forwarded.split(",")[-1].strip()
            if last:
                return last
    return request.client.host if request.client else "unknown"


async def _read_capped(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared:
        try:
            if int(declared) > limit:
                raise Refusal(413, "payload_too_large")
        except ValueError as exc:
            raise Refusal(400, "invalid_request") from exc
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise Refusal(413, "payload_too_large")
    return bytes(body)


def _error(refusal: Refusal) -> JSONResponse:
    headers = {"Cache-Control": "no-store"}
    if refusal.retry_after is not None:
        headers["Retry-After"] = str(refusal.retry_after)
    return JSONResponse(
        status_code=refusal.status,
        content={"error": refusal.code},
        headers=headers,
    )


def create_app(
    settings: RelaySettings | None = None,
    provider: MailProvider | None = None,
    clock: Callable[[], float] | None = None,
    audit: AuditLog | None = None,
) -> FastAPI:
    settings = settings or load_settings()
    provider = provider or build_provider(settings)
    clock = clock or time.time
    audit = audit or AuditLog(settings.log_salt)

    state = RelayState(
        settings=settings,
        provider=provider,
        audit=audit,
        clock=clock,
        nonces=NonceCache(settings.nonce_ttl_seconds, clock),
        limiter=RateLimiter(
            clock=clock,
            install_hourly=settings.install_hourly,
            install_daily=settings.install_daily,
            recipient_hourly=settings.recipient_hourly,
            ip_hourly=settings.ip_hourly,
        ),
    )

    app = FastAPI(
        title="MyTutorOS mail relay",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.relay = state

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/v1/messages")
    async def create_message(request: Request) -> JSONResponse:
        fields: dict[str, object] = {}
        try:
            raw = await _read_capped(request, settings.max_body_bytes)
            try:
                fields = parse_body(raw)
            except InvalidBody as exc:
                raise Refusal(400, "invalid_request") from exc

            install_id = str(fields["install_id"])
            secret = settings.installs.get(install_id)
            if secret is None:
                raise Refusal(401, "unknown_install")
            if not signature_matches(
                canonical_body(fields), secret, request.headers.get(SIGNATURE_HEADER)
            ):
                raise Refusal(401, "bad_signature")

            now = clock()
            if abs(now - int(fields["issued_at"])) > settings.clock_skew_seconds:
                raise Refusal(401, "clock_skew")
            if not state.nonces.claim(install_id, str(fields["nonce"])):
                raise Refusal(409, "replayed_nonce")

            template = str(fields["template"])
            if template not in PURPOSES:
                raise Refusal(400, "invalid_template")
            recipient = str(fields["to"])
            if not is_valid_recipient(recipient):
                raise Refusal(400, "invalid_recipient")

            refusal = state.limiter.check(
                install_id,
                recipient.casefold(),
                _client_ip(request, settings.trust_proxy),
            )
            if refusal is not None:
                raise Refusal(
                    429, "rate_limited", retry_after=refusal.retry_after_seconds
                )

            subject, body = render(template, str(fields["token"]))
            message = OutgoingMessage(to=recipient, subject=subject, body=body)
            try:
                await run_in_threadpool(provider.send, message)
            except Exception as exc:
                # Deliberately do not log the exception: SMTP errors can quote the
                # recipient and authentication errors can quote account details.
                raise Refusal(502, "provider_unavailable") from exc

            audit.record(
                install_id=install_id,
                template=template,
                result="delivered",
                recipient=recipient,
            )
            return JSONResponse(
                status_code=202,
                content={"status": "sent"},
                headers={"Cache-Control": "no-store"},
            )
        except Refusal as refusal:
            audit.record(
                install_id=str(fields.get("install_id") or "") or None,
                template=str(fields.get("template") or "") or None,
                result=refusal.code,
                recipient=str(fields.get("to") or "") or None,
            )
            return _error(refusal)

    return app


def create_default_app() -> FastAPI:
    """Uvicorn factory that reads env and fails closed on bad configuration."""
    return create_app()


# A fake provider is a test seam; keep the name importable for tests without
# creating module-level settings (which would make importing this file fail).
__all__ = [
    "FakeProvider",
    "RelayState",
    "create_app",
    "create_default_app",
    "is_valid_recipient",
]
