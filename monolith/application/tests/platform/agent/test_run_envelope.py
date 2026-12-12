"""The run envelope opens where the engine starts and closes on every exit path after that.

Offline: the handler's store is a recorder and the engine is replaced, so the assertions are about
the handler's bookkeeping - an envelope that never opened must not produce a close, and a run that
did open must close with the measured usage. The engine-side open is covered by the turn tests
that pin the stream (`test_turn_credentials.py`, `test_narration.py`), which is the point: the
client's timeline does not change because the drawer has an envelope.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import tasks
from mytutoros.platform.errors import PlatformError


class _Recorder(tasks.AgentTaskHandler):
    def __init__(self, *, result=None, error=None):
        self.gateway = SimpleNamespace(model="offline-model", engine="deepagents")
        self.events = []
        self._result = result
        self._error = error

    def _run_limits(self, loaded, lease):
        return SimpleNamespace(as_view=lambda: {"max_total_tokens": 40000})

    def _run_turn_task(self, loaded, lease, envelope=None):
        if self._error is not None:
            raise self._error
        self._open_envelope(loaded, envelope)
        return self._result

    def _store_event(
        self, task_id, event_type, payload, scope=None, span_id=None, parent_span_id=None
    ):
        self.events.append((event_type, payload))

    def kinds(self):
        return [kind for kind, _payload in self.events]


def _loaded(task_type="tutor", prompt="Explain photosynthesis"):
    return SimpleNamespace(task_id=uuid4(), task_type=task_type, prompt=prompt, scope=None)


def test_an_opened_envelope_closes_with_the_measured_usage():
    usage = {"total_tokens": 1200, "total_cost_usd": 0.0042}
    handler = _Recorder(result=("out", usage, {"tool_calls": 3}))
    handler.run(_loaded(), lease=None)
    # e1257: run grouping is the run.* pair; agent.* rows are sub-agents only, so the
    # envelope never emits them for the top-level run.
    assert handler.kinds() == ["run.started", "input", "run.finished"]
    started, message, finished = (payload for _kind, payload in handler.events)
    assert started["task_type"] == "tutor"
    assert "limits" not in started, "the envelope stays small: no per-run limits block"
    assert message == {"kind": "message", "text": "Explain photosynthesis"}
    assert finished["status"] == "ok"
    assert finished["tokens"] == 1200
    assert finished["cost_usd"] == 0.0042
    assert finished["tool_calls"] == 3


def test_an_envelope_that_never_opened_produces_no_close():
    # A credential refusal happens before the engine starts; the client sees only the error,
    # which is what test_turn_credentials.py pins. The envelope must not invent a run row.
    handler = _Recorder(error=PlatformError("provider_unavailable"))
    with pytest.raises(PlatformError):
        handler.run(_loaded(), lease=None)
    assert handler.events == []


def test_a_crash_after_the_envelope_opened_still_closes_it():
    class _Crashing(_Recorder):
        def _run_turn_task(self, loaded, lease, envelope=None):
            self._open_envelope(loaded, envelope)
            raise RuntimeError("boom")

    handler = _Crashing()
    with pytest.raises(RuntimeError):
        handler.run(_loaded(), lease=None)
    assert handler.kinds() == ["run.started", "input", "run.finished"]
    assert handler.events[-1][1]["code"] == "internal_error"


def test_a_blank_prompt_writes_no_input_row():
    handler = _Recorder(result=("out", {}, {}))
    handler.run(_loaded(prompt="   "), lease=None)
    assert handler.kinds() == ["run.started", "run.finished"]


def test_the_envelope_is_written_once_even_if_the_engine_repeats_it():
    class _Repeating(_Recorder):
        def _run_turn_task(self, loaded, lease, envelope=None):
            self._open_envelope(loaded, envelope, {"model": "engine-model"})
            self._open_envelope(loaded, envelope, {"model": "engine-model"})
            return self._result

    handler = _Repeating(result=("out", {}, {}))
    handler.run(_loaded(), lease=None)
    assert handler.kinds() == ["run.started", "input", "run.finished"]
    assert handler.events[0][1] == {"model": "engine-model"}, "the engine's own payload wins"
