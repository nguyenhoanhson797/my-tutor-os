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


def test_an_idle_cycle_still_polls_every_second():
    delays = []

    def cycle(app, scope):
        if len(delays) == 0:
            return False
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        worker.serve_forever(None, None, cycle=cycle, sleep=delays.append)

    assert delays == [1]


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
