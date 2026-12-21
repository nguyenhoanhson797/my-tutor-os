"""Environment-only provider settings and the OpenAI-compatible completion adapter."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
import json
import os
from urllib.parse import urlsplit

from mytutoros.platform.errors import PlatformError

from . import run_limits

CompletionFn = Callable[[str, str], Awaitable[str]]
#: ``True`` when the configured model answers, a stable reason string when it does not.
ProbeFn = Callable[[], Awaitable[bool | str]]
#: The provider answered 401/403: the credential itself is wrong, not the network.
PROBE_KEY_REJECTED = "provider_key_rejected"

# Reasoning models spend part of max_tokens before emitting visible content;
# a tight budget yields an empty answer rather than a short one. The two numbers come from the
# one table in ``run_limits`` so a saved setting and the built-in default cannot disagree.
COMPLETION_MAX_TOKENS = run_limits.SPECS["completion_max_tokens"].default
COMPLETION_TIMEOUT_SECONDS = run_limits.SPECS["completion_timeout_seconds"].default
PROBE_TIMEOUT_SECONDS = 10.0
# A safety rail, not a setting: a model catalog body larger than this is refused unread.
MAX_MODELS_BODY_BYTES = 1_000_000
REDACTED = "[redacted]"


def _invalid():
    return PlatformError(
        "provider_unavailable",
        "Optional assistant provider settings are invalid",
        details={"reason": "invalid_configuration"},
    )


def _no_redirect_client(transport=None, *, member=False, **kwargs):
    """The completion client: what the SDK would build, except it never follows a redirect.

    The endpoint was judged safe by name and address before the call. A redirect would carry the
    request (the conversation, and whatever headers the HTTP library keeps) to a host that check
    never saw, a request the server makes on the member's behalf. httpx does not
    follow by default, but the openai SDK's default client does (``follow_redirects=True`` in
    ``_DefaultAsyncHttpxClient``), so the client is built here with the choice made explicit.
    In production (no injected transport) the SDK's own ``DefaultAsyncHttpxClient`` is used, so
    its connection limits and default timeout stay; only the redirect choice changes. A test
    transport is an httpx transport and gets a plain httpx client, as before. A 3xx answer is an
    ordinary failure: a provider that redirects its API is reached at its final address.

    ``member=True`` (a run whose winning layer is the member's own key, the same derivation the
    turn builders use) also pins the connection to an address this client has itself resolved and
    judged public, so a DNS answer that changed after the endpoint check cannot reach a blocked
    range on this path either. Platform settings stay unpinned: their endpoint is the operator's
    own, which may legitimately be private.
    """
    from mytutoros.services.llm.openai_http_client import sanitize_invalid_ssl_env

    # The SDK does this before it builds its own client; here the client is built first.
    sanitize_invalid_ssl_env()
    if transport is None:
        from openai import DefaultAsyncHttpxClient

        extra = {}
        if member:
            from mytutoros.services.llm.pinned_transport import pinned_transport

            extra["transport"] = pinned_transport(DefaultAsyncHttpxClient)
        return DefaultAsyncHttpxClient(follow_redirects=False, **extra, **kwargs)
    import httpx

    return httpx.AsyncClient(transport=transport, follow_redirects=False, **kwargs)


def _require_https(settings):
    parts = urlsplit(settings.base_url)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username
        or parts.password
        or parts.query
        or parts.fragment
    ):
        raise _invalid()


@dataclass(frozen=True)
class ProviderSettings:
    base_url: str
    model: str
    api_key: str = field(repr=False)
    #: ``False`` for a member's own endpoint: it may reject ``temperature``, so none is sent.
    send_temperature: bool = True
    #: The endpoint protocol the resolved profile saved (provider_registry.API_FORMAT_VALUES);
    #: ``"auto"`` keeps the historical resolution.
    api_format: str = "auto"

    @classmethod
    def from_environment(cls):
        # Never fall back to upstream/operator credentials or a checked-in key.
        base_url = os.environ.get("PLATFORM_LLM_BASE_URL", "").strip().rstrip("/")
        model = os.environ.get("PLATFORM_LLM_MODEL", "").strip()
        api_key = os.environ.get("PLATFORM_LLM_API_KEY", "").strip()
        if not base_url or not model or not api_key:
            raise PlatformError(
                "provider_unavailable",
                "Optional assistant provider settings are incomplete",
                details={"reason": "not_configured"},
            )
        settings = cls(base_url, model, api_key)
        _require_https(settings)
        if len(model) > 200:
            raise _invalid()
        return settings


def platform_llm_config(settings, *, member=False):
    """The platform model as the LLM service's config, used to pin a platform turn.

    ``member=True`` marks a member-set endpoint: the provider built from it never follows a
    redirect. The profile's endpoint protocol rides along: ``auto`` keeps the legacy path's
    Chat Completions, and any explicit protocol decides the OpenAI ``wire_api`` (Anthropic
    Messages has none, so it stays ``auto``).
    """
    from mytutoros.services.llm.config import LLMConfig
    from mytutoros.services.provider_registry import (
        normalize_api_format,
        wire_api_from_api_format,
    )

    api_format = normalize_api_format(settings.api_format)
    wire_api = "chat_completions" if api_format == "auto" else wire_api_from_api_format(api_format)
    return LLMConfig(
        model=settings.model,
        api_key=settings.api_key,
        base_url=settings.base_url,
        effective_url=settings.base_url,
        binding="openai",
        provider_name="custom",
        wire_api=wire_api,
        api_format=api_format,
        no_redirect=member,
    )


def build_provider(settings, *, transport=None, timeout=COMPLETION_TIMEOUT_SECONDS, member=False):
    """OpenAI-compatible provider that always verifies TLS and bounds every request.

    The profile's endpoint protocol reaches this legacy helper too: an explicit OpenAI
    format decides the wire api, while ``auto`` and Anthropic Messages keep Chat
    Completions here (Anthropic Messages is served by the LLM service path the turn pins,
    not by this completion helper).
    """
    from mytutoros.services.llm.provider_core import OpenAICompatProvider
    from mytutoros.services.provider_registry import (
        normalize_api_format,
        wire_api_from_api_format,
    )

    _require_https(settings)
    api_format = normalize_api_format(settings.api_format)
    wire_api = (
        "chat_completions"
        if api_format in {"auto", "anthropic"}
        else (wire_api_from_api_format(api_format) or "chat_completions")
    )
    return OpenAICompatProvider(
        api_key=settings.api_key,
        api_base=settings.base_url,
        default_model=settings.model,
        provider_name="custom",
        wire_api=wire_api,
        configure_env=False,
        http_client=_no_redirect_client(transport, member=member),
        timeout=timeout,
        disable_ssl_verify=False,
    )


def make_completion(
    settings,
    *,
    transport=None,
    max_tokens=COMPLETION_MAX_TOKENS,
    timeout=COMPLETION_TIMEOUT_SECONDS,
    member=False,
) -> CompletionFn:
    """Build ``complete(prompt, system) -> text`` over the platform provider.

    A fresh client per call keeps the HTTP pool bound to the caller's event loop.
    Provider error bodies are never surfaced: an upstream may echo the request
    credential back.
    """
    import httpx
    import openai

    from mytutoros.services.llm.exceptions import LLMConfigError

    _require_https(settings)

    async def complete(prompt, system):
        messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
        response = None
        try:
            provider = build_provider(settings, transport=transport, timeout=timeout, member=member)
            try:
                # ``None`` sends no temperature: the endpoint's own default applies.
                response = await provider.chat(
                    messages,
                    max_tokens=max_tokens,
                    **({} if settings.send_temperature else {"temperature": None}),
                )
            finally:
                try:
                    await provider.aclose()
                except Exception:
                    # Any close failure, whatever its type, must not replace an
                    # answer already received or escape as a non-PlatformError.
                    pass
        except (LLMConfigError, openai.OpenAIError, httpx.HTTPError):
            # Nearly unreachable: chat() already turns request failures into an
            # error response. This covers building or closing the client.
            response = None
        except Exception:
            # Any other failure gets one fixed message, never the raw exception text.
            raise PlatformError(
                "provider_unavailable", "The AI provider could not complete the request"
            ) from None
        if response is None or response.finish_reason == "error":
            raise PlatformError(
                "provider_unavailable", "The AI provider could not complete the request"
            ) from None
        if not isinstance(response.content, str) or not response.content.strip():
            raise PlatformError("provider_unavailable", "The AI provider returned no answer")
        return response.content.replace(settings.api_key, REDACTED)

    return complete


def make_probe(settings, *, transport=None, timeout=PROBE_TIMEOUT_SECONDS, member=False) -> ProbeFn:
    """Build a token-free health probe: list models and require the configured one.

    The answer says *why* it failed, so a status read can tell a rejected credential
    (``provider_key_rejected``, from 401/403) apart from an endpoint that is unreachable or
    does not list the model (``False``). The key only ever enters the request header.
    """
    import httpx

    _require_https(settings)
    if member and transport is None:
        # A saved member key's probe connects like the completion does: only to an
        # address this client resolved and judged public (see _no_redirect_client).
        from mytutoros.services.llm.pinned_transport import pinned_transport

        transport = pinned_transport(httpx.AsyncClient)

    async def probe():
        body = bytearray()
        try:
            async with (
                httpx.AsyncClient(
                    transport=transport, timeout=timeout, follow_redirects=False
                ) as client,
                client.stream(
                    "GET",
                    f"{settings.base_url}/models",
                    headers={
                        "Authorization": f"Bearer {settings.api_key}",
                        "Accept-Encoding": "identity",
                    },
                ) as response,
            ):
                if response.status_code in (401, 403):
                    return PROBE_KEY_REJECTED
                if response.status_code != 200:
                    return False
                # An encoded body is refused rather than decompressed, so decoded
                # bytes equal wire bytes and the cap holds for what is read.
                encoding = response.headers.get("content-encoding", "identity").lower()
                if encoding not in ("identity", ""):
                    return False
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > MAX_MODELS_BODY_BYTES:
                        return False
            payload = json.loads(body)
        except (httpx.HTTPError, ValueError, asyncio.TimeoutError):
            return False
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, list):
            return False
        return any(isinstance(item, dict) and item.get("id") == settings.model for item in data)

    return probe
