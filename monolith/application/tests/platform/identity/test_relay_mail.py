"""Tests for the monolith's signed HTTPS relay client.

No network: the stub is a loopback HTTP server owned by the test.
"""

import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
import threading
import time

import pytest

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.email import (
    LocalMailSink,
    RelayIdentityMail,
    SmtpIdentityMail,
    identity_mail_adapter,
    identity_message,
    relay_canonical_body,
    relay_signature,
)

SECRET = "relay-test-secret-0123456789abcdef"
INSTALL = "install-test"


class _Stub:
    def __init__(self):
        self.records = []
        self.status = 202
        self.server, self.thread = self._start()

    def _start(self):
        state = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                state.records.append(
                    {
                        "path": self.path,
                        "headers": {key.lower(): value for key, value in self.headers.items()},
                        "body": body,
                    }
                )
                payload = b'{"status":"sent"}'
                self.send_response(state.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        return server, thread

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)


@pytest.fixture
def stub():
    server = _Stub()
    try:
        yield server
    finally:
        server.close()


def _relay(subject, token=SECRET, install=INSTALL):
    settings = PlatformSettings(
        mail_relay_url=subject.url,
        mail_relay_token=token,
        mail_relay_install_id=install,
        mail_relay_timeout_seconds=5,
    )
    return RelayIdentityMail(settings)


def _payload(record):
    return json.loads(record["body"].decode("utf-8"))


def test_relay_posts_the_documented_payload_with_a_valid_signature(stub):
    mail = _relay(stub)
    mail.send("learner@example.test", "verification", "token-one")

    assert len(stub.records) == 1
    record = stub.records[0]
    assert record["path"] == "/v1/messages"
    assert record["headers"]["content-type"] == "application/json"

    payload = _payload(record)
    assert set(payload) == {"install_id", "template", "to", "token", "nonce", "issued_at"}
    assert payload["install_id"] == INSTALL
    assert payload["template"] == "verification"
    assert payload["to"] == "learner@example.test"
    assert payload["token"] == "token-one"
    assert len(payload["nonce"]) >= 16
    assert abs(payload["issued_at"] - int(time.time())) <= 5

    # The signed bytes are the canonical JSON, independent of the helper under test.
    canonical = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    assert record["body"] == canonical
    expected = "sha256=" + hmac.new(SECRET.encode(), canonical, hashlib.sha256).hexdigest()
    assert record["headers"]["x-relay-signature"] == expected


def test_each_send_uses_a_fresh_nonce(stub):
    mail = _relay(stub)
    mail.send("learner@example.test", "recovery", "token-one")
    mail.send("learner@example.test", "recovery", "token-two")
    nonces = [_payload(record)["nonce"] for record in stub.records]
    assert len(set(nonces)) == 2


def test_already_registered_sends_a_placeholder_because_it_has_no_token(stub):
    mail = _relay(stub)
    mail.send("existing@example.test", "already_registered", None)
    payload = _payload(stub.records[0])
    assert payload["template"] == "already_registered"
    assert payload["token"] == "-"


def test_full_message_url_is_not_doubled(stub):
    settings = PlatformSettings(
        mail_relay_url=stub.url + "/v1/messages",
        mail_relay_token=SECRET,
    )
    RelayIdentityMail(settings).send("learner@example.test", "verification", "token")
    assert stub.records[0]["path"] == "/v1/messages"


def test_relay_http_refusal_is_a_service_unavailable_error_without_secrets(stub):
    stub.status = 401
    mail = _relay(stub)
    with pytest.raises(PlatformError) as refused:
        mail.send("learner@example.test", "verification", "token-secret")
    assert refused.value.code == "service_unavailable"
    assert "learner@example.test" not in str(refused.value)
    assert "token-secret" not in str(refused.value)
    assert SECRET not in str(refused.value)


def _relay_templates_module():
    path = Path(__file__).resolve().parents[4] / "relay" / "relay" / "templates.py"
    spec = importlib.util.spec_from_file_location("relay_templates_contract", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _relay_canonical_module():
    path = Path(__file__).resolve().parents[4] / "relay" / "relay" / "canonical.py"
    spec = importlib.util.spec_from_file_location("relay_canonical_contract", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_relay_templates_are_identical_to_the_smtp_path():
    templates = _relay_templates_module()
    for purpose in ("verification", "recovery"):
        assert templates.render(purpose, "opaque-token") == identity_message(
            purpose, "opaque-token"
        )
    assert templates.render("already_registered", "-") == identity_message(
        "already_registered", None
    )


def test_relay_is_selected_only_when_both_names_are_set():
    relayed = PlatformSettings(
        mail_relay_url="https://relay.example.test",
        mail_relay_token=SECRET,
        smtp_host="mailpit",
    )
    assert isinstance(identity_mail_adapter(relayed), RelayIdentityMail)

    loopback = PlatformSettings(
        mail_relay_url=None,
        mail_relay_token=None,
        smtp_host="127.0.0.1",
        smtp_port=1025,
    )
    assert isinstance(identity_mail_adapter(loopback), LocalMailSink)

    smtp = PlatformSettings(
        mail_relay_url=None,
        mail_relay_token=None,
        smtp_host="smtp.example.test",
    )
    assert isinstance(identity_mail_adapter(smtp), SmtpIdentityMail)


def test_no_transport_is_refused_instead_of_silently_dropping_mail():
    settings = PlatformSettings(mail_relay_url=None, mail_relay_token=None, smtp_host=None)
    with pytest.raises(PlatformError) as refused:
        identity_mail_adapter(settings)
    assert refused.value.code == "service_unavailable"


def test_half_a_relay_configuration_is_refused_at_startup():
    with pytest.raises(ValueError, match="PLATFORM_MAIL_RELAY_URL"):
        PlatformSettings(mail_relay_url="https://relay.example.test", mail_relay_token=None)
    with pytest.raises(ValueError, match="PLATFORM_MAIL_RELAY_URL"):
        PlatformSettings(mail_relay_url=None, mail_relay_token=SECRET)


def test_remote_relay_must_use_https():
    settings = PlatformSettings(mail_relay_url="http://relay.example.test", mail_relay_token=SECRET)
    with pytest.raises(ValueError, match="HTTPS"):
        RelayIdentityMail(settings)


def test_signature_helper_signs_the_exact_canonical_bytes():
    body = relay_canonical_body(
        {
            "install_id": INSTALL,
            "template": "verification",
            "to": "learner@example.test",
            "token": "token",
            "nonce": "nonce",
            "issued_at": 1700000000,
        }
    )
    expected = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert relay_signature(body, SECRET) == expected
    assert body.startswith(b'{"install_id":"install-test"')


def test_relay_and_monolith_agree_on_canonical_form_and_signature():
    relay = _relay_canonical_module()
    payload = {
        "install_id": INSTALL,
        "template": "recovery",
        "to": "learner@example.test",
        "token": "token",
        "nonce": "nonce",
        "issued_at": 1700000000,
    }
    monolith_body = relay_canonical_body(payload)
    assert relay.canonical_body(payload) == monolith_body
    assert relay.parse_body(monolith_body) == payload
    signature = relay_signature(monolith_body, SECRET)
    assert relay.signature_matches(monolith_body, SECRET, signature)
    assert not relay.signature_matches(monolith_body, SECRET, signature[:-1] + "0")
