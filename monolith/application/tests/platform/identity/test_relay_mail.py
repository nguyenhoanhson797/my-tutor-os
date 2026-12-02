"""Tests for the monolith's signed HTTPS relay client.

No network: the stub is a loopback HTTP server owned by the test.
"""

import base64
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import logging
import os
from pathlib import Path
import stat
import threading
import time

import pytest

from mytutoros.platform.config import DEFAULT_PUBLIC_BASE_URL, PlatformSettings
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
    """A loopback relay: /v1/messages and /v1/installs/register."""

    def __init__(self):
        self.records = []
        self.records_lock = threading.Lock()
        self.status = 202
        self.message_statuses = []
        self.register_status = 201
        self.register_delay = 0.0
        # Simulates a relay deployed before base_url existed: a payload that
        # carries it is refused with the old strict-shape error.
        self.refuse_base_url = False
        self.server, self.thread = self._start()

    def _next_message_status(self):
        with self.records_lock:
            if self.message_statuses:
                return self.message_statuses.pop(0)
        return self.status

    def _start(self):
        state = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                with state.records_lock:
                    state.records.append(
                        {
                            "path": self.path,
                            "headers": {key.lower(): value for key, value in self.headers.items()},
                            "body": body,
                        }
                    )
                if self.path.endswith("/v1/installs/register"):
                    if state.register_delay:
                        time.sleep(state.register_delay)
                    status = state.register_status
                    payload = b'{"install_id":"stub","limits":{}}'
                elif state.refuse_base_url and b'"base_url"' in body:
                    status = 400
                    payload = b'{"error":"invalid_request"}'
                else:
                    status = state._next_message_status()
                    payload = b'{"status":"sent"}'
                self.send_response(status)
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

    def _on(self, suffix):
        with self.records_lock:
            return [record for record in self.records if record["path"].endswith(suffix)]

    @property
    def register_records(self):
        return self._on("/v1/installs/register")

    @property
    def message_records(self):
        return self._on("/v1/messages")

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


def _relay(subject, token=SECRET, install=INSTALL, state_path=None):
    settings = PlatformSettings(
        mail_relay_url=subject.url,
        mail_relay_token=token,
        mail_relay_install_id=install,
        mail_relay_timeout_seconds=5,
        mail_relay_install_state=str(state_path) if state_path else None,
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
    assert set(payload) == {
        "install_id",
        "template",
        "to",
        "token",
        "nonce",
        "issued_at",
        "base_url",
    }
    assert payload["install_id"] == INSTALL
    assert payload["template"] == "verification"
    assert payload["to"] == "learner@example.test"
    assert payload["token"] == "token-one"
    assert payload["base_url"] == DEFAULT_PUBLIC_BASE_URL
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


PUBLIC_URL = "https://app.example.test"


def test_relay_templates_match_the_smtp_path_where_no_link_is_involved():
    templates = _relay_templates_module()
    for purpose in ("verification", "recovery"):
        assert (
            templates.render(purpose, "opaque-token")[0]
            == identity_message(purpose, "opaque-token", PUBLIC_URL)[0]
        )
    assert templates.render("already_registered", "-") == identity_message(
        "already_registered", None, PUBLIC_URL
    )


def test_relay_bodies_carry_the_links_the_smtp_path_sends():
    templates = _relay_templates_module()
    for purpose in ("verification", "recovery"):
        assert templates.render(purpose, "opaque-token", PUBLIC_URL) == identity_message(
            purpose, "opaque-token", PUBLIC_URL
        )


def test_the_client_drops_the_link_against_a_six_field_relay(stub):
    stub.refuse_base_url = True
    mail = _relay(stub)
    mail.send("learner@example.test", "verification", "token-one")

    assert len(stub.message_records) == 2
    first, second = (_payload(r) for r in stub.message_records)
    assert "base_url" in first
    assert "base_url" not in second
    assert second["nonce"] != first["nonce"], "the retry is a fresh signed request"


def test_the_client_keeps_six_fields_once_a_relay_asked_for_them(stub):
    stub.refuse_base_url = True
    mail = _relay(stub)
    mail.send("learner@example.test", "verification", "token-one")
    mail.send("learner@example.test", "recovery", "token-two")
    payloads = [_payload(r) for r in stub.message_records]
    assert "base_url" in payloads[0], "the first attempt still tries the link"
    assert all("base_url" not in payload for payload in payloads[1:]), (
        "every send after the refusal is six-field"
    )


def test_a_relay_url_selects_the_relay_with_or_without_a_token():
    relayed = PlatformSettings(
        mail_relay_url="https://relay.example.test",
        mail_relay_token=SECRET,
        smtp_host="mailpit",
    )
    assert isinstance(identity_mail_adapter(relayed), RelayIdentityMail)

    registering = PlatformSettings(
        mail_relay_url="https://relay.example.test",
        mail_relay_token=None,
        smtp_host="mailpit",
    )
    assert isinstance(identity_mail_adapter(registering), RelayIdentityMail)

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


def test_a_token_without_a_url_is_refused_at_startup():
    with pytest.raises(ValueError, match="PLATFORM_MAIL_RELAY_URL"):
        PlatformSettings(mail_relay_url=None, mail_relay_token=SECRET)


# --- first-run registration (no PLATFORM_MAIL_RELAY_TOKEN) -------------------


def test_first_send_registers_once_then_sends_with_the_stored_pair(stub, tmp_path):
    state = tmp_path / "nested" / "mail_relay_install.json"
    mail = _relay(stub, token=None, state_path=state)
    mail.send("learner@example.test", "verification", "token-one")

    assert len(stub.register_records) == 1
    assert len(stub.message_records) == 1
    registration = _payload(stub.register_records[0])
    assert set(registration) == {"install_id", "install_secret"}
    assert len(registration["install_id"]) == 26
    assert registration["install_id"].islower()
    base64.b32decode(registration["install_id"].upper() + "======")
    assert len(registration["install_secret"]) >= 32

    saved = json.loads(state.read_text(encoding="utf-8"))
    assert saved["install_id"] == registration["install_id"]
    assert saved["install_secret"] == registration["install_secret"]
    assert saved["relay_url"] == stub.url
    assert saved["created_at"] <= int(time.time())

    message = _payload(stub.message_records[0])
    assert message["install_id"] == registration["install_id"]
    expected = (
        "sha256="
        + hmac.new(
            saved["install_secret"].encode("utf-8"),
            stub.message_records[0]["body"],
            hashlib.sha256,
        ).hexdigest()
    )
    assert stub.message_records[0]["headers"]["x-relay-signature"] == expected


def test_second_send_reuses_the_stored_pair_without_registering(stub, tmp_path):
    mail = _relay(stub, token=None, state_path=tmp_path / "install.json")
    mail.send("learner@example.test", "verification", "token-one")
    mail.send("learner@example.test", "recovery", "token-two")
    assert len(stub.register_records) == 1
    assert len(stub.message_records) == 2
    ids = {_payload(record)["install_id"] for record in stub.message_records}
    assert len(ids) == 1


def test_a_401_reregisters_the_same_pair_once_and_retries(stub, tmp_path):
    state = tmp_path / "install.json"
    stub.message_statuses = [401, 202]
    mail = _relay(stub, token=None, state_path=state)
    mail.send("learner@example.test", "verification", "token-one")

    assert len(stub.message_records) == 2
    assert len(stub.register_records) == 2
    first = _payload(stub.register_records[0])
    second = _payload(stub.register_records[1])
    assert first == second
    assert _payload(stub.message_records[1])["install_id"] == first["install_id"]


def test_two_refusals_surface_service_unavailable_without_secrets(stub, tmp_path):
    stub.message_statuses = [401, 401]
    mail = _relay(stub, token=None, state_path=tmp_path / "install.json")
    with pytest.raises(PlatformError) as refused:
        mail.send("learner@example.test", "verification", "token-secret")
    assert refused.value.code == "service_unavailable"
    assert len(stub.message_records) == 2
    assert len(stub.register_records) == 2

    saved = json.loads((tmp_path / "install.json").read_text(encoding="utf-8"))
    assert saved["install_secret"] not in str(refused.value)
    assert saved["install_secret"] not in repr(refused.value)
    assert "learner@example.test" not in str(refused.value)


def test_registration_failure_sends_no_mail(stub, tmp_path):
    stub.register_status = 500
    mail = _relay(stub, token=None, state_path=tmp_path / "install.json")
    with pytest.raises(PlatformError) as refused:
        mail.send("learner@example.test", "verification", "token-one")
    assert refused.value.code == "service_unavailable"
    assert len(stub.register_records) == 1
    assert stub.message_records == []
    assert not (tmp_path / "install.json").exists()


def test_the_secret_never_appears_in_repr_or_logs(stub, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    state = tmp_path / "install.json"
    mail = _relay(stub, token=None, state_path=state)
    mail.send("learner@example.test", "verification", "token-one")
    secret = json.loads(state.read_text(encoding="utf-8"))["install_secret"]

    assert secret not in repr(mail)
    assert secret not in str(mail)
    assert secret not in "\n".join(record.getMessage() for record in caplog.records)
    assert secret not in "\n".join(str(record.args) for record in caplog.records)


def test_token_still_bypasses_registration(stub):
    mail = _relay(stub)
    mail.send("learner@example.test", "verification", "token-one")
    assert stub.register_records == []
    assert _payload(stub.message_records[0])["install_id"] == INSTALL


@pytest.mark.skipif(os.name == "nt", reason="POSIX file modes only")
def test_install_state_is_owner_only(stub, tmp_path):
    state = tmp_path / "install.json"
    mail = _relay(stub, token=None, state_path=state)
    mail.send("learner@example.test", "verification", "token-one")
    assert stat.S_IMODE(state.stat().st_mode) == 0o600
    assert stat.S_IMODE(state.parent.stat().st_mode) == 0o700


def test_two_threads_register_only_once(stub, tmp_path):
    stub.register_delay = 0.2
    mail = _relay(stub, token=None, state_path=tmp_path / "install.json")
    errors = []

    def worker():
        try:
            mail.send("learner@example.test", "verification", "token-one")
        except Exception as exc:  # pragma: no cover - only on a test failure
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=15)

    assert errors == []
    assert len(stub.register_records) == 1
    assert len(stub.message_records) == 2


def test_corrupt_install_state_is_service_unavailable_and_sends_nothing(stub, tmp_path):
    state = tmp_path / "install.json"
    state.write_text("{not json", encoding="utf-8")
    mail = _relay(stub, token=None, state_path=state)
    with pytest.raises(PlatformError) as refused:
        mail.send("learner@example.test", "verification", "token-one")
    assert refused.value.code == "service_unavailable"
    assert stub.register_records == []
    assert stub.message_records == []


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
