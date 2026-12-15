"""The start-up export check: a client that Langfuse rejects is logged when it is built.

The SDK exports in its own thread, so a wrong key or a malformed host otherwise loses every trace
without an error reaching the turn. The check runs once per client and says what happened.
"""

import logging

import pytest

from mytutoros.platform.agent import tracing
from mytutoros.platform.agent.tracing import _shared_client


@pytest.fixture(autouse=True)
def fresh_shared_client(monkeypatch):
    """Each test builds its own client: the module keeps one per process."""
    monkeypatch.setattr(tracing, "_CLIENT", None)
    monkeypatch.setattr(tracing, "_CLIENT_KEY", None)
    monkeypatch.setattr(tracing, "_EXPORT_CHECK_THREAD", None)


def _join_export_check():
    # Item 479: the check runs on a side thread so a cold worker's first turn never
    # waits on it; tests join that thread instead of racing the log.
    thread = tracing._EXPORT_CHECK_THREAD
    if thread is not None:
        thread.join(timeout=5)


class _Client:
    def __init__(self, answer=True, error=None):
        self._answer = answer
        self._error = error

    def auth_check(self):
        if self._error is not None:
            raise self._error
        return self._answer


def _build(client, caplog, level=logging.INFO):
    with caplog.at_level(level, logger="mytutoros.platform.agent.tracing"):
        built = _shared_client(lambda **_options: client, public_key="pk-test")
        _join_export_check()
    return built, [r for r in caplog.records if r.name == "mytutoros.platform.agent.tracing"]


def test_an_accepted_client_is_logged_at_info_without_keys(caplog):
    built, records = _build(_Client(answer=True), caplog)
    assert built is not None
    assert [r.levelno for r in records] == [logging.INFO]
    assert "accepted" in records[0].getMessage()
    assert "pk-test" not in records[0].getMessage()


def test_a_rejected_client_is_logged_as_a_warning(caplog):
    _built, records = _build(_Client(answer=False), caplog)
    assert [r.levelno for r in records] == [logging.WARNING]
    assert "export check failed (rejected)" in records[0].getMessage()


def test_a_check_that_raises_is_logged_by_exception_type_only(caplog):
    _built, records = _build(_Client(error=ValueError("host has a quote")), caplog)
    assert [r.levelno for r in records] == [logging.WARNING]
    message = records[0].getMessage()
    assert "ValueError" in message
    # The message can quote the host or the key; it is never logged.
    assert "host has a quote" not in message


def test_the_check_runs_once_per_built_client(caplog):
    calls = []

    class Counting(_Client):
        def auth_check(self):
            calls.append(1)
            return True

    client = Counting()
    _shared_client(lambda **_options: client, public_key="pk-test")
    _shared_client(lambda **_options: client, public_key="pk-test")
    _join_export_check()
    assert len(calls) == 1
