"""Turn routing through the saved own-account CLI backend (0.0.8 slice 2b).

A fake connector scripts every consult, and the probe/registry/session seams are
injected, so no real CLI is spawned and no prompt reaches an agent. The fake
backend is the proof the selected backend is the one that answers; the refusal
tests booby-trap the registry seam, so a turn that should never start cannot
silently reach a driver.

The handler-level tests run ``AgentTaskHandler`` the way the worker does, with a
stub gateway and a patched event store.
"""

from __future__ import annotations

import asyncio
import json
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import cli_backend, modes, tasks
from mytutoros.platform.agent.cli_backend import (
    ENGINE,
    FAILED_CODE,
    MAX_EVENTS,
    REFUSED_CODE,
    TUTOR_EXTRA_ARGS,
    TUTOR_PERMISSION_MODE,
    TUTOR_SYSTEM_PROMPT,
)
from mytutoros.platform.agent.loop import AgentOutcome
from mytutoros.platform.agent.models import AgentModelSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.services.subagent.backend_probe import BackendHealth
from mytutoros.services.subagent.claude_code import ClaudeCodeBackend
from mytutoros.services.subagent.config import BackendConfig
from mytutoros.services.subagent.types import ConsultResult, SubagentEvent


class _Gateway:
    policy = SimpleNamespace(enabled=True)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


def _settings(enabled=True):
    return SimpleNamespace(agent_backends_enabled=enabled)


def _health(
    backend_id="claude",
    *,
    policy="conditions",
    installed=True,
    available=True,
    signed_in=True,
    models=(),
):
    return BackendHealth(
        id=backend_id,
        label=backend_id,
        installed=installed,
        signed_in=signed_in,
        policy=policy,
        available=available,
        models=list(models),
    )


def _probe(*healths):
    async def probe():
        return list(healths)

    return probe


def _boom_backend(backend_id):
    raise AssertionError(f"backend {backend_id!r} must never start on a refused turn")


class FakeBackend:
    """The scripted connector: records the consult, streams scripted events."""

    def __init__(self, *, events=(), result=None):
        self.events = list(events)
        self.result = result or ConsultResult()
        self.calls: list[dict] = []

    async def consult(
        self, question, *, on_event, cwd=None, session_id=None, config=None, **_ignored
    ):
        self.calls.append(
            {
                "question": question,
                "session_id": session_id,
                "model": getattr(config, "model", None),
                "config": config,
                "cwd": cwd,
                "cwd_exists": os.path.isdir(cwd) if cwd else None,
            }
        )
        for entry in self.events:
            kind, text = entry[:2]
            meta = entry[2] if len(entry) > 2 else {}
            await on_event(SubagentEvent(kind=kind, text=text, meta=meta))
        return self.result


def _turn(backend, *, backend_id="claude", model=None, conversation_id=None, **overrides):
    kwargs = {
        "task_type": "home_chat",
        "inputs": {"message": "What should I practise today?"},
        "backend_id": backend_id,
        "model": model,
        "conversation_id": conversation_id,
        "emit": None,
        "record": None,
        "probe": _probe(_health()),
        "get_backend": lambda _id: backend,
        "settings": _settings(),
    }
    kwargs.update(overrides)
    return asyncio.run(cli_backend.run_backend_turn(**kwargs))


# --- the selected backend is the one that answers ---------------------------------


def test_the_saved_choice_sends_the_turn_through_the_selected_backend():
    started = []
    backend = FakeBackend(result=ConsultResult(final_text="Practise fractions.", session_id="s1"))

    outcome = _turn(
        backend,
        record=lambda kind, payload: started.append((kind, payload)),
    )

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "Practise fractions."}
    assert len(backend.calls) == 1
    call = backend.calls[0]
    assert call["question"] == "What should I practise today?"
    # claude lists no models, so the saved model is None and the config carries
    # the empty model: the tool's own choice, exactly what the save validated.
    assert call["model"] == ""
    assert call["session_id"] is None
    assert started == [
        (
            "run.started",
            {
                "mode": modes.mode_for_task_type("home_chat"),
                "task_type": "home_chat",
                "engine": ENGINE,
                "backend": "claude",
                "model": None,
            },
        )
    ]


def test_the_saved_model_reaches_the_backend():
    backend = FakeBackend(result=ConsultResult(final_text="ok"))
    probe = _probe(_health(models=[{"id": "claude-x", "label": "Claude X"}]))

    outcome = _turn(backend, model="claude-x", probe=probe)

    assert outcome.status == "ok"
    assert backend.calls[0]["model"] == "claude-x"


def test_the_turn_message_falls_back_to_the_task_default():
    assert cli_backend.turn_message("recommend", {}) == (
        "Recommend the learner's next lesson and explain why."
    )
    assert cli_backend.turn_message("home_chat", {"message": "hi"}) == "hi"


# --- refusals: never a silent provider fallback -----------------------------------


def _refusal(backend_id, probe, **overrides):
    kwargs = {
        "task_type": "home_chat",
        "inputs": {"message": "hi"},
        "backend_id": backend_id,
        "probe": probe,
        "get_backend": _boom_backend,
        "settings": _settings(),
    }
    kwargs.update(overrides)
    return asyncio.run(cli_backend.run_backend_turn(**kwargs))


@pytest.mark.parametrize(
    ("backend_id", "policy", "signed_in", "available", "reason"),
    (
        ("codex", "pending", True, True, "policy_pending"),
        ("antigravity", "blocked", None, False, "policy_blocked"),
        ("opencode", "conditions", True, True, "provider_guard"),
        ("claude", "conditions", None, True, "sign_in_unknown"),
        ("claude", "conditions", False, False, "not_available"),
    ),
)
def test_a_backend_that_is_no_longer_selectable_refuses_closed(
    backend_id, policy, signed_in, available, reason
):
    outcome = _refusal(
        backend_id,
        _probe(_health(backend_id, policy=policy, signed_in=signed_in, available=available)),
    )

    assert outcome.status == "error"
    assert outcome.code == REFUSED_CODE
    assert outcome.events[0]["reason"] == reason


def test_a_backend_that_vanished_from_detection_refuses_closed():
    outcome = _refusal("claude", _probe())

    assert outcome.status == "error"
    assert outcome.code == REFUSED_CODE
    assert outcome.events[0]["reason"] == "unknown_backend"


def test_the_flag_off_refuses_the_saved_choice():
    outcome = _refusal("claude", _probe(_health()), settings=_settings(enabled=False))

    assert outcome.status == "error"
    assert outcome.code == REFUSED_CODE
    assert outcome.events[0]["reason"] == "disabled"


def test_a_driver_that_cannot_enforce_the_no_tools_profile_refuses_closed():
    """Audit #60: a driver that cannot verifiably enforce the pinned
    no-tools tutor profile (e.g. antigravity) refuses before any consult."""
    backend = FakeBackend(result=ConsultResult(final_text="ok"))
    backend.honors_tutor_no_tools = False

    outcome = _turn(backend)

    assert outcome.status == "error"
    assert outcome.code == REFUSED_CODE
    assert outcome.events[0]["reason"] == "tutor_profile_unsupported"
    assert backend.calls == []


def test_a_failed_cli_run_fails_the_turn_with_its_reason():
    backend = FakeBackend(result=ConsultResult(success=False, error="claude exited with code 1"))

    outcome = _turn(backend)

    assert outcome.status == "error"
    assert outcome.code == FAILED_CODE
    assert outcome.events[0]["reason"] == "claude exited with code 1"


def test_a_backend_that_answers_nothing_fails_the_turn():
    backend = FakeBackend(result=ConsultResult(final_text=""))

    outcome = _turn(backend)

    assert outcome.status == "error"
    assert outcome.code == FAILED_CODE
    assert outcome.events[0]["reason"] == "the backend produced no answer"


def test_an_upstream_api_error_text_fails_the_turn():
    """The exact throttled-subscription sequence the real runs produced.

    The CLI "answers" with its own error surface (result typed ``success``,
    ``is_error`` false — the connector leaves success True), so the turn must
    fail with a plain reason and never ship ``API Error: …`` as the reply.
    """
    backend = FakeBackend(
        result=ConsultResult(
            success=True,
            final_text=(
                "API Error: Request rejected (429) · Vượt giới hạn tốc độ. Vui lòng thử lại sau."
            ),
            session_id="s1",
        )
    )

    outcome = _turn(backend)

    assert outcome.status == "error"
    assert outcome.code == FAILED_CODE
    assert outcome.proposal is None
    assert outcome.events[0] == {
        "type": "error",
        "code": FAILED_CODE,
        "reason": "the backend returned an upstream API error instead of an answer",
    }
    assert "API Error" not in str(outcome.events)


def test_a_genuine_answer_still_returns_ok():
    backend = FakeBackend(result=ConsultResult(final_text="CLI OK", session_id="s1"))

    outcome = _turn(backend)

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "CLI OK"}


# --- the stream bridges onto the run's events -------------------------------------


def _events_bridge(*events, result=None):
    backend = FakeBackend(events=events, result=result or ConsultResult(final_text="answer"))
    captured = []
    outcome = _turn(backend, emit=lambda kind, payload: captured.append((kind, payload)))
    return outcome, captured


def test_subagent_events_bridge_onto_the_run_stream():
    outcome, captured = _events_bridge(
        ("log", "Session started"),
        ("reasoning", "Let me think"),
        ("tool", "grep fractions"),
        ("tool_result", "1 match"),
        ("text", "Hello"),
        ("result", "not bridged"),
    )

    assert outcome.status == "ok"
    assert captured == [
        ("status", {"code": "cli_backend", "text": "Session started"}),
        ("thinking", {"text": "Let me think"}),
        (
            "tool_call",
            {
                "name": "cli_tool",
                "label": "grep fractions",
                "call_id": "cli:3",
                "kind": "other",
                "args": "",
            },
        ),
        ("tool_result", {"call_id": "cli:3", "ok": True, "summary": "1 match"}),
        ("content_delta", {"text": "Hello"}),
    ]


def test_a_chatty_backend_is_capped_not_unbounded():
    outcome, captured = _events_bridge(*[("log", f"line {n}") for n in range(MAX_EVENTS + 100)])

    assert outcome.status == "ok"
    assert len(captured) == MAX_EVENTS + 1
    assert captured[-1] == ("status", {"code": "cli_backend_truncated"})


def test_a_very_long_event_text_is_trimmed():
    _outcome, captured = _events_bridge(("text", "x" * 5000))

    assert captured[0][1]["text"] == "x" * 2000


# Item 255: drivers stream cumulative block text under a merge_id (the running
# text on every delta, finalized by the complete block). The run stream's
# thinking/content_delta events are deltas that consumers append, so the
# bridge must emit only what is new — forwarding the cumulative text verbatim
# rebuilt the already-seen prefix on every chunk (the duplicated-thinking
# tower). The sequences below mirror the recorded real Claude stream shape.


def test_cumulative_reasoning_bridges_as_deltas_exactly_once():
    merge = {"merge_id": "rsn:msg_1:0"}
    _outcome, captured = _events_bridge(
        ("reasoning", "Let", merge),
        ("reasoning", "Let me", merge),
        ("reasoning", "Let me solve", merge),
        ("reasoning", "Let me solve", merge),  # the complete-block final, unchanged
    )

    thinking = [payload["text"] for kind, payload in captured if kind == "thinking"]
    assert thinking == ["Let", " me", " solve"]
    assert "".join(thinking) == "Let me solve"


def test_cumulative_text_bridges_as_content_deltas_exactly_once():
    merge = {"merge_id": "txt:msg_1:1"}
    _outcome, captured = _events_bridge(
        ("text", "Pen", merge),
        ("text", "Pen =", merge),
        ("text", "Pen =", merge),
    )

    deltas = [payload["text"] for kind, payload in captured if kind == "content_delta"]
    assert deltas == ["Pen", " ="]


def test_unmerged_events_pass_through_unchanged():
    _outcome, captured = _events_bridge(
        ("reasoning", "first "),
        ("reasoning", "second"),
        ("text", "Hello"),
    )

    assert captured == [
        ("thinking", {"text": "first "}),
        ("thinking", {"text": "second"}),
        ("content_delta", {"text": "Hello"}),
    ]


def test_distinct_merge_ids_grow_independently():
    first = {"merge_id": "rsn:msg_1:0"}
    second = {"merge_id": "rsn:msg_2:0"}
    _outcome, captured = _events_bridge(
        ("reasoning", "alpha", first),
        ("reasoning", "beta", second),
        ("reasoning", "alpha beta", first),
    )

    thinking = [payload["text"] for kind, payload in captured if kind == "thinking"]
    assert thinking == ["alpha", "beta", " beta"]


# --- session continuity across turns ----------------------------------------------


class EchoBackend(FakeBackend):
    """Answers once per consult, threading its own session id."""

    async def consult(self, question, *, on_event, session_id=None, config=None, **_ignored):
        self.calls.append(session_id)
        await on_event(SubagentEvent(kind="text", text="ok"))
        return ConsultResult(final_text="ok", session_id=f"s{len(self.calls)}")


def test_the_next_turn_resumes_the_same_cli_session():
    store: dict[str, str] = {}
    backend = EchoBackend()
    key = cli_backend.session_store_key("conv-1", "claude")

    first = _turn(
        backend,
        conversation_id="conv-1",
        load_session=lambda k: store.get(k),
        remember_session=lambda k, sid: store.__setitem__(k, sid),
    )
    second = _turn(
        backend,
        conversation_id="conv-1",
        load_session=lambda k: store.get(k),
        remember_session=lambda k, sid: store.__setitem__(k, sid),
    )

    assert first.status == "ok" and second.status == "ok"
    assert backend.calls == [None, "s1"]
    assert store[key] == "s2"


def test_a_conversationless_turn_does_not_touch_the_session_store():
    backend = EchoBackend()

    def _boom(key, session_id):
        raise AssertionError("no conversation, no continuity key")

    outcome = _turn(backend, conversation_id=None, remember_session=_boom)

    assert outcome.status == "ok"
    assert backend.calls == [None]


# --- the production seam: the real registry, no injected driver -------------------


def test_the_real_registry_resolves_every_saved_id_to_its_driver():
    """Probe id -> spec kind -> registry driver holds for every backend.

    ``claude`` is the only selectable id that is not also a driver kind; the
    first 2b cut looked the probe id up directly and always refused
    ``unknown_backend`` for exactly that id.
    """
    from mytutoros.services.subagent.backend_probe import BACKEND_SPECS
    from mytutoros.services.subagent.registry import get_backend

    for spec in BACKEND_SPECS:
        driver = cli_backend._registry_get_backend(spec.id)
        assert driver is not None, spec.id
        assert driver.kind == spec.kind
        assert driver is get_backend(spec.kind)


def test_with_the_real_registry_the_claude_choice_runs_the_claude_driver(monkeypatch):
    """A saved claude choice runs the claude driver: real registry, fake process.

    The probe is scripted, the registry and the driver are the production
    objects, and only the process seam is faked, so the argv the claude driver
    builds (``claude -p … --output-format stream-json``) is the proof. No real
    CLI is spawned.
    """
    commands: list[list[str]] = []

    async def fake_stream(cmd, *, cwd=None, env=None):  # noqa: ARG001 - unused seams
        commands.append(list(cmd))
        for line in (
            json.dumps({"type": "system", "subtype": "init", "session_id": "sess-1"}),
            json.dumps(
                {
                    "type": "result",
                    "subtype": "success",
                    "result": "Hi from claude",
                    "session_id": "sess-1",
                }
            ),
        ):
            yield "stdout", line
        yield "exit", "0"

    monkeypatch.setattr("mytutoros.services.subagent.claude_code.stream_process_lines", fake_stream)

    outcome = asyncio.run(
        cli_backend.run_backend_turn(
            task_type="home_chat",
            inputs={"message": "hi"},
            backend_id="claude",
            model=None,
            conversation_id=None,
            probe=_probe(_health()),
            settings=_settings(),
        )
    )

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "Hi from claude"}
    assert len(commands) == 1
    argv = commands[0]
    assert argv[0] == "claude"
    assert argv[1:3] == ["-p", "hi"]
    assert "--output-format" in argv and "stream-json" in argv


def test_with_the_real_registry_a_choice_gone_between_save_and_turn_refuses_closed(
    monkeypatch,
):
    """The backend vanished from detection between save and turn: refuse closed.

    codex is still selectable, but the saved id is not in the probe at all —
    the refusal must happen before any driver lookup or process starts.
    """

    def _boom(*_args, **_kwargs):
        raise AssertionError("a vanished backend never reaches a driver or a process")

    monkeypatch.setattr("mytutoros.services.subagent.claude_code.stream_process_lines", _boom)

    outcome = asyncio.run(
        cli_backend.run_backend_turn(
            task_type="home_chat",
            inputs={"message": "hi"},
            backend_id="claude",
            model=None,
            conversation_id=None,
            probe=_probe(_health("codex", policy="conditions", signed_in=True)),
            settings=_settings(),
        )
    )

    assert outcome.status == "error"
    assert outcome.code == REFUSED_CODE
    assert outcome.events[0]["reason"] == "unknown_backend"


# --- the tutor turn's pinned profile -----------------------------------------------


def test_the_tutor_turn_runs_the_pinned_profile():
    backend = FakeBackend(result=ConsultResult(final_text="ok"))

    outcome = _turn(backend)

    assert outcome.status == "ok"
    config = backend.calls[0]["config"]
    assert config.permission_mode == TUTOR_PERMISSION_MODE == "dontAsk"
    assert config.extra_args == list(TUTOR_EXTRA_ARGS) == ["--tools", ""]
    assert config.system_prompt == TUTOR_SYSTEM_PROMPT
    # Audit #81: auto-approve is pinned off for tutor turns regardless of
    # the dataclass default or any stored per-backend setting.
    assert config.auto_approve is False
    # The profile is the tutor turn's own; the model is unchanged (empty = the
    # tool's own choice, exactly what the save validated).
    assert config.model == ""


def test_the_pinned_profile_reaches_the_claude_argv():
    """``--tools ""`` must survive as two argv items, the empty one included."""
    cmd = ClaudeCodeBackend()._build_command(
        "hi",
        session_id=None,
        config=BackendConfig(
            model="",
            permission_mode=TUTOR_PERMISSION_MODE,
            system_prompt=TUTOR_SYSTEM_PROMPT,
            extra_args=list(TUTOR_EXTRA_ARGS),
        ),
    )

    tool_at = cmd.index("--tools")
    assert cmd[tool_at + 1] == ""
    assert cmd[cmd.index("--permission-mode") + 1] == "dontAsk"
    assert cmd[cmd.index("--append-system-prompt") + 1] == TUTOR_SYSTEM_PROMPT
    assert "--model" not in cmd  # empty saved model -> the tool's own model


def test_the_consult_runs_in_a_private_dir_that_is_removed():
    backend = FakeBackend(result=ConsultResult(final_text="ok"))

    outcome = _turn(backend)

    assert outcome.status == "ok"
    call = backend.calls[0]
    assert call["cwd_exists"] is True  # the private dir existed during the consult
    assert os.path.isdir(call["cwd"]) is False  # ...and is gone with the turn


# --- the handler wires the turn through the CLI backend ---------------------------

_LOADED = lambda: SimpleNamespace(  # noqa: E731
    task_id=uuid4(),
    task_type="home_chat",
    user_id=uuid4(),
    tenant_id=uuid4(),
    inputs={"message": "hi", "conversation_id": "conv-1"},
    prompt="",
    context={},
    scope=None,
)


def test_the_handler_routes_a_saved_choice_to_the_cli_backend(monkeypatch):
    recorded = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )
    monkeypatch.setattr(
        handler, "_saved_tutor_backend", lambda loaded: {"id": "claude", "model": None}
    )
    seen = {}

    async def fake(**kwargs):
        seen.update(kwargs)
        record = kwargs.get("record")
        record(
            "run.started",
            {
                "mode": modes.mode_for_task_type(kwargs["task_type"]),
                "task_type": kwargs["task_type"],
                "engine": ENGINE,
                "backend": kwargs["backend_id"],
                "model": kwargs.get("model"),
            },
        )
        return AgentOutcome(
            status="ok", proposal={"text": "Hello from claude"}, events=[{"type": "done"}]
        )

    monkeypatch.setattr(cli_backend, "run_backend_turn", fake)
    loaded = _LOADED()

    output, usage_out, provenance = handler.run(loaded, None)

    assert output["text"] == "Hello from claude"
    assert seen["backend_id"] == "claude"
    assert seen["model"] is None
    assert seen["conversation_id"] == "conv-1"
    kinds = [kind for kind, _payload in recorded]
    assert kinds == ["run.started", "content", "run.finished"]
    assert recorded[0][1]["engine"] == ENGINE
    assert recorded[0][1]["backend"] == "claude"
    assert recorded[-1][1]["engine"] == ENGINE
    assert recorded[-1][1]["backend"] == "claude"
    assert provenance["engine"] == ENGINE
    assert provenance["backend"] == "claude"
    assert usage_out == {"total_tokens": 0, "total_cost_usd": 0}


def test_a_refused_backend_fails_the_task_without_a_retry(monkeypatch):
    recorded = []
    stops = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )
    monkeypatch.setattr(
        handler, "_saved_tutor_backend", lambda loaded: {"id": "codex", "model": "gpt-5.5"}
    )
    monkeypatch.setattr(handler, "_stop_retries", lambda lease: stops.append(lease))

    async def fake(**_kwargs):
        return AgentOutcome(
            status="error",
            code=REFUSED_CODE,
            events=[{"type": "error", "code": REFUSED_CODE, "reason": "policy_pending"}],
        )

    monkeypatch.setattr(cli_backend, "run_backend_turn", fake)

    with pytest.raises(PlatformError) as failed:
        handler.run(_LOADED(), None)

    assert failed.value.code == REFUSED_CODE
    assert ("error", {"code": REFUSED_CODE, "reason": "policy_pending"}) in recorded
    # A refusal publishes its error and nothing else: the envelope never opened.
    assert [kind for kind, _payload in recorded] == ["error"]
    assert stops == [None]


def test_with_no_saved_choice_the_provider_path_is_unchanged(monkeypatch):
    recorded = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    runs = []

    async def fake_run(*args, **kwargs):
        runs.append(args)
        return SimpleNamespace(
            status="ok", proposal={"text": "Provider answer"}, usage=None, events=[]
        )

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)

    def _boom(*_args, **_kwargs):
        raise AssertionError("no saved choice, no CLI turn")

    monkeypatch.setattr(cli_backend, "run_backend_turn", _boom)

    output, _usage, provenance = handler._run_tool_task(_LOADED(), None)

    assert len(runs) == 1
    assert output["text"] == "Provider answer"
    assert provenance["adapter_version"] == "tool-loop-v1"


# --- the saved choice never crosses its tenant or user ----------------------------


def test_a_saved_choice_never_crosses_tenant_or_user(planner_db):
    from mytutoros.platform.agent.settings_service import Actor

    session, actor, outsider, *_rest = planner_db
    # Real rows from the fixture: two signed-up users in two tenants.
    owner = Actor(actor.user_id, actor.tenant_id, frozenset({"owner"}))
    member = Actor(actor.user_id, actor.tenant_id, frozenset({"learner"}))
    # The outsider owns their own row; an owner/admin actor may read an own CLI row (item 548).
    stranger = Actor(outsider.user_id, outsider.tenant_id, frozenset({"owner"}))
    session.add(
        AgentModelSettings(
            id=uuid4(),
            tenant_id=actor.tenant_id,
            scope="workspace",
            tutor_backend_kind="cli",
            tutor_backend_id="claude",
            tutor_backend_model=None,
        )
    )
    session.flush()

    # Item 538: the owner/admin with no own row still reads the workspace CLI choice,
    # while a member in the same workspace with no own row gets the provider path.
    assert cli_backend.saved_choice(session, owner) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }
    assert cli_backend.saved_choice(session, member) is None
    assert cli_backend.saved_choice(session, stranger) is None

    session.add(
        AgentModelSettings(
            id=uuid4(),
            tenant_id=outsider.tenant_id,
            user_id=outsider.user_id,
            scope="user",
            tutor_backend_kind="cli",
            tutor_backend_id="codex",
            tutor_backend_model="gpt-5.5",
        )
    )
    session.flush()

    assert cli_backend.saved_choice(session, stranger) == {
        "kind": "cli",
        "id": "codex",
        "model": "gpt-5.5",
    }
    assert cli_backend.saved_choice(session, owner) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }
    assert cli_backend.saved_choice(session, member) is None


class _RowsResult:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return list(self._rows)


class _RowsSession:
    """The one read ``saved_tutor_backend`` makes: ``load_rows`` -> ``session.scalars``."""

    def __init__(self, rows):
        self._rows = rows

    def scalars(self, _statement):  # noqa: ARG002
        return _RowsResult(self._rows)


def _worker_saved_backend(monkeypatch, rows, *, user_id, tenant_id, actor):
    from contextlib import nullcontext

    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_agent_session", lambda: nullcontext(_RowsSession(rows)))
    loaded = SimpleNamespace(task_id=uuid4(), user_id=user_id, tenant_id=tenant_id, actor=actor)
    return handler._saved_tutor_backend(loaded)


def test_the_turn_path_does_not_inherit_workspace_cli_without_an_admin_actor(monkeypatch):
    """Item 538: the worker reads the saved CLI choice with the job actor's admin/owner role."""
    workspace = AgentModelSettings(
        id=uuid4(),
        tenant_id=uuid4(),
        scope="workspace",
        tutor_backend_kind="cli",
        tutor_backend_id="claude",
        tutor_backend_model=None,
    )
    user_id = uuid4()
    tenant_id = workspace.tenant_id
    member_actor = SimpleNamespace(
        user_id=user_id,
        tenant_id=tenant_id,
        roles=frozenset({"learner"}),
        permissions=frozenset(),
    )
    owner_actor = SimpleNamespace(
        user_id=user_id,
        tenant_id=tenant_id,
        roles=frozenset({"owner"}),
        permissions=frozenset(),
    )

    assert (
        _worker_saved_backend(
            monkeypatch,
            [workspace],
            user_id=user_id,
            tenant_id=tenant_id,
            actor=member_actor,
        )
        is None
    )
    # A stub loaded without an actor is treated as a member, never as an admin.
    assert (
        _worker_saved_backend(
            monkeypatch,
            [workspace],
            user_id=user_id,
            tenant_id=tenant_id,
            actor=None,
        )
        is None
    )
    # The desktop/single-user owner and workspace admins still read the workspace choice.
    assert _worker_saved_backend(
        monkeypatch,
        [workspace],
        user_id=user_id,
        tenant_id=tenant_id,
        actor=owner_actor,
    ) == {"kind": "cli", "id": "claude", "model": None}


def test_the_turn_path_ignores_a_demoted_learners_own_cli_row(monkeypatch):
    """Item 548: an own CLI choice saved as admin does not survive a demotion to learner."""
    user_id = uuid4()
    tenant_id = uuid4()
    own = AgentModelSettings(
        id=uuid4(),
        tenant_id=tenant_id,
        user_id=user_id,
        scope="user",
        tutor_backend_kind="cli",
        tutor_backend_id="claude",
        tutor_backend_model=None,
    )
    member_actor = SimpleNamespace(
        user_id=user_id,
        tenant_id=tenant_id,
        roles=frozenset({"learner"}),
        permissions=frozenset(),
    )
    owner_actor = SimpleNamespace(
        user_id=user_id,
        tenant_id=tenant_id,
        roles=frozenset({"owner"}),
        permissions=frozenset(),
    )

    assert (
        _worker_saved_backend(
            monkeypatch,
            [own],
            user_id=user_id,
            tenant_id=tenant_id,
            actor=member_actor,
        )
        is None
    )
    assert _worker_saved_backend(
        monkeypatch,
        [own],
        user_id=user_id,
        tenant_id=tenant_id,
        actor=owner_actor,
    ) == {"kind": "cli", "id": "claude", "model": None}
