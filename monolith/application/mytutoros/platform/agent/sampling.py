"""Optional sampling parameters an OpenAI-compatible endpoint may refuse.

Some gateways and models reject ``temperature`` (or ``reasoning_effort``) with a bare 400 while
accepting the rest of the request. Two defences keep a turn alive:

* a bring-your-own-key turn never sends ``temperature`` at all (the provider default applies);
* any turn that still gets a 400 is retried once without the optional parameters, and the
  ``(base_url, model)`` that needed it is remembered for the life of the process so later calls
  skip the failing shape instead of paying a failed round trip each time.

Only a 400 is retried. 401/403/429/5xx mean something other than "this parameter is not
accepted", so retrying with fewer parameters would hide the real fault. The provider's response
body is never read, logged or returned: it may echo the request.
"""

import threading
from typing import Any

OPTIONAL_SAMPLING_PARAMS = ("temperature", "reasoning_effort")

_lock = threading.Lock()
_rejected: set[tuple[str, str]] = set()


def endpoint_key(base_url: str | None, model: str | None) -> tuple[str, str]:
    return ((base_url or "").strip().rstrip("/").lower(), (model or "").strip())


def remembered_rejection(key: tuple[str, str]) -> bool:
    with _lock:
        return key in _rejected


def remember_rejection(key: tuple[str, str]) -> None:
    with _lock:
        _rejected.add(key)


def forget_rejections() -> None:
    """Test hook: the memory is process-wide."""
    with _lock:
        _rejected.clear()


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


def tolerant_client(client: Any, *, base_url: str | None, model: str | None) -> Any:
    """The same client, retrying a 400 once without the optional sampling parameters."""
    if client is None or not hasattr(getattr(client, "chat", None), "completions"):
        return client
    return _TolerantClient(client, endpoint_key(base_url, model))


class _TolerantClient:
    def __init__(self, inner: Any, key: tuple[str, str]) -> None:
        self._inner = inner
        self.chat = _TolerantChat(inner.chat, key)

    def __getattr__(self, name: str) -> Any:  # anything else the loop may touch
        return getattr(self._inner, name)


class _TolerantChat:
    def __init__(self, inner: Any, key: tuple[str, str]) -> None:
        self._inner = inner
        self.completions = _TolerantCompletions(inner.completions, key)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


class _TolerantCompletions:
    def __init__(self, inner: Any, key: tuple[str, str]) -> None:
        self._inner = inner
        self._key = key

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def create(self, **kwargs: Any):
        import openai

        if remembered_rejection(self._key):
            kwargs = without_sampling(kwargs)
        try:
            return await self._inner.create(**kwargs)
        except openai.BadRequestError:
            stripped = without_sampling(kwargs)
            if len(stripped) == len(kwargs):
                raise
        # Outside the except block so a failing retry is not chained to the first error.
        response = await self._inner.create(**stripped)
        remember_rejection(self._key)
        return response
