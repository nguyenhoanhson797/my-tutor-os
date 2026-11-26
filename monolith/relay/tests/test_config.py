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


def test_registration_defaults_and_global_send_limits():
    settings = brevo_settings()
    assert settings.state_path == ""
    assert settings.registry_key == ""
    assert settings.registration_per_ip_daily == 3
    assert settings.registration_per_ip_monthly == 10
    assert settings.registration_gap_seconds == 60
    assert settings.registration_global_daily == 50
    assert settings.registry_max_installs == 1000
    assert settings.global_hourly == 100
    assert settings.global_daily == 250
    assert settings.revoked_installs == frozenset()


def test_state_path_and_key_must_be_set_together():
    with pytest.raises(ConfigError, match="RELAY_REGISTRY_KEY"):
        brevo_settings(state_path="/var/lib/relay/state.json")
    with pytest.raises(ConfigError, match="RELAY_STATE_PATH"):
        brevo_settings(registry_key="a-registry-key-0123456789")
    with pytest.raises(ConfigError, match="RELAY_REGISTRY_KEY"):
        brevo_settings(state_path="/var/lib/relay/state.json", registry_key="short")


def test_registration_without_static_installs_is_valid():
    settings = brevo_settings(
        installs={},
        state_path="/var/lib/relay/state.json",
        registry_key="a-registry-key-0123456789",
    )
    assert settings.installs == {}
    assert settings.registration_enabled is True
    # A relay with neither a static install nor registration still refuses.
    with pytest.raises(ConfigError, match="RELAY_INSTALLS"):
        brevo_settings(installs={})


def test_load_settings_allows_registration_without_static_installs():
    settings = load_settings(
        {
            "RELAY_PROVIDER": "fake",
            "RELAY_STATE_PATH": "/var/lib/relay/state.json",
            "RELAY_REGISTRY_KEY": "a-registry-key-0123456789",
        }
    )
    assert settings.installs == {}
    assert settings.registration_enabled is True


def test_load_settings_refuses_a_relay_with_neither_installs_nor_registration():
    with pytest.raises(ConfigError, match="RELAY_INSTALLS"):
        load_settings({"RELAY_PROVIDER": "fake"})
    with pytest.raises(ConfigError, match="RELAY_INSTALLS"):
        load_settings({"RELAY_PROVIDER": "fake", "RELAY_INSTALLS": "{}"})


def test_load_settings_reads_registration_and_global_names():
    settings = load_settings(
        {
            "RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}',
            "RELAY_PROVIDER": "fake",
            "RELAY_STATE_PATH": "/var/lib/relay/state.json",
            "RELAY_REGISTRY_KEY": "a-registry-key-0123456789",
            "RELAY_REGISTRATION_PER_IP_DAILY": "4",
            "RELAY_REGISTRATION_PER_IP_MONTHLY": "11",
            "RELAY_REGISTRATION_GAP_SECONDS": "30",
            "RELAY_REGISTRATION_GLOBAL_DAILY": "40",
            "RELAY_REGISTRY_MAX_INSTALLS": "500",
            "RELAY_REVOKED_INSTALLS": "old-install, retired-install,",
            "RELAY_GLOBAL_HOURLY": "80",
            "RELAY_GLOBAL_DAILY": "200",
        }
    )
    assert settings.state_path == "/var/lib/relay/state.json"
    assert settings.registry_key == "a-registry-key-0123456789"
    assert settings.registration_per_ip_daily == 4
    assert settings.registration_per_ip_monthly == 11
    assert settings.registration_gap_seconds == 30
    assert settings.registration_global_daily == 40
    assert settings.registry_max_installs == 500
    assert settings.revoked_installs == frozenset({"old-install", "retired-install"})
    assert settings.global_hourly == 80
    assert settings.global_daily == 200


def test_load_settings_refuses_half_a_registry_configuration():
    base = {
        "RELAY_INSTALLS": '{"install-a":"a-secret-0123456789"}',
        "RELAY_PROVIDER": "fake",
    }
    with pytest.raises(ConfigError, match="RELAY_REGISTRY_KEY"):
        load_settings({**base, "RELAY_STATE_PATH": "/tmp/state.json"})
    with pytest.raises(ConfigError, match="RELAY_STATE_PATH"):
        load_settings({**base, "RELAY_REGISTRY_KEY": "a-registry-key-0123456789"})


def test_settings_repr_never_carries_the_registry_key():
    settings = brevo_settings(
        state_path="/tmp/state.json", registry_key="a-registry-key-0123456789"
    )
    assert "a-registry-key-0123456789" not in repr(settings)
