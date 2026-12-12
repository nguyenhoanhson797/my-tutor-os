import json
import threading
import time

import pytest

from mytutoros.platform.agent.gateway import (
    KEY_PROBE_THREAD_PREFIX,
    PROBE_THREAD_PREFIX,
    PROBE_TTL_SECONDS,
    SDKGateway,
)
from mytutoros.platform.agent.provider import ProviderSettings
from mytutoros.platform.agent.router import STATUS_MESSAGES
from mytutoros.platform.errors import PlatformError

BASE_URL = "https://api.ai-box.vn/v1"
MODEL = "ds/deepseek-flash"
FIXTURE_KEY = "sk-offline-fixture-0123456789abcdef"
READY_SELECTION = {"profile_id": "offline-test", "model_id": "offline-test"}
PROBE_THREAD_NAMES = ("agent-provider-probe",)


def _probe_threads_alive():
    return [
        thread
        for thread in threading.enumerate()
        if thread.is_alive()
        and (
            thread.name.startswith(PROBE_THREAD_PREFIX)
            or thread.name.startswith(KEY_PROBE_THREAD_PREFIX)
            or thread.name in PROBE_THREAD_NAMES
        )
    ]


@pytest.fixture(autouse=True)
def _probe_threads_do_not_outlive_their_test():
    # The circuit breaker is process-wide: a probe thread left running by one test
    # would fail every later probe. Each test must leave none behind.
    yield
    deadline = time.monotonic() + 10
    for thread in _probe_threads_alive():
        thread.join(max(0.0, deadline - time.monotonic()))
    leftover = [thread.name for thread in _probe_threads_alive()]
    assert not leftover, f"probe threads outlived their test: {leftover}"


def test_environment_configuration_never_activates_assistance(monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", BASE_URL)
    monkeypatch.setenv("PLATFORM_LLM_MODEL", MODEL)
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "offline-fixture-not-a-real-key")
    settings = ProviderSettings.from_environment()
    assert settings.base_url == BASE_URL
    assert settings.model == MODEL
    assert "offline-fixture-not-a-real-key" not in repr(settings)
    assert not hasattr(settings, "require_verified_grant")
    with pytest.raises(PlatformError) as error:
        SDKGateway().require_available()
    assert error.value.status_code == 503


def test_missing_platform_key_cannot_use_operator_key(monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", BASE_URL)
    monkeypatch.setenv("PLATFORM_LLM_MODEL", MODEL)
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "operator-fixture-not-a-real-key")
    with pytest.raises(PlatformError) as error:
        ProviderSettings.from_environment()
    assert error.value.status_code == 503
    assert "operator-fixture" not in str(error.value)


def _provider_env(monkeypatch, *, base_url=BASE_URL, enabled="true"):
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", enabled)
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", base_url)
    monkeypatch.setenv("PLATFORM_LLM_MODEL", MODEL)
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", FIXTURE_KEY)


def _chat_reply(content="OK", reasoning=None):
    message = {"role": "assistant", "content": content}
    if reasoning is not None:
        message["reasoning_content"] = reasoning
    return {
        "id": "chatcmpl-fixture",
        "object": "chat.completion",
        "created": 0,
        "model": MODEL,
        "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6},
    }


def _models_reply(*ids):
    return {"object": "list", "data": [{"id": x, "object": "model"} for x in ids]}


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class ManualSpawner:
    """Holds background probe refreshes so a test decides when they run."""

    def __init__(self):
        self.pending = []

    def __call__(self, refresh):
        self.pending.append(refresh)

    def run_all(self):
        while self.pending:
            self.pending.pop(0)()


def _no_turn_host(registry, store):
    pytest.fail("Status checks must not open a turn host")


def _ready_gateway(handler, *, clock=None, spawn=None):
    import httpx

    return SDKGateway.from_environment(
        transport=httpx.MockTransport(handler),
        clock=clock or FakeClock(),
        spawn=spawn or ManualSpawner(),
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
    )


def _status_client(gateway, *, session=None, actor=None):
    from uuid import uuid4

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.platform.agent.router import router
    from mytutoros.platform.context import ActorContext
    from mytutoros.platform.dependencies import get_session, require_actor
    from mytutoros.platform.identity.verification import require_verified_actor

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.state.agent_gateway = gateway
    actor = actor or ActorContext(uuid4(), uuid4(), uuid4())
    # Status reads the actor's saved key source; None means "no saved settings".
    app.dependency_overrides[get_session] = lambda: session
    app.dependency_overrides[require_actor] = lambda: actor
    # Availability requires a verified user (3.4), so the status route runs as a verified actor.
    app.dependency_overrides[require_verified_actor] = lambda: actor
    return TestClient(app)


def test_status_available_with_valid_env(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=_models_reply("other/model", MODEL))

    clock, spawner = FakeClock(), ManualSpawner()
    gateway = _ready_gateway(handler, clock=clock, spawn=spawner)
    client = _status_client(gateway)

    body = client.get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "probe_pending"
    assert seen == [], "the request never waits for the probe"
    spawner.run_all()

    body = client.get("/api/v1/agent/status").json()
    assert body["available"] is True
    assert body["reason"] is None
    assert body["model"] == MODEL
    assert len(seen) == 1
    request = seen[0]
    assert request.method == "GET"
    assert str(request.url) == f"{BASE_URL}/models"
    assert request.headers["authorization"] == f"Bearer {FIXTURE_KEY}"

    clock.now += 59
    assert client.get("/api/v1/agent/status").json()["available"] is True
    assert spawner.pending == [], "probe result is cached for 60 seconds"
    clock.now += 2
    # An expired cache starts a refresh but keeps serving the last good answer.
    # Reporting "pending" here made a healthy agent flip to unavailable for a few
    # seconds on every TTL expiry, which the composer rendered as the offline face.
    body = client.get("/api/v1/agent/status").json()
    assert body["available"] is True
    assert body["reason"] is None
    spawner.run_all()
    assert client.get("/api/v1/agent/status").json()["available"] is True
    assert len(seen) == 2, "probe is repeated after the cache expires"


def test_status_matches_start_path_without_runtime(monkeypatch):
    import httpx

    _provider_env(monkeypatch)

    def handler(request):
        pytest.fail("A gateway that cannot run tasks must not probe the provider")

    spawner = ManualSpawner()
    # Only the gateway without a turn host. The composition root's gateway needs no model
    # grant (3.4), so it reaches the probe and is covered by test_limits.py instead.
    gateways = [SDKGateway.from_environment(transport=httpx.MockTransport(handler), spawn=spawner)]
    for gateway in gateways:
        with pytest.raises(PlatformError):
            gateway.require_available()
        body = _status_client(gateway).get("/api/v1/agent/status").json()
        assert body["available"] is False
        assert body["reason"] == "runtime_not_ready"
        assert "not available" in body["message"]
    assert spawner.pending == []


def test_status_unavailable_when_probe_fails(monkeypatch):
    import httpx

    _provider_env(monkeypatch)

    def server_error(request):
        return httpx.Response(500, json={"error": {"message": "upstream down"}})

    def unauthorized(request):
        return httpx.Response(401, json={"error": {"message": "bad key"}})

    def unreachable(request):
        raise httpx.ConnectError("connection refused", request=request)

    def model_missing(request):
        return httpx.Response(200, json=_models_reply("other/model"))

    def not_json(request):
        return httpx.Response(200, text="<html>gateway</html>")

    for handler, expected in (
        (server_error, "probe_failed"),
        (unauthorized, "provider_key_rejected"),
        (unreachable, "probe_failed"),
        (model_missing, "probe_failed"),
        (not_json, "probe_failed"),
    ):
        spawner = ManualSpawner()
        client = _status_client(_ready_gateway(handler, spawn=spawner))
        assert client.get("/api/v1/agent/status").json()["reason"] == "probe_pending"
        spawner.run_all()
        response = client.get("/api/v1/agent/status")
        assert response.status_code == 200
        body = response.json()
        assert body["available"] is False, handler.__name__
        assert body["reason"] == expected, handler.__name__
        assert body["model"] == MODEL


def test_failed_probe_is_cached_across_requests(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(503)

    clock, spawner = FakeClock(), ManualSpawner()
    client = _status_client(_ready_gateway(handler, clock=clock, spawn=spawner))
    client.get("/api/v1/agent/status")
    spawner.run_all()
    for _ in range(3):
        clock.now += 15
        assert client.get("/api/v1/agent/status").json()["reason"] == "probe_failed"
    assert spawner.pending == []
    assert len(calls) == 1


def test_probe_is_single_flight(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    spawner = ManualSpawner()
    client = _status_client(
        _ready_gateway(
            lambda request: httpx.Response(200, json=_models_reply(MODEL)), spawn=spawner
        )
    )
    for _ in range(5):
        assert client.get("/api/v1/agent/status").json()["reason"] == "probe_pending"
    assert len(spawner.pending) == 1
    spawner.run_all()
    assert client.get("/api/v1/agent/status").json()["available"] is True


def test_status_never_waits_for_a_slow_probe(monkeypatch):
    import asyncio
    import threading

    import httpx

    _provider_env(monkeypatch)
    release, finished = threading.Event(), threading.Event()

    def slow(request):
        release.wait(10)
        finished.set()
        return httpx.Response(200, json=_models_reply(MODEL))

    # Default spawner: a real background thread.
    gateway = SDKGateway.from_environment(
        transport=httpx.MockTransport(slow),
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
    )

    async def from_event_loop():
        return gateway.status()

    started = time.monotonic()
    try:
        assert asyncio.run(from_event_loop())["reason"] == "probe_pending"
        assert _status_client(gateway).get("/api/v1/agent/status").json()["reason"] == (
            "probe_pending"
        )
        assert time.monotonic() - started < 2
    finally:
        release.set()
    assert finished.wait(5)
    deadline = time.monotonic() + 5
    while gateway.status()["reason"] == "probe_pending" and time.monotonic() < deadline:
        time.sleep(0.05)
    assert gateway.status()["available"] is True


def test_probe_has_wall_clock_cap(monkeypatch):
    import asyncio

    import httpx

    from mytutoros.platform.agent import gateway as gateway_module

    _provider_env(monkeypatch)
    monkeypatch.setattr(gateway_module, "PROBE_DEADLINE_SECONDS", 0.2)

    async def hangs(request):
        await asyncio.sleep(30)
        return httpx.Response(200, json=_models_reply(MODEL))

    spawner = ManualSpawner()
    gateway = _ready_gateway(hangs, spawn=spawner)
    assert gateway.status()["reason"] == "probe_pending"
    started = time.monotonic()
    spawner.run_all()
    assert time.monotonic() - started < 5
    assert gateway.status()["reason"] == "probe_failed"


def test_status_unavailable_when_agent_disabled(monkeypatch):
    import httpx

    _provider_env(monkeypatch, enabled="false")

    def handler(request):
        pytest.fail("A disabled assistant must not call the provider")

    spawner = ManualSpawner()
    gateway = SDKGateway.from_environment(
        transport=httpx.MockTransport(handler),
        spawn=spawner,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
    )
    body = _status_client(gateway).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "disabled"
    assert spawner.pending == []


def test_status_not_configured_without_provider_settings(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", "true")
    for name in ("PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    gateway = SDKGateway.from_environment(
        model_selection=READY_SELECTION, turn_host_factory=_no_turn_host
    )
    body = _status_client(gateway).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "not_configured"
    assert body["model"] is None


def test_key_never_in_status_or_logs(monkeypatch, caplog):
    import asyncio
    import logging

    import httpx
    from loguru import logger

    _provider_env(monkeypatch)
    caplog.set_level(logging.DEBUG)
    loguru_lines = []
    sink = logger.add(lambda message: loguru_lines.append(str(message)), level="TRACE")

    def echoes_key(request):
        # A hostile or misconfigured upstream that reflects the credential.
        return httpx.Response(401, json={"error": {"message": f"Invalid key {FIXTURE_KEY}"}})

    try:
        spawner = ManualSpawner()
        gateway = _ready_gateway(echoes_key, spawn=spawner)
        client = _status_client(gateway)
        client.get("/api/v1/agent/status")
        spawner.run_all()
        response = client.get("/api/v1/agent/status")
        with pytest.raises(PlatformError) as failure:
            asyncio.run(gateway._complete("prompt", "system"))
    finally:
        logger.remove(sink)

    assert response.json()["reason"] == "provider_key_rejected"
    assert FIXTURE_KEY not in response.text
    assert FIXTURE_KEY not in str(failure.value)
    assert FIXTURE_KEY not in json.dumps(failure.value.details)
    assert FIXTURE_KEY not in repr(gateway.__dict__)
    assert FIXTURE_KEY not in caplog.text
    assert all(FIXTURE_KEY not in line for line in loguru_lines)


def test_forced_tool_choice_refusal_logs_no_provider_text(monkeypatch):
    from loguru import logger

    from mytutoros.services.llm.provider_core import openai_compat_provider as module

    _provider_env(monkeypatch)
    monkeypatch.setattr(module, "disable_forced_tool_choice_at_runtime", lambda *args: None)
    provider = module.OpenAICompatProvider.__new__(module.OpenAICompatProvider)
    provider._provider_name = "custom"
    provider.default_model = "offline-test"
    # The upstream refusal echoes the credential, so the message itself must stay out of logs.
    refusal = Exception(f"Thinking mode does not support this tool_choice; key {FIXTURE_KEY}")

    lines = []
    sink = logger.add(lambda message: lines.append(str(message)), level="TRACE")
    try:
        retried = provider._note_forced_tool_choice_rejected(
            refusal, {"type": "function", "name": "ask_user"}, "offline-test"
        )
    finally:
        logger.remove(sink)

    assert retried is True
    assert any("error_type=Exception" in line for line in lines), "the refusal must be logged"
    assert all(FIXTURE_KEY not in line for line in lines)


def test_completion_scrubs_key_from_text(monkeypatch):
    import asyncio

    import httpx

    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)

    def leaks(request):
        return httpx.Response(200, json=_chat_reply(f'{{"text": "key is {FIXTURE_KEY}"}}'))

    complete = make_completion(
        ProviderSettings.from_environment(), transport=httpx.MockTransport(leaks)
    )
    text = asyncio.run(complete("prompt", "system"))
    assert FIXTURE_KEY not in text
    assert text.startswith('{"text": "key is ')


def test_http_base_url_rejected(monkeypatch):
    import httpx

    from mytutoros.platform.agent.provider import make_completion, make_probe

    _provider_env(monkeypatch, base_url="http://api.ai-box.vn/v1")
    with pytest.raises(PlatformError) as error:
        ProviderSettings.from_environment()
    assert error.value.status_code == 503

    def handler(request):
        pytest.fail("A plain-HTTP base URL must never receive the key")

    spawner = ManualSpawner()
    gateway = SDKGateway.from_environment(
        transport=httpx.MockTransport(handler),
        spawn=spawner,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
    )
    body = _status_client(gateway).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "invalid_configuration"
    assert body["model"] is None
    assert spawner.pending == []

    # Defense in depth: settings built without from_environment are re-checked.
    plain = ProviderSettings("http://api.ai-box.vn/v1", MODEL, FIXTURE_KEY)
    for build in (make_completion, make_probe):
        with pytest.raises(PlatformError) as refused:
            build(plain, transport=httpx.MockTransport(handler))
        assert refused.value.details["reason"] == "invalid_configuration"


def test_completion_returns_content_and_rejects_reasoning_only_reply(monkeypatch):
    import asyncio

    import httpx

    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)
    replies = [
        _chat_reply('{"text": "Fractions"}', reasoning="thinking"),
        _chat_reply(None, reasoning="ran out of budget while thinking"),
    ]
    seen = []

    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json=replies.pop(0))

    complete = make_completion(
        ProviderSettings.from_environment(), transport=httpx.MockTransport(handler)
    )
    assert asyncio.run(complete("user prompt", "system prompt")) == '{"text": "Fractions"}'
    assert seen[0]["messages"] == [
        {"role": "system", "content": "system prompt"},
        {"role": "user", "content": "user prompt"},
    ]
    assert seen[0]["max_tokens"] >= 4096
    with pytest.raises(PlatformError) as error:
        asyncio.run(complete("user prompt", "system prompt"))
    assert error.value.code == "provider_unavailable"


class _CloseFails:
    """A provider whose answer arrives but whose client close raises a non-HTTP error."""

    def __init__(self, response):
        self._response = response

    async def chat(self, messages, max_tokens):
        return self._response

    async def aclose(self):
        raise RuntimeError("close failed")


def test_close_error_after_answer_keeps_answer(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from mytutoros.platform.agent import provider as provider_module
    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)
    answer = SimpleNamespace(content='{"text": "Kept"}', finish_reason="stop")
    monkeypatch.setattr(
        provider_module, "build_provider", lambda settings, **kwargs: _CloseFails(answer)
    )
    complete = make_completion(ProviderSettings.from_environment())
    assert asyncio.run(complete("user prompt", "system prompt")) == '{"text": "Kept"}'


def test_close_error_without_answer_fails_closed(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from mytutoros.platform.agent import provider as provider_module
    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)
    failed = SimpleNamespace(content=None, finish_reason="error")
    monkeypatch.setattr(
        provider_module, "build_provider", lambda settings, **kwargs: _CloseFails(failed)
    )
    complete = make_completion(ProviderSettings.from_environment())
    with pytest.raises(PlatformError) as refused:
        asyncio.run(complete("user prompt", "system prompt"))
    assert refused.value.code == "provider_unavailable"


class _ChatRaises:
    """A provider whose chat call fails with an error that is neither OpenAI nor HTTP."""

    async def chat(self, messages, max_tokens):
        raise RuntimeError("provider internals leaked")

    async def aclose(self):
        pass


def test_unexpected_chat_failure_maps_to_fixed_platform_error(monkeypatch):
    import asyncio

    from mytutoros.platform.agent import provider as provider_module
    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)
    monkeypatch.setattr(provider_module, "build_provider", lambda settings, **kwargs: _ChatRaises())
    complete = make_completion(ProviderSettings.from_environment())
    with pytest.raises(PlatformError) as refused:
        asyncio.run(complete("user prompt", "system prompt"))
    assert refused.value.code == "provider_unavailable"
    assert "provider internals" not in refused.value.message


def test_platform_client_keeps_tls_verification_and_timeout(monkeypatch):
    import asyncio
    import ssl

    from mytutoros.platform.agent import provider as provider_module
    from mytutoros.services.llm import openai_http_client

    # Even if the upstream operator setting asks to skip TLS checks.
    monkeypatch.setattr(
        openai_http_client, "load_system_settings", lambda: {"disable_ssl_verify": True}
    )
    settings = ProviderSettings(BASE_URL, MODEL, FIXTURE_KEY)
    provider = provider_module.build_provider(settings, timeout=7.5)
    try:
        client = provider._client
        assert client.timeout == 7.5
        context = client._client._transport._pool._ssl_context
        assert context.verify_mode == ssl.CERT_REQUIRED
        assert context.check_hostname is True
    finally:
        asyncio.run(provider.aclose())


def test_composition_root_wires_provider_from_environment(monkeypatch):
    from mytutoros.app.platform_agent import agent_gateway, open_turn_host

    _provider_env(monkeypatch)
    gateway = agent_gateway()
    assert gateway.policy.enabled is True
    assert gateway._complete is not None
    assert gateway.turn_host_factory is open_turn_host


def _start_refusal(gateway):
    with pytest.raises(PlatformError) as refused:
        gateway.require_available()
    assert refused.value.status_code == 503
    return refused.value.details.get("reason")


def test_start_accepted_with_fresh_probe_success(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    spawner = ManualSpawner()
    gateway = _ready_gateway(
        lambda request: httpx.Response(200, json=_models_reply(MODEL)), spawn=spawner
    )
    gateway.status()
    spawner.run_all()
    gateway.require_available()


def test_start_refused_when_probe_failed(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    spawner = ManualSpawner()
    gateway = _ready_gateway(lambda request: httpx.Response(503), spawn=spawner)
    gateway.status()
    spawner.run_all()
    assert _start_refusal(gateway) == "probe_failed"
    assert spawner.pending == []


def test_start_refused_while_probe_pending_without_waiting(monkeypatch):
    _provider_env(monkeypatch)

    def handler(request):
        pytest.fail("A start request must never wait on the provider")

    spawner = ManualSpawner()
    gateway = _ready_gateway(handler, spawn=spawner)
    started = time.monotonic()
    assert _start_refusal(gateway) == "probe_pending"
    assert _start_refusal(gateway) == "probe_pending"
    assert time.monotonic() - started < 1
    assert len(spawner.pending) == 1, "start and status share one single-flight refresh"
    assert gateway.status()["reason"] == "probe_pending"
    assert len(spawner.pending) == 1


def test_run_path_does_not_probe(monkeypatch, tmp_path):
    from mytutoros.platform.agent.adapters import StorageAdapter

    _provider_env(monkeypatch)

    def handler(request):
        pytest.fail("The worker run path must not call the health probe")

    spawner = ManualSpawner()
    gateway = _ready_gateway(handler, spawn=spawner)
    gateway.storage = StorageAdapter(tmp_path)
    gateway.policy = gateway.policy.__class__(enabled=True, max_input_chars=10)
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    with pytest.raises(PlatformError) as refused:
        gateway.run(
            None,
            "tutor",
            {},
            "Long prompt over budget",
            "sub",
            lambda: None,
            resolved=ResolvedTurn(
                provider="openai",
                model="m",
                base_url="https://api.example.com",
                api_key="k",
                binding="openai",
            ),
        )
    assert refused.value.code == "rate_limited"
    assert spawner.pending == []


def test_hung_probe_flag_goes_stale_after_cap(monkeypatch):
    import httpx

    from mytutoros.platform.agent import gateway as gateway_module

    _provider_env(monkeypatch)
    clock, spawner = FakeClock(), ManualSpawner()
    gateway = _ready_gateway(
        lambda request: httpx.Response(200, json=_models_reply(MODEL)), clock=clock, spawn=spawner
    )
    assert gateway.status()["reason"] == "probe_pending"
    hung = spawner.pending.pop()  # this refresh never returns
    clock.now += (
        gateway_module.PROBE_DEADLINE_SECONDS + gateway_module.PROBE_STALE_MARGIN_SECONDS + 1
    )
    assert gateway.status()["reason"] == "probe_failed"
    clock.now += gateway_module.PROBE_TTL_SECONDS + 1
    assert gateway.status()["reason"] == "probe_pending"
    assert len(spawner.pending) == 1, "a new refresh starts once the hung one is stale"
    hung()  # a late result from the abandoned refresh is ignored
    assert gateway.status()["reason"] == "probe_pending"
    spawner.run_all()
    assert gateway.status()["available"] is True


def test_probe_blocking_calls_use_named_executor(monkeypatch):
    import asyncio
    import threading

    from mytutoros.platform.agent import gateway as gateway_module
    from mytutoros.platform.agent.policy import AgentPolicy

    _provider_env(monkeypatch)
    names = []

    async def probe():
        loop = asyncio.get_running_loop()
        names.append(await loop.run_in_executor(None, lambda: threading.current_thread().name))
        return True

    spawner = ManualSpawner()
    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda prompt, system: None,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
        probe=probe,
        model=MODEL,
        clock=FakeClock(),
        spawn=spawner,
    )
    gateway.status()
    spawner.run_all()
    assert gateway._probe_running is False
    assert gateway.status()["available"] is True
    assert names[0].startswith(gateway_module.PROBE_THREAD_PREFIX)


def test_blocked_loop_thread_without_executor_worker_stops_new_spawns(monkeypatch):
    import threading

    from mytutoros.platform.agent import gateway as gateway_module
    from mytutoros.platform.agent.policy import AgentPolicy

    _provider_env(monkeypatch)
    release = threading.Event()
    spawned = []

    async def probe():
        # A blocking call on the loop thread: wait_for cannot cancel it, and no
        # executor worker exists for the name-based breaker to find.
        release.wait(10)
        return True

    def spawn(refresh):
        thread = gateway_module._spawn_thread(refresh)
        spawned.append(thread)
        return thread

    clock = FakeClock()
    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda prompt, system: None,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
        probe=probe,
        model=MODEL,
        clock=clock,
        spawn=spawn,
    )
    try:
        assert gateway.status()["reason"] == "probe_pending"
        clock.now += (
            gateway_module.PROBE_DEADLINE_SECONDS + gateway_module.PROBE_STALE_MARGIN_SECONDS + 1
        )
        assert gateway.status()["reason"] == "probe_failed", "the hung refresh is abandoned"
        for _ in range(3):
            clock.now += gateway_module.PROBE_TTL_SECONDS + 1
            assert gateway.status()["reason"] == "probe_failed"
        assert len(spawned) == 1, "a stuck probe thread must not multiply"
        assert spawned[0].is_alive()
    finally:
        release.set()
    spawned[0].join(timeout=5)
    assert not spawned[0].is_alive()
    clock.now += gateway_module.PROBE_TTL_SECONDS + 1
    # Hold the second probe: with the release event left set it can finish before this read
    # re-checks the cache, and the read then legitimately reports the fresh success instead
    # of pending. Blocking it makes the "a new probe started" assertion deterministic.
    release.clear()
    assert gateway.status()["reason"] == "probe_pending", "probing resumes once the thread exits"
    assert len(spawned) == 2
    release.set()
    spawned[1].join(timeout=5)


def test_refresh_logs_fixed_message_on_unexpected_error(caplog):
    import logging

    async def explodes():
        raise RuntimeError(f"{BASE_URL}/models Authorization: Bearer {FIXTURE_KEY}")

    spawner = ManualSpawner()
    gateway = SDKGateway(
        __import__("mytutoros.platform.agent.policy", fromlist=["AgentPolicy"]).AgentPolicy(
            enabled=True
        ),
        complete=lambda prompt, system: None,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
        probe=explodes,
        spawn=spawner,
        clock=FakeClock(),
    )
    caplog.set_level(logging.DEBUG)
    gateway.status()
    spawner.run_all()
    assert gateway.status()["reason"] == "probe_failed"
    assert "health probe failed" in caplog.text
    assert BASE_URL not in caplog.text
    assert FIXTURE_KEY not in caplog.text


def test_spawn_runs_outside_the_probe_lock(monkeypatch):
    import httpx

    _provider_env(monkeypatch)
    locked = []
    holder = {}

    def spawn(refresh):
        locked.append(holder["gateway"]._probe_lock.locked())

    holder["gateway"] = _ready_gateway(
        lambda request: httpx.Response(200, json=_models_reply(MODEL)), spawn=spawn
    )
    holder["gateway"].status()
    assert locked == [False]


def test_sdk_client_kwargs_keep_tls_verification(monkeypatch):
    from mytutoros.services.llm import openai_http_client

    monkeypatch.setattr(
        openai_http_client, "load_system_settings", lambda: {"disable_ssl_verify": True}
    )
    kwargs = openai_http_client.openai_sdk_client_kwargs(
        api_key=FIXTURE_KEY, base_url=BASE_URL, disable_ssl_verify=False
    )
    assert "http_client" not in kwargs


def test_models_probe_rejects_oversized_body(monkeypatch):
    import asyncio

    import httpx

    from mytutoros.platform.agent.provider import make_probe

    _provider_env(monkeypatch)
    oversized = json.dumps({**_models_reply(MODEL), "padding": "x" * 2_000_000})

    def handler(request):
        return httpx.Response(200, text=oversized)

    probe = make_probe(ProviderSettings.from_environment(), transport=httpx.MockTransport(handler))
    assert asyncio.run(probe()) is False


def test_probe_finishing_near_cap_is_not_recorded_as_failure(monkeypatch):
    import httpx

    from mytutoros.platform.agent import gateway as gateway_module

    _provider_env(monkeypatch)
    clock, spawner = FakeClock(), ManualSpawner()
    gateway = _ready_gateway(
        lambda request: httpx.Response(200, json=_models_reply(MODEL)), clock=clock, spawn=spawner
    )
    assert gateway.status()["reason"] == "probe_pending"
    clock.now += gateway_module.PROBE_DEADLINE_SECONDS + 1
    assert gateway.status()["reason"] == "probe_pending", "a probe near the cap is not yet stale"
    spawner.run_all()
    assert gateway.status()["available"] is True


def test_spawn_failure_fails_closed_and_resets_state(monkeypatch):
    import httpx

    from mytutoros.platform.agent import gateway as gateway_module

    _provider_env(monkeypatch)
    attempts = []

    def broken_spawn(refresh):
        attempts.append(refresh)
        raise RuntimeError("cannot start thread")

    clock = FakeClock()
    gateway = _ready_gateway(
        lambda request: httpx.Response(200, json=_models_reply(MODEL)),
        clock=clock,
        spawn=broken_spawn,
    )
    assert gateway.status()["reason"] == "probe_failed"
    assert gateway._probe_running is False
    clock.now += gateway_module.PROBE_TTL_SECONDS + 1
    assert gateway.status()["reason"] == "probe_failed"
    assert len(attempts) == 2, "a failed start is retried after the cache expires"


def test_stuck_resolver_never_multiplies_threads(monkeypatch):
    import asyncio
    import threading
    import time

    from mytutoros.platform.agent import gateway as gateway_module
    from mytutoros.platform.agent.policy import AgentPolicy

    _provider_env(monkeypatch)
    monkeypatch.setattr(gateway_module, "PROBE_DEADLINE_SECONDS", 0.2)
    monkeypatch.setattr(gateway_module, "PROBE_STALE_MARGIN_SECONDS", 0.2)
    release = threading.Event()
    entered = []

    def stuck_resolver():
        # Stands in for a getaddrinfo call that never returns.
        entered.append(threading.current_thread().name)
        release.wait(20)

    async def probe():
        loop = asyncio.get_running_loop()
        await loop.run_in_executor(None, stuck_resolver)
        return True

    clock = FakeClock()
    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda prompt, system: None,
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
        probe=probe,
        model=MODEL,
        clock=clock,
    )
    try:
        for _ in range(3):
            gateway.status()
            deadline = time.monotonic() + 5
            while gateway._probe_running and time.monotonic() < deadline:
                time.sleep(0.02)
            clock.now += gateway_module.PROBE_TTL_SECONDS + 1
        stuck = [
            thread
            for thread in threading.enumerate()
            if thread.name.startswith(gateway_module.PROBE_THREAD_PREFIX) and thread.is_alive()
        ]
        assert len(entered) == 1, "no new resolver call while the stuck one is alive"
        assert len(stuck) == 1
        assert gateway.status()["reason"] == "probe_failed"
    finally:
        release.set()
        for thread in _probe_threads_alive():
            thread.join(timeout=5)


def test_close_error_after_good_answer_keeps_answer(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    import httpx

    from mytutoros.platform.agent import provider as provider_module
    from mytutoros.platform.agent.provider import make_completion

    _provider_env(monkeypatch)

    class CloseFails:
        async def chat(self, messages, max_tokens):
            return SimpleNamespace(content='{"text": "kept"}', finish_reason="stop")

        async def aclose(self):
            raise httpx.HTTPError("close failed")

    monkeypatch.setattr(provider_module, "build_provider", lambda settings, **kwargs: CloseFails())
    complete = make_completion(ProviderSettings.from_environment())
    assert asyncio.run(complete("prompt", "system")) == '{"text": "kept"}'


def test_models_probe_asks_for_identity_and_refuses_encoded_body(monkeypatch):
    import asyncio
    import gzip

    import httpx

    from mytutoros.platform.agent.provider import make_probe

    _provider_env(monkeypatch)
    seen = []
    compressed = gzip.compress(json.dumps(_models_reply(MODEL)).encode())

    def handler(request):
        seen.append(request.headers.get("accept-encoding"))
        return httpx.Response(200, content=compressed, headers={"content-encoding": "gzip"})

    probe = make_probe(ProviderSettings.from_environment(), transport=httpx.MockTransport(handler))
    assert asyncio.run(probe()) is False
    assert seen == ["identity"]


def test_models_probe_refuses_valid_listing_over_cap_split_across_chunks(monkeypatch):
    import asyncio

    import httpx

    from mytutoros.platform.agent.provider import make_probe

    _provider_env(monkeypatch)
    # Valid JSON that lists the configured model. Each chunk is under the cap; their sum is over it.
    head = b'{"data":[{"id":"' + MODEL.encode() + b'"}],"pad":"'
    tail = b'"}'
    padding = b"x" * 600_000

    class Chunks(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield head + padding
            yield padding + tail

    def handler(request):
        return httpx.Response(200, stream=Chunks())

    probe = make_probe(ProviderSettings.from_environment(), transport=httpx.MockTransport(handler))
    assert asyncio.run(probe()) is False


class _SettingsSession:
    """The two reads ``key_source`` makes: the settings rows and the platform-key flag."""

    def __init__(self, rows):
        self._rows = rows

    def scalars(self, statement):  # noqa: ARG002
        rows = self._rows
        return type("Rows", (), {"all": lambda self: list(rows)})()

    def scalar(self, statement):  # noqa: ARG002
        return None


def _byok_actor_and_session(model="gpt-4o-mini"):
    from types import SimpleNamespace
    from uuid import uuid4

    from mytutoros.platform.context import ActorContext

    actor = ActorContext(uuid4(), uuid4(), uuid4())
    row = SimpleNamespace(
        scope="user",
        user_id=actor.user_id,
        provider="openai",
        model=model,
        base_url=None,
        key_ciphertext="sealed-not-a-key",
        key_last4="cdef",
    )
    return actor, _SettingsSession([row])


def _no_platform_provider(monkeypatch, enabled="true", *, transport=None, clock=None, spawn=None):
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", enabled)
    for name in ("PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    return SDKGateway.from_environment(
        model_selection=READY_SELECTION,
        turn_host_factory=_no_turn_host,
        transport=transport,
        clock=clock,
        spawn=spawn,
    )


def _resolved_byok(model="gpt-4o-mini", *, key=FIXTURE_KEY):
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    return ResolvedTurn(
        provider="openai",
        model=model,
        base_url=BASE_URL,
        api_key=key,
        binding="openai",
        billing="byok",
    )


def _patch_member_key(monkeypatch, resolved, *, source="user"):
    """Point status at one saved key: its metadata, and the credential a run would resolve."""
    from types import SimpleNamespace

    from mytutoros.platform.agent import turn_credentials

    monkeypatch.setattr(
        turn_credentials,
        "key_metadata",
        lambda session, actor, *_: SimpleNamespace(key_source=source, model=resolved.model),
    )
    monkeypatch.setattr(turn_credentials, "resolve_turn", lambda session, actor, *_: resolved)


def test_status_probes_a_member_key_instead_of_trusting_it(monkeypatch):
    # A member key admits a run without the platform provider; that is no proof the key works.
    import httpx

    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=_models_reply("gpt-4o-mini"))

    clock, spawner = FakeClock(), ManualSpawner()
    gateway = _no_platform_provider(
        monkeypatch, transport=httpx.MockTransport(handler), clock=clock, spawn=spawner
    )
    actor, session = _byok_actor_and_session()
    _patch_member_key(monkeypatch, _resolved_byok())
    client = _status_client(gateway, session=session, actor=actor)

    body = client.get("/api/v1/agent/status").json()
    assert body["available"] is False, "a stored key alone is never an available answer"
    assert body["reason"] == "probe_pending"
    assert body["model"] == "gpt-4o-mini"
    assert seen == [], "the request never waits for the probe"

    spawner.run_all()
    response = client.get("/api/v1/agent/status")
    body = response.json()
    assert body["available"] is True
    assert body["reason"] is None
    assert body["model"] == "gpt-4o-mini"
    assert len(seen) == 1
    assert str(seen[0].url) == f"{BASE_URL}/models"
    assert seen[0].headers["authorization"] == f"Bearer {FIXTURE_KEY}"
    assert FIXTURE_KEY not in response.text

    clock.now += PROBE_TTL_SECONDS - 1
    assert client.get("/api/v1/agent/status").json()["available"] is True
    assert len(seen) == 1, "the member-key probe is cached for 60 seconds"
    clock.now += 2
    assert client.get("/api/v1/agent/status").json()["available"] is True
    spawner.run_all()
    assert len(seen) == 2, "the probe is repeated after the cache expires"


@pytest.mark.parametrize("source", ["user", "workspace"])
def test_status_reports_a_rejected_member_key(monkeypatch, source):
    import httpx

    def handler(request):
        return httpx.Response(401, json={"error": {"message": "bad key"}})

    spawner = ManualSpawner()
    gateway = _no_platform_provider(
        monkeypatch, transport=httpx.MockTransport(handler), spawn=spawner
    )
    actor, session = _byok_actor_and_session()
    _patch_member_key(monkeypatch, _resolved_byok(), source=source)
    client = _status_client(gateway, session=session, actor=actor)

    assert client.get("/api/v1/agent/status").json()["reason"] == "probe_pending"
    spawner.run_all()
    response = client.get("/api/v1/agent/status")
    body = response.json()
    assert body["available"] is False
    assert body["reason"] == "provider_key_rejected"
    assert body["model"] == "gpt-4o-mini"
    assert "rejected the saved key" in body["message"]
    assert FIXTURE_KEY not in response.text


def test_member_key_probes_are_cached_per_credential(monkeypatch):
    from types import SimpleNamespace

    import httpx

    from mytutoros.platform.agent import turn_credentials

    def handler(request):
        key = request.headers["authorization"].removeprefix("Bearer ")
        if key.endswith("good-key"):
            return httpx.Response(200, json=_models_reply("gpt-4o-mini"))
        return httpx.Response(401)

    spawner = ManualSpawner()
    gateway = _no_platform_provider(
        monkeypatch, transport=httpx.MockTransport(handler), spawn=spawner
    )
    left_actor, left_session = _byok_actor_and_session()
    right_actor, right_session = _byok_actor_and_session()
    resolved = {
        left_actor.user_id: _resolved_byok(key="sk-left-good-key"),
        right_actor.user_id: _resolved_byok(key="sk-right-bad-key"),
    }
    monkeypatch.setattr(
        turn_credentials,
        "key_metadata",
        lambda session, actor, *_: SimpleNamespace(key_source="user", model="gpt-4o-mini"),
    )
    monkeypatch.setattr(
        turn_credentials, "resolve_turn", lambda session, actor, *_: resolved[actor.user_id]
    )

    left = _status_client(gateway, session=left_session, actor=left_actor)
    right = _status_client(gateway, session=right_session, actor=right_actor)
    assert left.get("/api/v1/agent/status").json()["reason"] == "probe_pending"
    assert right.get("/api/v1/agent/status").json()["reason"] == "probe_pending"
    spawner.run_all()

    left_body = left.get("/api/v1/agent/status").json()
    right_body = right.get("/api/v1/agent/status").json()
    assert left_body["available"] is True
    assert right_body["available"] is False
    assert right_body["reason"] == "provider_key_rejected", (
        "one member's key answer is not another's"
    )


def test_status_reports_a_member_key_that_cannot_be_opened(monkeypatch):
    from types import SimpleNamespace

    from mytutoros.platform.agent import turn_credentials

    spawner = ManualSpawner()
    gateway = _no_platform_provider(monkeypatch, spawn=spawner)
    actor, session = _byok_actor_and_session()

    def unreadable(session, actor, *_):  # noqa: ARG001
        raise PlatformError(
            "provider_unavailable",
            "The saved provider key could not be read",
            details={"reason": "key_unreadable"},
        )

    monkeypatch.setattr(
        turn_credentials,
        "key_metadata",
        lambda session, actor, *_: SimpleNamespace(key_source="user", model="gpt-4o-mini"),
    )
    monkeypatch.setattr(turn_credentials, "resolve_turn", unreadable)

    body = _status_client(gateway, session=session, actor=actor).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "key_unreadable"
    assert spawner.pending == [], "an unreadable key is answered without a probe"


def test_status_not_configured_without_any_key(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "not_configured"


def test_status_disabled_policy_ignores_member_key(monkeypatch):
    gateway = _no_platform_provider(monkeypatch, enabled="false")
    actor, session = _byok_actor_and_session()
    body = _status_client(gateway, session=session, actor=actor).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "disabled"


def _cli_health(*, installed=True, available=True, signed_in=True, policy="conditions"):
    from mytutoros.services.subagent.backend_probe import BackendHealth

    return BackendHealth(
        id="claude",
        label="Claude Code",
        installed=installed,
        signed_in=signed_in,
        policy=policy,
        available=available,
    )


def _saved_claude(monkeypatch):
    from mytutoros.platform.agent import cli_backend

    monkeypatch.setenv("PLATFORM_AGENT_BACKENDS_ENABLED", "true")
    monkeypatch.setattr(
        cli_backend, "saved_choice", lambda session, actor: {"id": "claude", "model": None}
    )


def test_status_with_claude_code_selected_and_cli_available_is_ready(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", lambda: [_cli_health()])
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["available"] is True
    assert body["reason"] is None


@pytest.mark.parametrize(
    ("health", "reason"),
    (
        (_cli_health(installed=False, available=False, signed_in=None), "not_installed"),
        (_cli_health(available=False, signed_in=False), "not_available"),
        (_cli_health(signed_in=None), "sign_in_unknown"),
    ),
)
def test_status_with_claude_code_selected_names_the_reason_never_bare_offline(
    monkeypatch, health, reason
):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", lambda: [health])
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == reason
    assert body["reason"] != "not_configured"
    assert body["message"] != STATUS_MESSAGES["not_configured"]


def test_status_without_saved_choice_keeps_the_provider_default(monkeypatch):
    from mytutoros.platform.agent import cli_backend

    gateway = _no_platform_provider(monkeypatch)
    monkeypatch.setattr(cli_backend, "saved_choice", lambda session, actor: None)

    def probe_must_not_run():
        raise AssertionError("no saved CLI choice: the CLI probe must not run")

    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", probe_must_not_run)
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["reason"] == "not_configured"


def test_status_not_installed_names_the_folders_searched(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setattr(
        "mytutoros.platform.agent.gateway._run_cli_probe",
        lambda: [_cli_health(installed=False, available=False, signed_in=None)],
    )
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["reason"] == "not_installed"
    assert body["searched"]["install_dirs"], "the reason must name where the CLI was looked for"


def test_start_gate_admits_a_selectable_claude_code_choice(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", lambda: [_cli_health()])
    gateway.require_startable(None, _SettingsSession([]))


def test_start_gate_refuses_a_missing_claude_code_with_its_reason(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setattr(
        "mytutoros.platform.agent.gateway._run_cli_probe",
        lambda: [_cli_health(installed=False, available=False, signed_in=None)],
    )
    with pytest.raises(PlatformError) as refused:
        gateway.require_startable(None, _SettingsSession([]))
    assert refused.value.details == {"reason": "not_installed"}


def test_a_selectable_claude_code_choice_carries_the_start_with_no_platform_price(monkeypatch):
    from mytutoros.platform.agent import cli_backend, tasks
    from mytutoros.platform.agent import gateway as gateway_module

    clock = FakeClock()
    gateway = _no_platform_provider(monkeypatch, clock=clock)
    _saved_claude(monkeypatch)
    session = _SettingsSession([])

    priced = []
    monkeypatch.setattr(gateway_module, "require_price_when_capped", lambda: priced.append(True))

    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", lambda: [_cli_health()])
    tasks._price_gate(session, None, gateway, byok=False)
    assert priced == [], "a selectable CLI choice is paid by its own account: no platform price"

    monkeypatch.setattr(
        "mytutoros.platform.agent.gateway._run_cli_probe",
        lambda: [_cli_health(installed=False, available=False, signed_in=None)],
    )
    clock.now += 61
    tasks._price_gate(session, None, gateway, byok=False)
    assert priced == [True], "a refused choice falls through to the price gate and refuses closed"

    monkeypatch.setattr(cli_backend, "saved_choice", lambda session, actor: None)
    tasks._price_gate(session, None, gateway, byok=False)
    assert priced == [True, True], "with no saved choice the platform price still applies"


def test_status_with_backends_switched_off_reports_disabled_not_ready(monkeypatch):
    gateway = _no_platform_provider(monkeypatch)
    _saved_claude(monkeypatch)
    monkeypatch.setenv("PLATFORM_AGENT_BACKENDS_ENABLED", "false")
    monkeypatch.setattr("mytutoros.platform.agent.gateway._run_cli_probe", lambda: [_cli_health()])
    body = _status_client(gateway, session=_SettingsSession([])).get("/api/v1/agent/status").json()
    assert body["available"] is False
    assert body["reason"] == "disabled"
