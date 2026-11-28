"""The run envelope: ``run.started`` opens, ``run.finished`` closes on every exit path.

Offline: the handler's store is replaced with a recorder, so the order and the payloads are what
is asserted, and no database is involved. The numbers a finished event carries are the measured
usage the engine returned, never an estimate.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import tasks
from mytutoros.platform.errors import PlatformError


class _Recorder(tasks.AgentTaskHandler):
    """The real handler with the engine and the store swapped for recorders."""

    def __init__(self, *, result=None, error=None):
        self.gateway = SimpleNamespace(model="offline-model", engine="deepagents")
        self.events = []
        self._result = result
        self._error = error

    def _run_limits(self, loaded, lease):
        return SimpleNamespace(as_view=lambda: {"max_total_tokens": 40000})

    def _run_tool_task(self, loaded, lease, limits=None):
        if self._error is not None:
            raise self._error
        return self._result

    def _run_turn_task(self, loaded, lease, limits):
        if self._error is not None:
            raise self._error
        return self._result

    def _store_event(
        self, task_id, event_type, payload, scope=None, span_id=None, parent_span_id=None
    ):
        self.events.append((event_type, payload))

    def kinds(self):
        return [kind for kind, _payload in self.events]


def _loaded(task_type="tutor", prompt="Explain photosynthesis", scope=None):
    return SimpleNamespace(task_id=uuid4(), task_type=task_type, prompt=prompt, scope=scope)


def test_a_successful_run_opens_with_started_and_input_then_closes():
    usage = {"total_tokens": 1200, "total_cost_usd": 0.0042}
    handler = _Recorder(result=("out", usage, {"tool_calls": 3}))
    loaded = _loaded()
    handler.run(loaded, lease=None)
    assert handler.kinds()[:2] == ["run.started", "input"], "the envelope opens before anything"
    assert handler.kinds()[-1] == "run.finished"
    started, message = handler.events[0][1], handler.events[1][1]
    assert started["task_type"] == "tutor"
    assert started["model"] == "offline-model"
    assert started["engine"] == "deepagents"
    assert started["limits"] == {"max_total_tokens": 40000}
    assert message == {"kind": "message", "text": "Explain photosynthesis"}
    finished = handler.events[-1][1]
    assert finished["status"] == "ok"
    assert finished["tokens"] == 1200
    assert finished["cost_usd"] == 0.0042
    assert finished["tool_calls"] == 3
    assert finished["duration_ms"] >= 0


def test_a_failed_run_still_closes_the_envelope():
    handler = _Recorder(error=PlatformError("provider_unavailable"))
    loaded = _loaded()
    with pytest.raises(PlatformError):
        handler.run(loaded, lease=None)
    finished = handler.events[-1]
    assert finished[0] == "run.finished"
    assert finished[1]["status"] == "failed"
    assert finished[1]["code"] == "provider_unavailable"
    assert "tokens" not in finished[1], "a failed run may have no usage to report"


def test_a_crash_is_recorded_as_a_finished_run():
    handler = _Recorder(error=RuntimeError("boom"))
    with pytest.raises(RuntimeError):
        handler.run(_loaded(), lease=None)
    finished = handler.events[-1]
    assert finished[0] == "run.finished"
    assert finished[1]["code"] == "internal_error"


def test_the_learner_message_is_not_sent_twice_and_blank_prompts_are_skipped():
    handler = _Recorder(result=("out", {}, {}))
    handler.run(_loaded(prompt="   "), lease=None)
    assert handler.kinds() == ["run.started", "run.finished"]


def test_a_tool_task_takes_the_tool_path_but_the_same_envelope():
    handler = _Recorder(result=("out", {"total_tokens": 5}, {"tool_calls": 0}))
    handler.run(_loaded(task_type="course_build"), lease=None)
    assert handler.kinds() == ["run.started", "input", "run.finished"]
    assert handler.events[-1][1]["tokens"] == 5
