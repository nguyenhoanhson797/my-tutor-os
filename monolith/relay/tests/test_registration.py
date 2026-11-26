"""First-run install registration: limits, persistence, revocation, abuse."""

import json
import logging
import os
import stat

import pytest
from fastapi.testclient import TestClient

from relay.app import create_app
from relay.canonical import canonical_body, sign_body
from relay.config import ConfigError, load_settings
from relay.providers import FakeProvider
from tests.support import (
    REGISTERED_INSTALL,
    REGISTERED_SECRET,
    REGISTRY_KEY,
    SECRET,
    MutableClock,
    build_app,
    build_registry_app,
    forwarded_for,
    make_payload,
    post,
    register,
    registration_settings,
)

LIMIT_NAMES = {
    "install_hourly",
    "install_daily",
    "recipient_hourly",
    "ip_hourly",
    "global_hourly",
    "global_daily",
}


def _registrations_app(state_file, clock=None, **overrides):
    clock = clock or MutableClock()
    app, provider, _clock = build_registry_app(state_file, clock=clock, **overrides)
    return app, provider, clock


def test_registration_makes_the_install_able_to_send(tmp_path):
    app, provider, _clock = _registrations_app(tmp_path / "state.json")
    with TestClient(app) as client:
        response = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["install_id"] == REGISTERED_INSTALL
        assert set(body["limits"]) == LIMIT_NAMES
        assert body["limits"]["global_hourly"] == 100
        assert body["limits"]["global_daily"] == 250
        assert REGISTERED_SECRET not in response.text

        sent = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
    assert sent.status_code == 202, sent.text
    assert len(provider.messages) == 1


def test_same_id_and_secret_is_idempotent(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        first = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
        second = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json() == first.json()
    assert len(app.state.relay.registry) == 1
    stored = json.loads(state_file.read_text(encoding="utf-8"))
    assert list(stored["installs"]) == [REGISTERED_INSTALL]


def test_same_id_with_a_different_secret_is_a_generic_conflict(tmp_path):
    app, _provider, _clock = _registrations_app(tmp_path / "state.json")
    other_secret = "another-secret-0123456789abcdefgh"
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        response = register(client, REGISTERED_INSTALL, other_secret)
    assert response.status_code == 409
    assert response.json() == {"error": "registration_refused"}
    assert REGISTERED_INSTALL not in response.text
    assert other_secret not in response.text
    assert len(app.state.relay.registry) == 1
    # The first secret still works: the conflict did not overwrite anything.
    with TestClient(app) as client:
        sent = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
    assert sent.status_code == 202


def test_malformed_bodies_are_refused_without_creating_an_entry(tmp_path):
    app, _provider, _clock = _registrations_app(tmp_path / "state.json")
    bodies = [
        b"",
        b"not-json",
        b"[]",
        b'{"install_id":"' + REGISTERED_INSTALL.encode() + b'"}',
        json.dumps(
            {
                "install_id": REGISTERED_INSTALL,
                "install_secret": REGISTERED_SECRET,
                "extra": "x",
            }
        ).encode(),
        json.dumps(
            {"install_id": "short", "install_secret": REGISTERED_SECRET}
        ).encode(),
        json.dumps(
            {"install_id": "bad id with spaces", "install_secret": REGISTERED_SECRET}
        ).encode(),
        json.dumps({"install_id": 1234, "install_secret": REGISTERED_SECRET}).encode(),
        json.dumps(
            {"install_id": REGISTERED_INSTALL, "install_secret": "short"}
        ).encode(),
        json.dumps(
            {
                "install_id": REGISTERED_INSTALL,
                "install_secret": "bad secret with spaces",
            }
        ).encode(),
        b'{"install_id":"a1","install_id":"a2","install_secret":"'
        + REGISTERED_SECRET.encode()
        + b'"}',
    ]
    with TestClient(app) as client:
        for body in bodies:
            response = client.post(
                "/v1/installs/register",
                content=body,
                headers={"Content-Type": "application/json"},
            )
            assert response.status_code == 422, (body, response.text)
            assert response.json() == {"error": "invalid_registration"}
    assert len(app.state.relay.registry) == 0


def test_per_ip_daily_limit_refuses_and_recovers_the_next_day(tmp_path):
    clock = MutableClock()
    app, _provider, _clock = _registrations_app(
        tmp_path / "state.json",
        clock=clock,
        registration_per_ip_daily=2,
        registration_gap_seconds=1,
    )
    with TestClient(app) as client:
        assert (
            register(client, "install-first-0001", REGISTERED_SECRET).status_code == 201
        )
        clock.advance(2)
        assert (
            register(client, "install-second-001", REGISTERED_SECRET).status_code == 201
        )
        clock.advance(2)
        refused = register(client, "install-third-0001", REGISTERED_SECRET)
        assert refused.status_code == 429
        assert refused.json() == {"error": "registration_refused"}
        assert int(refused.headers["retry-after"]) > 0
        clock.advance(int(refused.headers["retry-after"]) + 1)
        allowed = register(client, "install-third-0001", REGISTERED_SECRET)
    assert allowed.status_code == 201


def test_two_registrations_from_one_ip_need_a_gap(tmp_path):
    clock = MutableClock()
    app, _provider, _clock = _registrations_app(
        tmp_path / "state.json", clock=clock, registration_gap_seconds=60
    )
    with TestClient(app) as client:
        assert (
            register(client, "install-first-0001", REGISTERED_SECRET).status_code == 201
        )
        refused = register(client, "install-second-001", REGISTERED_SECRET)
        assert refused.status_code == 429
        assert 1 <= int(refused.headers["retry-after"]) <= 60
        clock.advance(61)
        allowed = register(client, "install-second-001", REGISTERED_SECRET)
    assert allowed.status_code == 201


def test_global_daily_registration_limit_spans_every_ip(tmp_path):
    clock = MutableClock()
    app, _provider, _clock = _registrations_app(
        tmp_path / "state.json",
        clock=clock,
        trust_proxy=True,
        registration_gap_seconds=0,
        registration_per_ip_daily=100,
        registration_per_ip_monthly=100,
        registration_global_daily=2,
    )
    with TestClient(app) as client:
        first = register(
            client,
            "install-global-0001",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.1"),
        )
        second = register(
            client,
            "install-global-0002",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.2"),
        )
        third = register(
            client,
            "install-global-0003",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.3"),
        )
    assert (first.status_code, second.status_code) == (201, 201)
    assert third.status_code == 429
    assert third.headers["retry-after"]
    assert len(app.state.relay.registry) == 2


def test_total_install_cap_is_the_persisted_registry_size(tmp_path):
    app, _provider, _clock = _registrations_app(
        tmp_path / "state.json",
        trust_proxy=True,
        registration_gap_seconds=0,
        registration_per_ip_daily=100,
        registration_per_ip_monthly=100,
        registry_max_installs=2,
    )
    with TestClient(app) as client:
        assert (
            register(
                client,
                "install-capped-0001",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.1"),
            ).status_code
            == 201
        )
        assert (
            register(
                client,
                "install-capped-0002",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.2"),
            ).status_code
            == 201
        )
        refused = register(
            client,
            "install-capped-0003",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.3"),
        )
    assert refused.status_code == 429
    assert refused.headers["retry-after"]
    assert len(app.state.relay.registry) == 2


def test_revoked_install_answers_like_an_unknown_one(tmp_path):
    app, provider, _clock = _registrations_app(
        tmp_path / "state.json",
        revoked_installs=frozenset({REGISTERED_INSTALL}),
    )
    with TestClient(app) as client:
        refused = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
        sent = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=SECRET,
        )
        unknown = post(
            client, make_payload(install_id="never-heard-of-it"), secret=SECRET
        )
    assert refused.status_code == 429
    assert refused.json() == {"error": "registration_refused"}
    assert sent.status_code == 401
    assert sent.json() == {"error": "unknown_install"}
    assert unknown.json() == sent.json()
    assert provider.messages == []


def test_registered_install_still_obeys_the_per_recipient_limit(tmp_path):
    app, provider, _clock = _registrations_app(
        tmp_path / "state.json", recipient_hourly=1
    )
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        first = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL, nonce="n-1"),
            secret=REGISTERED_SECRET,
        )
        second = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL, nonce="n-2"),
            secret=REGISTERED_SECRET,
        )
    assert first.status_code == 202
    assert second.status_code == 429
    assert len(provider.messages) == 1


def test_tampered_install_id_in_a_signed_body_is_unknown(tmp_path):
    app, provider, _clock = _registrations_app(tmp_path / "state.json")
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        # A body naming another install, signed with the registered secret.
        forged = post(
            client,
            make_payload(install_id="install-someone-else"),
            secret=REGISTERED_SECRET,
        )
    assert forged.status_code == 401
    assert forged.json() == {"error": "unknown_install"}
    assert provider.messages == []


def test_replaying_a_registration_from_another_ip_counts_but_adds_no_entry(tmp_path):
    app, _provider, _clock = _registrations_app(
        tmp_path / "state.json",
        trust_proxy=True,
        registration_gap_seconds=0,
        registration_per_ip_daily=2,
        registration_per_ip_monthly=10,
    )
    body = json.dumps(
        {"install_id": REGISTERED_INSTALL, "install_secret": REGISTERED_SECRET}
    ).encode()
    with TestClient(app) as client:
        first = client.post(
            "/v1/installs/register",
            content=body,
            headers={
                **forwarded_for("198.51.100.1"),
                "Content-Type": "application/json",
            },
        )
        replay = client.post(
            "/v1/installs/register",
            content=body,
            headers={
                **forwarded_for("198.51.100.2"),
                "Content-Type": "application/json",
            },
        )
        # The replay used one of the second address's two daily registrations.
        second_install = register(
            client,
            "install-second-001",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.2"),
        )
        over_limit = register(
            client,
            "install-third-0001",
            REGISTERED_SECRET,
            forwarded_for("198.51.100.2"),
        )
    assert first.status_code == 201
    assert replay.status_code == 200
    assert second_install.status_code == 201
    assert over_limit.status_code == 429
    assert len(app.state.relay.registry) == 2


def test_state_file_survives_a_new_app_instance(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )

    restarted, provider, _clock = _registrations_app(state_file)
    with TestClient(restarted) as client:
        sent = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
    assert sent.status_code == 202
    assert len(provider.messages) == 1
    assert len(restarted.state.relay.registry) == 1


def test_state_file_never_holds_the_secret_in_plaintext(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
    raw = state_file.read_bytes()
    assert REGISTERED_SECRET.encode() not in raw
    assert REGISTERED_INSTALL.encode() in raw  # the key, never the secret
    stored = json.loads(raw)
    assert "salt" in stored


@pytest.mark.skipif(os.name == "nt", reason="POSIX file modes only")
def test_state_file_is_owner_only(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
    assert stat.S_IMODE(state_file.stat().st_mode) == 0o600


def test_corrupt_state_file_refuses_to_start(tmp_path, caplog):
    state_file = tmp_path / "state.json"
    state_file.write_text(
        '{"version":1,"installs":{"a":"SEALED-CONTENT"', encoding="utf-8"
    )
    caplog.set_level(logging.ERROR, logger="relay.registry")
    with pytest.raises(ConfigError, match="RELAY_STATE_PATH"):
        _registrations_app(state_file)
    lines = [
        record.getMessage()
        for record in caplog.records
        if record.name == "relay.registry"
    ]
    assert len(lines) == 1
    assert str(state_file) in lines[0]
    assert "not valid JSON" in lines[0]
    assert "SEALED-CONTENT" not in lines[0]
    assert REGISTERED_SECRET not in lines[0]


def test_a_registration_only_relay_serves_registered_installs(tmp_path):
    app, provider, _clock = _registrations_app(tmp_path / "state.json", installs={})
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        sent = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
        unknown = post(
            client,
            make_payload(install_id="install-not-registered"),
            secret=SECRET,
        )
    assert sent.status_code == 202
    assert unknown.status_code == 401
    assert unknown.json() == {"error": "unknown_install"}
    assert len(provider.messages) == 1


def test_a_deleted_state_file_is_a_fresh_registry(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        first = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
    assert first.status_code == 202

    state_file.unlink()

    restarted, provider, _clock = _registrations_app(state_file)
    with TestClient(restarted) as client:
        # (a) a missing file is not an error: the relay starts with nothing.
        assert len(restarted.state.relay.registry) == 0
        # (b) the pair that was registered before the deletion is now unknown.
        forgotten = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret=REGISTERED_SECRET,
        )
        # (c) the same pair can register again, and then send.
        again = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
        unsigned = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL, nonce="unsigned-1"),
            signed=False,
        )
        wrong = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL, nonce="wrong-1"),
            secret="a-wrong-secret-0123456789abcdef",
        )
        retried = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL, nonce="after-register"),
            secret=REGISTERED_SECRET,
        )
    assert forgotten.status_code == 401
    assert forgotten.json() == {"error": "unknown_install"}
    assert again.status_code == 201
    # (d) nothing is accepted without a verified signature.
    assert unsigned.status_code == 401
    assert unsigned.json() == {"error": "bad_signature"}
    assert wrong.status_code == 401
    assert wrong.json() == {"error": "bad_signature"}
    assert retried.status_code == 202
    assert len(provider.messages) == 1


def test_a_raised_registry_cap_is_honoured_through_the_environment(tmp_path):
    state_file = tmp_path / "state.json"
    clock = MutableClock()

    def app_with_cap(cap):
        settings = load_settings(
            {
                "RELAY_INSTALLS": '{"test-install":"test-secret-0123456789abcdef"}',
                "RELAY_PROVIDER": "fake",
                "RELAY_LOG_SALT": "test-log-salt",
                "RELAY_TRUST_PROXY": "true",
                "RELAY_STATE_PATH": str(state_file),
                "RELAY_REGISTRY_KEY": REGISTRY_KEY,
                "RELAY_REGISTRY_MAX_INSTALLS": str(cap),
            }
        )
        assert settings.registry_max_installs == cap
        return create_app(settings, provider=FakeProvider(), clock=clock)

    low = app_with_cap(2)
    with TestClient(low) as client:
        assert (
            register(
                client,
                "install-capped-0001",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.1"),
            ).status_code
            == 201
        )
        assert (
            register(
                client,
                "install-capped-0002",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.2"),
            ).status_code
            == 201
        )
        assert (
            register(
                client,
                "install-capped-0003",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.3"),
            ).status_code
            == 429
        )
    assert len(low.state.relay.registry) == 2

    raised = app_with_cap(4)
    with TestClient(raised) as client:
        assert (
            register(
                client,
                "install-capped-0003",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.3"),
            ).status_code
            == 201
        )
        assert (
            register(
                client,
                "install-capped-0004",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.4"),
            ).status_code
            == 201
        )
        assert (
            register(
                client,
                "install-capped-0005",
                REGISTERED_SECRET,
                forwarded_for("198.51.100.5"),
            ).status_code
            == 429
        )
    assert len(raised.state.relay.registry) == 4


def test_another_registry_key_refuses_to_start(tmp_path):
    state_file = tmp_path / "state.json"
    app, _provider, _clock = _registrations_app(state_file)
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
    with pytest.raises(ConfigError, match="RELAY_REGISTRY_KEY"):
        create_app(
            registration_settings(
                state_file, registry_key="a-different-registry-key-0123456789"
            )
        )


def test_registration_endpoint_is_absent_when_not_configured(tmp_path):
    plain, _p2, _c2 = build_app()
    with TestClient(plain) as client:
        response = register(client, REGISTERED_INSTALL, REGISTERED_SECRET)
    assert response.status_code == 404
    assert response.json() == {"error": "not_found"}

    configured, _p, _c = build_registry_app(tmp_path / "state.json")
    with TestClient(configured) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )


def test_registration_log_has_a_salted_hash_not_the_id_or_secret(tmp_path, caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    app, _provider, _clock = _registrations_app(tmp_path / "state.json")
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
    text = "\n".join(record.getMessage() for record in caplog.records)
    assert "mail_relay_register" in text
    assert "install_hash=" in text
    assert REGISTERED_INSTALL not in text
    assert REGISTERED_SECRET not in text


def test_global_send_limits_span_every_install(tmp_path):
    clock = MutableClock()
    app, provider, _clock = _registrations_app(
        tmp_path / "state.json",
        clock=clock,
        install_hourly=100,
        install_daily=100,
        recipient_hourly=100,
        ip_hourly=100,
        global_hourly=2,
        global_daily=100,
    )
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        statuses = [
            post(
                client,
                make_payload(
                    install_id=REGISTERED_INSTALL,
                    nonce=f"g-{index}",
                    to=f"learner{index}@example.test",
                ),
                secret=REGISTERED_SECRET,
            ).status_code
            for index in range(3)
        ]
        # The static install shares the same global bucket as the registered one.
        blocked = post(client, make_payload(nonce="g-static"))
    assert statuses == [202, 202, 429]
    assert blocked.status_code == 429
    assert len(provider.messages) == 2


def test_global_daily_send_limit_is_below_the_brevo_free_allowance():
    from tests.support import make_settings

    settings = make_settings()
    assert settings.global_daily == 250
    assert settings.global_daily < 300


def test_signed_body_with_a_registered_id_but_wrong_secret_is_refused(tmp_path):
    app, provider, _clock = _registrations_app(tmp_path / "state.json")
    with TestClient(app) as client:
        assert (
            register(client, REGISTERED_INSTALL, REGISTERED_SECRET).status_code == 201
        )
        response = post(
            client,
            make_payload(install_id=REGISTERED_INSTALL),
            secret="a-wrong-secret-0123456789abcdef",
        )
    assert response.status_code == 401
    assert response.json() == {"error": "bad_signature"}
    assert provider.messages == []


def test_canonical_signature_helpers_accept_the_registry_secret():
    body = canonical_body(make_payload(install_id=REGISTERED_INSTALL))
    signature = sign_body(body, REGISTERED_SECRET)
    assert signature.startswith("sha256=")
