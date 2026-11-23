"""The integrations health endpoint is public: bound what an anonymous caller can cost.

Probes open a database connection, ping Redis, call S3 and open two TCP sockets. Without a
cache, a loop of anonymous GETs multiplies into pool and socket churn. The contract here is
that a second call within the window returns the first answer without probing again.
"""

from types import SimpleNamespace

from mytutoros.platform.integrations import health as health_module
from mytutoros.platform.integrations.profiles import evaluate_profile


def test_recent_answer_is_reused_without_probing_again(monkeypatch, tmp_path):
    from mytutoros.platform.config import PlatformSettings

    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = PlatformSettings(
        profile="local",
        environment="development",
        database_url="postgresql+psycopg://tutor:secret@localhost:5432/tutor",
        frontend_origins=("http://localhost:3000",),
        insecure_loopback_cookies=True,
        redis_url=None,
        s3_endpoint_url=None,
        s3_access_key=None,
        s3_secret_key=None,
        s3_bucket=None,
        smtp_host=None,
        smtp_port=None,
        smtp_username=None,
        smtp_password=None,
        smtp_from=None,
        clamav_host=None,
        clamav_port=None,
        agent_enabled=False,
        google_client_id=None,
        google_client_secret=None,
        public_base_url="http://localhost:3000",
        signup_challenge="off",
        turnstile_secret_key=None,
        deletion_ledger_path=str(ledger),
    )
    app = SimpleNamespace(
        state=SimpleNamespace(
            settings=settings,
            integration_report=evaluate_profile(settings),
            session_factory=None,
            storage=None,
            agent_gateway=None,
        )
    )

    calls = []
    real_probe_all = health_module._probe_all

    def counting_probe(target):
        calls.append(target)
        return real_probe_all(target)

    monkeypatch.setattr(health_module, "_probe_all", counting_probe)
    first = health_module.integration_health(app)
    second = health_module.integration_health(app)
    assert first == second
    assert len(calls) == 1
