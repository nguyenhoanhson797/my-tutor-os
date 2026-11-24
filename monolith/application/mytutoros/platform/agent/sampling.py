"""Optional request features an OpenAI-compatible endpoint may refuse.

Some gateways and models reject ``temperature`` (or ``reasoning_effort``), or the Anthropic-style
``cache_control`` marker, with a bare 400 while accepting the rest of the request. Two defences keep
a turn alive:

* a bring-your-own-key turn never sends ``temperature`` at all (the provider default applies);
* any turn that still gets a 400 is retried without the optional features, one more at a time
  (sampling first, then the cache markers), and the ``(base_url, model)`` that needed it is
  remembered for the life of the process so later calls skip the failing shape instead of paying a
  failed round trip each time. A bare 400 cannot say which feature it meant, so a retry that drops
  several remembers each of them.

Only a 400 is retried. 401/403/429/5xx mean something other than "this parameter is not
accepted", so retrying with fewer parameters would hide the real fault. The provider's response
body is never read, logged or returned: it may echo the request.
"""

import threading
from typing import Any

from .prompt_cache import prompt_caching_applies, with_cache_markers

OPTIONAL_SAMPLING_PARAMS = ("temperature", "reasoning_effort")
SAMPLING = "sampling"
CACHE = "cache"

_lock = threading.Lock()
_rejected: dict[str, set[tuple[str, str]]] = {SAMPLING: set(), CACHE: set()}


def endpoint_key(base_url: str | None, model: str | None) -> tuple[str, str]:
    return ((base_url or "").strip().rstrip("/").lower(), (model or "").strip())


def remembered_rejection(key: tuple[str, str], kind: str = SAMPLING) -> bool:
    with _lock:
        return key in _rejected[kind]


def remember_rejection(key: tuple[str, str], kind: str = SAMPLING) -> None:
    with _lock:
        _rejected[kind].add(key)


def forget_rejections() -> None:
    """Test hook: the memory is process-wide."""
    with _lock:
        for kinds in _rejected.values():
            kinds.clear()


def without_sampling(kwargs: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in kwargs.items() if k not in OPTIONAL_SAMPLING_PARAMS}


def status_class(exc: BaseException) -> str | None:
    """The HTTP status class of a provider refusal, or ``None`` if it was not an HTTP status.

    Exact for the codes an operator acts on (400/401/403/404/429), ``5xx`` for server faults,
    ``4xx`` for the rest. Nothing from the response body.
    """
    code = getattr(exc, "status_code", None)
    if not isinstance(code, int) or isinstance(code, bool):
        return None
    if code in (400, 401, 403, 404, 429):
        return str(code)
    if 500 <= code <= 599:
        return "5xx"
    if 400 <= code <= 499:
        return "4xx"
    return None


def provider_refusal_event(exc: BaseException) -> dict[str, Any] | None:
    """The error event for a provider that answered with an HTTP error status, else ``None``."""
    import openai

    if not isinstance(exc, openai.APIStatusError):
        return None
    status = status_class(exc)
    if status is None:
        return None
    return {
        "type": "error",
        "code": "provider_unavailable",
        "reason": "provider_rejected_request",
        "status": status,
    }


def tolerant_client(
    client: Any, *, base_url: str | None, model: str | None, binding: str | None = None
) -> Any:
    """The same client: prompt-cache markers for an Anthropic model, and a 400 retried without them.

    A 400 is retried without the optional sampling parameters, then without the cache markers.
    """
    if client is None or not hasattr(getattr(client, "chat", None), "completions"):
        return client
    return _TolerantClient(
        client, endpoint_key(base_url, model), prompt_caching_applies(binding, model)
    )


class _TolerantClient:
    def __init__(self, inner: Any, key: tuple[str, str], cache: bool) -> None:
        self._inner = inner
        self.chat = _TolerantChat(inner.chat, key, cache)

    def __getattr__(self, name: str) -> Any:  # anything else the loop may touch
        return getattr(self._inner, name)


class _TolerantChat:
    def __init__(self, inner: Any, key: tuple[str, str], cache: bool) -> None:
        self._inner = inner
        self.completions = _TolerantCompletions(inner.completions, key, cache)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


class _TolerantCompletions:
    def __init__(self, inner: Any, key: tuple[str, str], cache: bool = False) -> None:
        self._inner = inner
        self._key = key
        self._cache = cache

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def _request(self, kwargs: dict[str, Any], dropped: tuple[str, ...]) -> dict[str, Any]:
        """The request as the loop built it, minus the features in ``dropped``, plus markers."""
        request = without_sampling(kwargs) if SAMPLING in dropped else kwargs
        if self._cache and CACHE not in dropped:
            request = with_cache_markers(request)
        return request

    async def create(self, **kwargs: Any):
        import openai

        dropped = tuple(
            kind
            for kind in (SAMPLING, CACHE)
            if remembered_rejection(self._key, kind) and (kind != CACHE or self._cache)
        )
        marked = self._cache and CACHE not in dropped
        try:
            return await self._inner.create(**self._request(kwargs, dropped))
        except openai.BadRequestError as exc:
            failure = exc
        # Drop one more feature per retry, only those this request actually used. Outside the
        # except block so a failing retry is not chained to the first error.
        later = []
        if SAMPLING not in dropped and len(without_sampling(kwargs)) != len(kwargs):
            later.append(SAMPLING)
        if marked:
            later.append(CACHE)
        for kind in later:
            dropped += (kind,)
            try:
                response = await self._inner.create(**self._request(kwargs, dropped))
            except openai.BadRequestError as exc:
                failure = exc
                continue
            for item in dropped:
                remember_rejection(self._key, item)
            return response
        raise failure
