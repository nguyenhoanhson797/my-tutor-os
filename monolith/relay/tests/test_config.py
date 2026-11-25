import pytest

from relay.config import ConfigError, RelaySettings, load_settings
from relay.providers import BrevoSmtpProvider, FakeProvider, build_provider

INSTALLS = {"install-a": "a-secret-0123456789", "install-b": "b-secret-0123456789"}
BREVO_KEY = "brevo-key-that-must-not-leak"


def brevo_settings(**overrides) -> RelaySettings:
    values = {
        "installs": INSTALLS,
        "provider": "brevo",
        "brevo_login": "relay@example.test",
        "brevo_key": BREVO_KEY,
        "brevo_from": "no-reply@example.test",
        "log_salt": "salt",
    }
    values.update(overrides)
    return RelaySettings(**values)


def test_brevo_without_a_key_fails_closed():
    with pytest.raises(ConfigError, match="RELAY_BREVO_KEY"):
        brevo_settings(brevo_key="")


def test_brevo_without_login_or_sender_fails_closed():
    with pytest.raises(ConfigError, match="RELAY_BREVO_LOGIN"):
        brevo_settings(brevo_login="")
    with pytest.raises(ConfigError, match="RELAY_BREVO_FROM"):
        brevo_settings(brevo_from="")


def test_unknown_provider_and_empty_installs_fail_closed():
    with pytest.raises(ConfigError, match="RELAY_PROVIDER"):
        brevo_settings(provider="mailgun")
    with pytest.raises(ConfigError, match="at least one install"):
        brevo_settings(installs={})


def test_short_install_secret_is_refused():
    with pytest.raises(ConfigError, match="at least 16"):
        brevo_settings(installs={"install-a": "short"})


def test_settings_repr_never_carries_the_secrets():
    rendered = repr(brevo_settings())
    assert BREVO_KEY not in rendered
    assert "a-secret-0123456789" not in rendered
    assert "relay@example.test" not in rendered


def test_load_settings_reads_every_name_from_env(monkeypatch):
    environ = {
        "RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}',
        "RELAY_PROVIDER": "fake",
        "RELAY_LOG_SALT": "fixed-salt",
        "RELAY_INSTALL_HOURLY": "7",
        "RELAY_TRUST_PROXY": "true",
    }
    settings = load_settings(environ)
    assert settings.installs == {"install-a": "a-secret-0123456789"}
    assert settings.provider == "fake"
    assert settings.log_salt == "fixed-salt"
    assert settings.install_hourly == 7
    assert settings.trust_proxy is True
    assert settings.max_body_bytes == 4096


def test_load_settings_refuses_bad_env_without_echoing_values():
    with pytest.raises(ConfigError):
        load_settings({})
    with pytest.raises(ConfigError, match="JSON object"):
        load_settings({"RELAY_INSTALLS": "not-json"})
    with pytest.raises(ConfigError, match="RELAY_BREVO_KEY"):
        load_settings({"RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}'})
    with pytest.raises(ConfigError, match="RELAY_INSTALL_HOURLY"):
        load_settings(
            {
                "RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}',
                "RELAY_PROVIDER": "fake",
                "RELAY_INSTALL_HOURLY": "soon",
            }
        )


def test_load_settings_generates_an_ephemeral_salt_when_unset():
    settings = load_settings(
        {
            "RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}',
            "RELAY_PROVIDER": "fake",
        }
    )
    assert len(settings.log_salt) == 32


def test_build_provider_selects_brevo_or_fake():
    assert isinstance(build_provider(brevo_settings()), BrevoSmtpProvider)
    fake = build_provider(brevo_settings(provider="fake"))
    assert isinstance(fake, FakeProvider)


def test_default_limits_match_the_agreed_design():
    settings = brevo_settings()
    assert settings.install_hourly == 5
    assert settings.install_daily == 20
    assert settings.recipient_hourly == 3
    assert settings.clock_skew_seconds == 300
    assert settings.nonce_ttl_seconds == 600


def test_brevo_provider_never_exposes_the_key_in_its_representation():
    provider = BrevoSmtpProvider(brevo_settings())
    assert BREVO_KEY not in repr(provider)
    assert provider.host == "smtp-relay.brevo.com"
    assert provider.port == 587
