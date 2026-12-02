import json

from fastapi.testclient import TestClient

from relay.app import create_app
from relay.canonical import SIGNATURE_HEADER, canonical_body, sign_body
from tests.support import (
    SECRET,
    MutableClock,
    build_app,
    make_payload,
    make_settings,
    post,
)


def test_signed_request_is_rendered_and_sent_by_the_fake_provider():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload())
    assert response.status_code == 202, response.text
    assert response.json() == {"status": "sent"}
    assert len(provider.messages) == 1
    message = provider.messages[0]
    assert message.to == "learner@example.test"
    assert message.subject == "My Tutor OS verification"
    assert (
        message.body
        == "Use this single-use token within 30 minutes:\nopaque-token-value"
    )


def test_a_base_url_renders_the_linked_verification_body():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(base_url="https://app.example.test"))
    assert response.status_code == 202, response.text
    assert (
        provider.messages[0].body
        == "Open this link within 30 minutes to verify your email address. It works "
        "once:\nhttps://app.example.test/verify-email?token=opaque-token-value"
    )


def test_a_six_field_payload_still_gets_the_token_only_body():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        assert post(client, make_payload()).status_code == 202
    assert provider.messages[0].body.endswith("\nopaque-token-value")
    assert "verify-email" not in provider.messages[0].body


def test_an_invalid_base_url_is_refused():
    app, provider, _clock = build_app()
    for bad in (
        "javascript:alert(1)",
        "https://user:secret@app.example.test",
        "https://app.example.test/path?query=1",
        "https://app.example.test/#fragment",
        "not a url",
        "https://app.example.test/ with space",
    ):
        with TestClient(app) as client:
            response = post(client, make_payload(base_url=bad))
        assert response.status_code == 400, bad
        assert response.json() == {"error": "invalid_request"}
    assert provider.messages == []


def test_the_signature_covers_base_url():
    app, provider, _clock = build_app()
    payload = make_payload(base_url="https://app.example.test")
    swapped = dict(payload, base_url="https://attacker.example.test")
    with TestClient(app) as client:
        response = client.post(
            "/v1/messages",
            content=json.dumps(swapped).encode(),
            headers={
                "Content-Type": "application/json",
                SIGNATURE_HEADER: sign_body(canonical_body(payload), SECRET),
            },
        )
    assert response.status_code == 401
    assert response.json() == {"error": "bad_signature"}
    assert provider.messages == []


def test_recovery_and_already_registered_render_their_fixed_templates():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        assert post(client, make_payload(nonce="n-1")).status_code == 202
        assert (
            post(
                client,
                make_payload(nonce="n-2", template="recovery", token="recovery-token"),
            ).status_code
            == 202
        )
        assert (
            post(
                client,
                make_payload(
                    nonce="n-3",
                    template="already_registered",
                    token="unused-token",
                    to="existing@example.test",
                ),
            ).status_code
            == 202
        )
    recovery, existing = provider.messages[1], provider.messages[2]
    assert recovery.subject == "My Tutor OS recovery"
    assert (
        recovery.body == "Use this single-use token within 30 minutes:\nrecovery-token"
    )
    assert existing.subject == "My Tutor OS: account already exists"
    assert "unused-token" not in existing.body


def test_signature_covers_the_canonical_body_not_the_wire_whitespace():
    app, provider, _clock = build_app()
    payload = make_payload()
    canonical = canonical_body(payload)
    signature = sign_body(canonical, SECRET)
    wire = json.dumps(dict(reversed(list(payload.items()))), indent=2).encode()
    with TestClient(app) as client:
        response = client.post(
            "/v1/messages",
            content=wire,
            headers={"Content-Type": "application/json", SIGNATURE_HEADER: signature},
        )
    assert response.status_code == 202, response.text
    assert len(provider.messages) == 1


def test_unsigned_request_is_refused():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(), signed=False)
    assert response.status_code == 401
    assert response.json() == {"error": "bad_signature"}
    assert provider.messages == []


def test_wrong_signature_is_refused():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(), secret="wrong-secret-0123456789")
    assert response.status_code == 401
    assert response.json() == {"error": "bad_signature"}
    assert provider.messages == []


def test_unknown_install_is_refused_even_with_a_valid_signature():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(install_id="someone-else"))
    assert response.status_code == 401
    assert response.json() == {"error": "unknown_install"}
    assert provider.messages == []


def test_replayed_nonce_is_refused():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        first = post(client, make_payload())
        second = post(client, make_payload())
    assert first.status_code == 202
    assert second.status_code == 409
    assert second.json() == {"error": "replayed_nonce"}
    assert len(provider.messages) == 1


def test_clock_skew_in_either_direction_is_refused():
    app, provider, clock = build_app()
    with TestClient(app) as client:
        old = post(client, make_payload(nonce="old", issued_at=int(clock.value) - 301))
        future = post(
            client, make_payload(nonce="future", issued_at=int(clock.value) + 301)
        )
    assert old.status_code == 401
    assert future.status_code == 401
    assert provider.messages == []


def test_template_outside_the_three_identity_purposes_is_refused():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(template="course_invite"))
    assert response.status_code == 400
    assert response.json() == {"error": "invalid_template"}
    assert provider.messages == []


def test_token_with_control_characters_is_refused_instead_of_rendered():
    app, provider, _clock = build_app()
    with TestClient(app) as client:
        response = post(client, make_payload(token="token\nBcc: other@example.test"))
    assert response.status_code == 400
    assert response.json() == {"error": "invalid_request"}
    assert provider.messages == []


def test_invalid_recipients_are_refused():
    app, provider, _clock = build_app()
    invalid = [
        "learner",
        "learner@",
        "learner@example",
        "a b@example.test",
        "learner@-example.test",
        "learner@example..test",
        "learner@example.test\nBcc: other@example.test",
    ]
    with TestClient(app) as client:
        for index, address in enumerate(invalid):
            response = post(client, make_payload(nonce=f"bad-{index}", to=address))
            assert response.status_code == 400, (address, response.text)
            assert response.json() == {"error": "invalid_recipient"}
    assert provider.messages == []


def test_body_over_four_kib_is_refused_before_parsing():
    app, provider, _clock = build_app()
    payload = make_payload()
    body = canonical_body(payload) + b" " * 5000
    with TestClient(app) as client:
        response = client.post(
            "/v1/messages",
            content=body,
            headers={
                "Content-Type": "application/json",
                SIGNATURE_HEADER: sign_body(canonical_body(payload), SECRET),
            },
        )
    assert response.status_code == 413
    assert response.json() == {"error": "payload_too_large"}
    assert provider.messages == []


def test_duplicate_json_keys_are_refused():
    app, provider, _clock = build_app()
    body = (
        b'{"install_id":"test-install","template":"verification",'
        b'"to":"first@example.test","to":"second@example.test",'
        b'"token":"t","nonce":"n","issued_at":1700000000}'
    )
    with TestClient(app) as client:
        response = client.post(
            "/v1/messages",
            content=body,
            headers={"Content-Type": "application/json", SIGNATURE_HEADER: "sha256=00"},
        )
    assert response.status_code == 400
    assert response.json() == {"error": "invalid_request"}
    assert provider.messages == []


def test_malformed_and_missing_fields_are_refused():
    app, provider, _clock = build_app()
    payload = make_payload()
    del payload["nonce"]
    with TestClient(app) as client:
        assert client.post("/v1/messages", content=b"not-json").status_code == 400
        assert client.post("/v1/messages", content=b"{}").status_code == 400
        response = client.post("/v1/messages", content=json.dumps(payload).encode())
        assert response.status_code == 400
    assert provider.messages == []


def test_provider_failure_returns_502_without_echoing_the_address():
    class FailingProvider:
        def send(self, message):
            raise RuntimeError(
                "SMTP said 550 " + message.to + " rejected " + message.body
            )

    app = create_app(make_settings(), provider=FailingProvider(), clock=MutableClock())
    with TestClient(app) as client:
        response = post(client, make_payload())
    assert response.status_code == 502
    assert response.json() == {"error": "provider_unavailable"}
    assert "learner@example.test" not in response.text
    assert "opaque-token-value" not in response.text


def test_health_check_needs_no_signature():
    app, _provider, _clock = build_app()
    with TestClient(app) as client:
        response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
