"""A start that reports success must be able to serve: no database, no boot.

Measured before this change: with PostgreSQL unreachable, uvicorn logged
``Application startup complete`` in 8 s, ``GET /api/v1/health`` answered ``200 {"status":"ok"}``,
and every data request failed. ``mtos start`` therefore reported a working API over a
product that could not read or write one row.
"""

import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.database import make_engine, make_session_factory, require_database_ready

CLOSED_PORT_URL = "postgresql+psycopg://audit:audit@127.0.0.1:55441/audit_stability"


class _Factory:
    """An injected session factory: the caller owns it, so it is never probed."""

    kw = {}

    def configure(self, info):
        self.info = info


def _settings(tmp_path, **overrides):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    return PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        signup_challenge="off",
        **overrides,
    )


def test_an_owned_engine_must_answer_before_the_app_is_built(tmp_path, monkeypatch):
    probed = []

    def refuse(factory):
        probed.append(factory)
        raise ConfigError("PLATFORM_DATABASE_URL is set but PostgreSQL does not answer")

    monkeypatch.setattr("mytutoros.platform.app.require_database_ready", refuse)

    with pytest.raises(ConfigError):
        create_app(_settings(tmp_path, database_url=CLOSED_PORT_URL))

    assert len(probed) == 1


def test_an_injected_factory_is_never_probed(tmp_path, monkeypatch):
    def refuse(factory):  # pragma: no cover - the assertion is that it never runs
        raise AssertionError("an injected session factory must not be probed")

    monkeypatch.setattr("mytutoros.platform.app.require_database_ready", refuse)
    app = create_app(_settings(tmp_path), session_factory=_Factory(), storage=object())

    assert app.state.session_factory is not None


def test_an_absent_database_fails_the_check_in_seconds():
    factory = make_session_factory(
        make_engine(CLOSED_PORT_URL, connect_args={"connect_timeout": 1})
    )
    with pytest.raises(ConfigError):
        require_database_ready(factory, attempts=1, delay_seconds=0)
    factory.kw["bind"].dispose()
