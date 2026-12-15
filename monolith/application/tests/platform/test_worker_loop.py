"""A failed cycle must not end the worker: nothing supervises a local stack.

The log in monolith/runtime/logs/mtos-worker.err (2026-11-25) ends with an unhandled
sqlalchemy.exc.OperationalError while PostgreSQL was shutting down, and the worker stayed
down until someone ran `mtos restart`. These tests pin the retry, the backoff and the
`--once` behaviour that must still fail loudly.
"""

import pytest

from mytutoros.platform import worker


class _Transient(Exception):
    """Stands in for a database that is restarting."""


def test_a_failed_cycle_is_retried_with_capped_backoff():
    delays = []
    calls = []

    def cycle(app, scope):
        calls.append(len(calls) + 1)
        if len(calls) < 3:
            raise _Transient("connection refused")
        raise KeyboardInterrupt  # what Ctrl+C raises and how the loop ends

    with pytest.raises(KeyboardInterrupt):
        worker.serve_forever(None, None, cycle=cycle, sleep=delays.append)

    assert delays == [1.0, 2.0]
    assert len(calls) == 3


def test_an_idle_cycle_polls_at_the_short_idle_cadence():
    delays = []

    def cycle(app, scope):
        if len(delays) == 0:
            return False
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        worker.serve_forever(None, None, cycle=cycle, sleep=delays.append)

    # Item 479: idle pickup is bounded by this cadence, not a full second.
    assert delays == [worker.IDLE_POLL_SECONDS]
    assert worker.IDLE_POLL_SECONDS <= 0.1


def test_a_single_cycle_still_raises_so_a_ci_run_fails_loudly():
    def cycle(app, scope):
        raise _Transient("connection refused")

    with pytest.raises(_Transient):
        worker.serve_forever(None, None, once=True, cycle=cycle, sleep=lambda _: None)


def test_backoff_is_capped_at_thirty_seconds():
    assert [worker.retry_delay(failures) for failures in (1, 2, 3, 5, 40)] == [
        1.0,
        2.0,
        4.0,
        16.0,
        30.0,
    ]


class _Ledger:
    def require_ready(self):
        return None


def _cycle_app():
    from types import SimpleNamespace

    return SimpleNamespace(
        state=SimpleNamespace(
            operations=SimpleNamespace(ledger=_Ledger()),
            session_factory=None,
            registry=None,
            storage=None,
            scanner=None,
        )
    )


def test_a_claimed_job_runs_before_any_maintenance(monkeypatch):
    # Item 479: maintenance (invite SMTP, indexing) must never sit between a queued
    # job and its pickup; it fills only cycles that claimed nothing.
    order = []

    def run_one(*_args, **_kwargs):
        order.append("claim")
        return True

    monkeypatch.setattr(worker, "run_one", run_one)
    monkeypatch.setattr(worker, "run_maintenance", lambda *_a: order.append("maintenance"))

    assert worker.run_cycle(_cycle_app(), None)
    assert order == ["claim"]


def test_an_idle_cycle_runs_maintenance_then_retries_the_claim(monkeypatch):
    order = []
    outcomes = iter([False, True])

    def run_one(*_args, **_kwargs):
        order.append("claim")
        return next(outcomes)

    monkeypatch.setattr(worker, "run_one", run_one)
    monkeypatch.setattr(worker, "run_maintenance", lambda *_a: order.append("maintenance"))

    assert worker.run_cycle(_cycle_app(), None)
    assert order == ["claim", "maintenance", "claim"]
