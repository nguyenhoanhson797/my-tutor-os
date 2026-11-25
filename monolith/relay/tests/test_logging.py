import logging

from tests.support import build_app, make_payload, post

ADDRESS = "log-learner@example.test"
TOKEN = "log-opaque-token"


def _lines(caplog) -> str:
    return "\n".join(record.getMessage() for record in caplog.records)


def test_delivery_log_has_the_audit_fields_and_no_secrets(caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    app, _provider, _clock = build_app()
    with app_test_client(app) as client:
        response = post(client, make_payload(to=ADDRESS, token=TOKEN))
    assert response.status_code == 202
    text = _lines(caplog)
    assert "install=test-install" in text
    assert "template=verification" in text
    assert "result=delivered" in text
    assert "recipient_hash=" in text
    assert ADDRESS not in text
    assert TOKEN not in text
    assert "test-secret-0123456789abcdef" not in text


def test_refusal_log_has_no_address_token_or_body(caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    app, _provider, _clock = build_app()
    with app_test_client(app) as client:
        response = post(client, make_payload(to=ADDRESS, token=TOKEN), signed=False)
    assert response.status_code == 401
    text = _lines(caplog)
    assert "result=bad_signature" in text
    assert ADDRESS not in text
    assert TOKEN not in text


def test_invalid_recipient_is_logged_as_a_hash_only(caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    app, _provider, _clock = build_app()
    bad = "not an address@example.test"
    with app_test_client(app) as client:
        response = post(client, make_payload(to=bad, token=TOKEN))
    assert response.status_code == 400
    text = _lines(caplog)
    assert "result=invalid_recipient" in text
    assert bad not in text


def test_provider_error_log_does_not_echo_the_provider_exception(caplog):
    class Failing:
        def send(self, message):
            raise RuntimeError("550 " + message.to + " " + message.body)

    caplog.set_level(logging.INFO, logger="relay.audit")
    app, _provider, _clock = build_app(provider=Failing())
    with app_test_client(app) as client:
        response = post(client, make_payload(to=ADDRESS, token=TOKEN))
    assert response.status_code == 502
    text = _lines(caplog)
    assert "result=provider_unavailable" in text
    assert ADDRESS not in text
    assert TOKEN not in text
    assert "550" not in text


def app_test_client(app):
    from fastapi.testclient import TestClient

    return TestClient(app)
