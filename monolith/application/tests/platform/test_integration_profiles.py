"""Deployment profiles select integrations without changing domain behavior.

These tests pin the startup contract: a profile names the environment
variables it needs, an injected adapter satisfies its seam, and no error
message ever repeats a secret value.
"""

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.integrations.profiles import (
    PROFILE_FREE,
    PROFILE_LOCAL,
    PROFILE_SCALE,
    PROVIDED_CACHE,
    PROVIDED_DATABASE,
    PROVIDED_EMAIL,
    PROVIDED_STORAGE,
    evaluate_profile,
    validate_profile,
)

ORIGIN = "https://tutor.example.com"


def local_settings(**overrides):
    values = dict(
        profile=PROFILE_LOCAL,
        # Explicit non-CI key: helpers are also used with deployed profiles,
        # which refuse the public CI literal (test_signing_key_profile.py).
        signing_key="test-signing-key",
        environment="development",
        database_url="postgresql+psycopg://tutor:secret@localhost:5432/tutor",
        frontend_origins=("http://localhost:3000",),
        insecure_loopback_cookies=True,
        redis_url=None,
        s3_endpoint_url=None,
        s3_access_key=None,
        s3_secret_key=None,
        smtp_host=None,
        smtp_username=None,
        smtp_password=None,
        clamav_host=None,
        clamav_port=None,
        agent_enabled=False,
        google_client_id=None,
        google_client_secret=None,
        public_base_url="http://localhost:3000",
        signup_challenge="off",
        turnstile_secret_key=None,
    )
    values.update(overrides)
    return PlatformSettings(**values)


def free_settings(**overrides):
    values = dict(
        profile=PROFILE_FREE,
        # A deployed profile refuses the public CI literal; fixtures use a
        # stand-in secret so only test_signing_key_profile.py pins the refusal.
        signing_key="test-signing-key",
        environment="production",
        database_url="postgresql+psycopg://tutor:secret@db.example.com:5432/tutor",
        frontend_origins=(ORIGIN,),
        insecure_loopback_cookies=False,
        redis_url="rediss://cache.example.com:6379/0",
        s3_endpoint_url="https://s3.example.com",
        s3_bucket="private-assets",
        s3_access_key="access",
        s3_secret_key="secret",
        smtp_host="smtp.example.com",
        smtp_port=587,
        smtp_from="no-reply@example.com",
        smtp_username="mailer",
        smtp_password="mail-secret",
        public_base_url=ORIGIN,
        google_client_id="client-id",
        google_client_secret="client-secret",
        signup_challenge="turnstile",
        turnstile_secret_key="turnstile-secret",
        agent_enabled=False,
        clamav_host="scanner.example.com",
        clamav_port=3310,
    )
    values.update(overrides)
    return PlatformSettings(**values)


@pytest.fixture
def agent_env(monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", "https://llm.example.com/v1")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "real-model")
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "llm-secret")


def test_local_profile_is_ready_with_only_postgres():
    report = evaluate_profile(local_settings())
    assert report.ok, report.problems
    assert report.profile == PROFILE_LOCAL
    assert {check.name for check in report.checks if check.required} == {"database"}


def test_invalid_agent_engine_refuses_startup():
    with pytest.raises(ConfigError) as refused:
        create_app(local_settings(agent_engine="autonomous"))
    assert "PLATFORM_AGENT_ENGINE" in str(refused.value)


def test_local_profile_refuses_partial_integrations():
    report = evaluate_profile(
        local_settings(
            redis_url="http://cache.example.com:6379/0",
            s3_endpoint_url="https://s3.example.com",
            smtp_username="mailer",
            clamav_host="scanner.example.com",
        )
    )
    assert not report.ok
    assert set(report.missing) >= {"cache", "object_storage", "email", "scanner"}


def test_free_profile_refuses_insecure_cookies():
    report = evaluate_profile(
        free_settings(
            insecure_loopback_cookies=True,
            frontend_origins=("http://localhost:3000",),
        )
    )
    assert not report.ok
    assert "public_tls" in report.missing
    assert "PLATFORM_INSECURE_LOOPBACK_COOKIES" in report.missing["public_tls"]


def test_unknown_profile_is_refused():
    with pytest.raises(ConfigError) as refused:
        evaluate_profile(local_settings(profile="kubernetes"))
    assert "PLATFORM_PROFILE" in str(refused.value)


def test_free_profile_names_every_missing_integration():
    settings = local_settings(
        profile=PROFILE_FREE,
        database_url="postgresql+psycopg://tutor:secret@db.example.com:5432/tutor",
        frontend_origins=(ORIGIN,),
        insecure_loopback_cookies=False,
        public_base_url=ORIGIN,
    )
    report = evaluate_profile(settings)
    assert not report.ok
    # Redis is not missing: the free profile keeps rate limits in PostgreSQL.
    assert set(report.missing) == {"object_storage", "email"}
    assert any("Google sign-in is recommended" in warning for warning in report.warnings)


def test_free_profile_with_all_integrations_is_ready(agent_env):
    report = evaluate_profile(free_settings(agent_enabled=True))
    assert report.ok, report.problems


def test_free_profile_requires_https_public_url():
    report = evaluate_profile(free_settings(public_base_url="http://tutor.example.com"))
    assert not report.ok
    assert "public_tls" in report.missing
    assert "PLATFORM_PUBLIC_BASE_URL" in report.missing["public_tls"]


def test_free_profile_requires_postgres():
    report = evaluate_profile(free_settings(database_url="mysql://db.example.com/app"))
    assert not report.ok
    assert "database" in report.missing


def test_scale_profile_rejects_service_local_hosts(agent_env):
    report = evaluate_profile(
        free_settings(
            profile=PROFILE_SCALE,
            database_url="postgresql+psycopg://tutor:secret@postgres:5432/tutor",
            redis_url="redis://redis:6379/0",
            s3_endpoint_url="http://minio:9000",
            smtp_host="localhost",
            agent_enabled=True,
        )
    )
    assert not report.ok
    assert set(report.missing["external_services"]) >= {
        "PLATFORM_DATABASE_URL",
        "PLATFORM_REDIS_URL",
        "PLATFORM_S3_ENDPOINT_URL",
        "PLATFORM_SMTP_HOST",
    }


def test_scale_profile_requires_the_real_agent():
    report = evaluate_profile(
        free_settings(
            profile=PROFILE_SCALE,
            database_url="postgresql+psycopg://tutor:secret@db.example.com:5432/tutor",
            redis_url="rediss://cache.example.com:6379/0",
            s3_endpoint_url="https://s3.example.com",
            smtp_host="smtp.example.com",
            agent_enabled=False,
        )
    )
    assert not report.ok
    assert "agent" in report.missing
    assert "PLATFORM_AGENT_ENABLED=true" in report.missing["agent"]


def test_injected_adapters_satisfy_their_seams():
    settings = local_settings(
        profile=PROFILE_FREE,
        database_url="postgresql+psycopg://tutor:secret@db.example.com:5432/tutor",
        frontend_origins=(ORIGIN,),
        insecure_loopback_cookies=False,
        public_base_url=ORIGIN,
        google_client_id="client-id",
        google_client_secret="client-secret",
        signup_challenge="off",
    )
    report = evaluate_profile(
        settings,
        provided={PROVIDED_DATABASE, PROVIDED_CACHE, PROVIDED_STORAGE, PROVIDED_EMAIL},
    )
    assert report.ok, report.problems


def test_free_profile_without_redis_keeps_rate_limits_in_postgres():
    report = evaluate_profile(free_settings(redis_url=None))
    cache = next(check for check in report.checks if check.name == "cache")
    assert report.ok, report.problems
    assert (cache.kind, cache.required, cache.enabled, cache.configured) == (
        "postgres",
        False,
        True,
        True,
    )


def test_free_profile_with_a_bad_redis_url_still_refuses_it():
    report = evaluate_profile(free_settings(redis_url="http://cache.example.com:6379/0"))
    assert not report.ok
    assert "PLATFORM_REDIS_URL" in report.missing["cache"]


def test_scale_profile_still_requires_redis():
    report = evaluate_profile(free_settings(profile=PROFILE_SCALE, redis_url=None))
    assert "PLATFORM_REDIS_URL" in report.missing["cache"]


def test_validate_profile_raises_without_leaking_values():
    settings = free_settings(
        database_url="postgresql+psycopg://tutor:super-secret-password@db.example.com:5432/tutor",
        redis_url=None,
        s3_endpoint_url=None,
        smtp_host=None,
        google_client_id=None,
        google_client_secret=None,
    )
    with pytest.raises(ConfigError) as refused:
        validate_profile(settings)
    message = str(refused.value)
    assert "PLATFORM_S3_ENDPOINT_URL" in message
    assert "super-secret-password" not in message
    assert "client-secret" not in message


def test_free_profile_without_google_keys_is_ready_and_warns(agent_env):
    report = evaluate_profile(free_settings(google_client_id=None, google_client_secret=None))
    assert report.ok, report.problems
    assert any("Google sign-in is recommended" in warning for warning in report.warnings)


def test_scale_profile_still_requires_google(agent_env):
    report = evaluate_profile(
        free_settings(
            profile=PROFILE_SCALE,
            database_url="postgresql+psycopg://tutor:secret@db.example.com:5432/tutor",
            redis_url="rediss://cache.example.com:6379/0",
            s3_endpoint_url="https://s3.example.com",
            smtp_host="smtp.example.com",
            google_client_id=None,
            google_client_secret=None,
            agent_enabled=True,
        )
    )
    assert not report.ok
    assert "google_oauth" in report.missing


def test_profile_and_region_are_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("PLATFORM_PROFILE", "free")
    # Deployed profiles refuse the CI literal from the job env; pin a stand-in key.
    monkeypatch.setenv("PLATFORM_SIGNING_KEY", "test-signing-key")
    monkeypatch.setenv("PLATFORM_S3_REGION", "eu-central-1")
    settings = PlatformSettings()
    assert settings.profile == "free"
    assert settings.s3_region == "eu-central-1"


class _DiscardMail:
    def send(self, address, purpose, token):
        return None


class _FailingStorage:
    bucket = "private"

    class _Client:
        def head_bucket(self, **kwargs):
            raise RuntimeError("postgresql://user:super-secret@db/app")

    client = _Client()


def test_integrations_health_turns_a_critical_failure_into_503_and_hides_it():
    from types import SimpleNamespace

    from mytutoros.platform.integrations.health import integration_health

    settings = local_settings(
        s3_endpoint_url="https://s3.example.com",
        s3_access_key="access",
        s3_secret_key="secret",
        s3_bucket="private",
    )
    report = evaluate_profile(settings)
    app = SimpleNamespace(
        state=SimpleNamespace(
            settings=settings,
            integration_report=report,
            session_factory=None,
            storage=_FailingStorage(),
            agent_gateway=None,
        )
    )
    payload, status = integration_health(app)
    assert status == 503
    assert payload["status"] == "unavailable"
    checks = {item["name"]: item for item in payload["checks"]}
    assert checks["object_storage"]["status"] == "failed"
    assert checks["object_storage"]["detail"] == "unreachable"
    assert "super-secret" not in str(payload)


def test_integrations_health_endpoint_reports_live_seams(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = local_settings(
        insecure_loopback_cookies=True,
        signup_challenge="off",
        deletion_ledger_path=str(ledger),
    )
    app = create_app(
        settings,
        session_factory=pg_factory,
        storage=object(),
        email_adapter=_DiscardMail(),
    )
    with TestClient(app) as client:
        assert client.get("/api/v1/health").json() == {"status": "ok"}
        response = client.get("/api/v1/health/integrations")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ok"
    assert body["profile"] == PROFILE_LOCAL
    checks = {item["name"]: item for item in body["checks"]}
    assert checks["database"]["status"] == "ok"
    assert checks["cache"]["status"] == "disabled"
    assert checks["agent"]["status"] == "disabled"
    assert response.headers["cache-control"] == "no-store"
