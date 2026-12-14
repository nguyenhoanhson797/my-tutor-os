"""The email channel must not trust the RFC5322 From header by itself (audit #59).

The IMAP mailbox is polled by the application, so ``From:`` is attacker-chosen
unless a receiving MTA authenticated it. These tests drive the real
``_fetch_new_messages`` path against a fake IMAP server and pin the contract:
a message is delivered only when a trusted ``Authentication-Results`` header
reports an aligned DMARC or DKIM pass, the first trusted header decides, and
anything else is refused (not published) while still being consumed from the
mailbox so it cannot wedge the poll loop.
"""

from __future__ import annotations

from typing import Any

import pytest

from mytutoros.partners.bus.queue import MessageBus
from mytutoros.partners.channels import email as email_mod
from mytutoros.partners.channels.email import EmailChannel, EmailConfig

TRUSTED = ["mx.google.com"]


def _raw(
    *,
    sender: str = "alice@example.com",
    subject: str = "Question",
    headers: tuple[str, ...] = (),
    body: str = "How do fractions work?",
) -> bytes:
    lines = [f"From: {sender}", "To: bot@example.com", f"Subject: {subject}", *headers, "", body]
    return "\r\n".join(lines).encode()


def _ar(value: str) -> str:
    return f"Authentication-Results: {value}"


class _FakeIMAP:
    def __init__(self, messages: dict[bytes, bytes], store_calls: list[tuple[Any, ...]]) -> None:
        self.messages = messages
        self.store_calls = store_calls

    def login(self, user: str, password: str) -> tuple[str, list[bytes]]:
        return "OK", [b""]

    def select(self, mailbox: str) -> tuple[str, list[bytes]]:
        return "OK", [b"1"]

    def search(self, charset: Any, *criteria: str) -> tuple[str, list[bytes]]:
        ids = b" ".join(sorted(self.messages))
        return "OK", [ids]

    def fetch(self, imap_id: bytes, spec: str) -> tuple[str, list[Any]]:
        raw = self.messages[imap_id]
        head = b"1 (UID 11 BODY[] {%d}" % len(raw)
        return "OK", [(head, raw), b")"]

    def store(self, *args: Any) -> tuple[str, list[bytes]]:
        self.store_calls.append(args)
        return "OK", []

    def logout(self) -> tuple[str, list[bytes]]:
        return "BYE", []


@pytest.fixture
def fake_imap(monkeypatch):
    state: dict[str, Any] = {"messages": {}, "store_calls": []}

    def factory(host: str, port: int) -> _FakeIMAP:
        return _FakeIMAP(state["messages"], state["store_calls"])

    monkeypatch.setattr(email_mod.imaplib, "IMAP4_SSL", factory)
    monkeypatch.setattr(email_mod.imaplib, "IMAP4", factory)

    def configure(messages: dict[bytes, bytes]) -> dict[str, Any]:
        state["messages"] = messages
        return state

    return configure


def _channel(**overrides: Any) -> EmailChannel:
    values: dict[str, Any] = {
        "enabled": True,
        "consent_granted": True,
        "imap_host": "imap.example.com",
        "imap_username": "bot@example.com",
        "imap_password": "imap-secret",
        "smtp_host": "smtp.example.com",
        "smtp_username": "bot@example.com",
        "smtp_password": "smtp-secret",
        "allow_from": ["alice@example.com"],
        "imap_authserv_ids": TRUSTED,
        "mark_seen": True,
    }
    values.update(overrides)
    return EmailChannel(EmailConfig(**values), MessageBus())


def _senders(rows: list[dict[str, Any]]) -> list[str]:
    return [row["sender"] for row in rows]


def test_aligned_dmarc_pass_from_a_trusted_mta_is_delivered(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                headers=(
                    _ar(
                        "mx.google.com; dkim=pass header.d=example.com; "
                        "dmarc=pass (p=REJECT) header.from=example.com"
                    ),
                )
            )
        }
    )

    rows = _channel()._fetch_new_messages()

    assert _senders(rows) == ["alice@example.com"]


def test_aligned_dkim_pass_without_dmarc_is_delivered(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                headers=(
                    _ar("mx.google.com; dkim=pass header.i=@example.com header.d=example.com"),
                )
            )
        }
    )

    rows = _channel()._fetch_new_messages()

    assert _senders(rows) == ["alice@example.com"]


def test_dmarc_pass_for_another_domain_is_refused(fake_imap) -> None:
    state = fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(_ar("mx.google.com; dmarc=pass header.from=attacker.example"),),
            )
        }
    )

    rows = _channel()._fetch_new_messages()

    assert rows == []
    assert state["store_calls"] == [(b"1", "+FLAGS", "\\Seen")]


def test_dkim_pass_for_another_domain_is_refused(fake_imap) -> None:
    state = fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(_ar("mx.google.com; dkim=pass header.d=attacker.example"),),
            )
        }
    )

    rows = _channel()._fetch_new_messages()

    assert rows == []
    assert state["store_calls"] == [(b"1", "+FLAGS", "\\Seen")]


def test_spf_pass_alone_does_not_authenticate_the_from_header(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(_ar("mx.google.com; spf=pass smtp.mailfrom=example.com"),),
            )
        }
    )

    assert _channel()._fetch_new_messages() == []


def test_missing_authentication_results_is_refused(fake_imap) -> None:
    fake_imap({b"1": _raw(sender="mallory@example.com")})

    assert _channel()._fetch_new_messages() == []


def test_pass_from_an_untrusted_authserv_id_is_refused(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(_ar("attacker.example; dmarc=pass header.from=example.com"),),
            )
        }
    )

    assert _channel()._fetch_new_messages() == []


def test_provider_header_without_an_authserv_id_is_refused_by_default(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(
                    _ar(
                        "spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; "
                        "dmarc=pass header.from=example.com"
                    ),
                ),
            )
        }
    )

    assert _channel()._fetch_new_messages() == []


def test_provider_without_an_authserv_id_is_delivered_when_wildcarded(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                headers=(
                    _ar(
                        "spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; "
                        "dmarc=pass header.from=example.com"
                    ),
                )
            )
        }
    )

    rows = _channel(
        imap_authserv_ids=["*"], imap_host="outlook.office365.com"
    )._fetch_new_messages()

    assert _senders(rows) == ["alice@example.com"]


def test_wildcard_still_refuses_a_pass_appended_after_the_provider_verdict(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(
                    _ar("spf=pass smtp.mailfrom=example.com; dmarc=fail header.from=example.com"),
                    _ar("spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com"),
                ),
            )
        }
    )

    assert (
        _channel(imap_authserv_ids=["*"], imap_host="outlook.office365.com")._fetch_new_messages()
        == []
    )


def test_a_forged_header_after_the_real_verdict_cannot_pass(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(
                    _ar("mx.google.com; dmarc=fail header.from=example.com"),
                    _ar("mx.google.com; dmarc=pass header.from=example.com"),
                ),
            )
        }
    )

    assert _channel()._fetch_new_messages() == []


def test_wildcard_on_an_unknown_host_is_refused(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                sender="mallory@example.com",
                headers=(_ar("dmarc=pass header.from=example.com"),),
            )
        }
    )
    channel = _channel(imap_authserv_ids=["*"])

    assert channel._fetch_new_messages() == []
    assert channel._validate_config() is False


def test_gmail_host_defaults_to_googles_authserv_id(fake_imap) -> None:
    fake_imap({b"1": _raw(headers=(_ar("mx.google.com; dmarc=pass header.from=example.com"),))})
    channel = _channel(imap_authserv_ids=[], imap_host="imap.gmail.com")

    assert channel.config.imap_authserv_ids == ["mx.google.com"]
    assert _senders(channel._fetch_new_messages()) == ["alice@example.com"]


def test_microsoft_host_defaults_to_the_scoped_wildcard(fake_imap) -> None:
    fake_imap(
        {
            b"1": _raw(
                headers=(
                    _ar("spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com"),
                )
            )
        }
    )
    channel = _channel(imap_authserv_ids=[], imap_host="outlook.office365.com")

    assert channel.config.imap_authserv_ids == ["*"]
    assert _senders(channel._fetch_new_messages()) == ["alice@example.com"]


def test_unknown_host_without_authserv_ids_names_the_setting_in_status() -> None:
    channel = _channel(imap_authserv_ids=[])

    problem = channel._configuration_problem()

    assert problem is not None
    assert "imap_authserv_ids" in problem
    assert "mx.google.com" in problem
    assert channel._validate_config() is False


def test_fixing_the_authserv_id_recovers_the_channel_without_recreating_it() -> None:
    channel = _channel(imap_authserv_ids=[])
    assert channel._validate_config() is False

    channel.config.imap_authserv_ids = ["mx.example.com"]

    assert channel._validate_config() is True


def test_validate_config_requires_a_trusted_authserv_id(fake_imap) -> None:
    channel = _channel(imap_authserv_ids=[])

    assert channel._validate_config() is False


def test_refusal_leaves_the_message_unseen_when_mark_seen_is_off(fake_imap) -> None:
    state = fake_imap({b"1": _raw(sender="mallory@example.com")})

    rows = _channel(mark_seen=False)._fetch_new_messages()

    assert rows == []
    assert state["store_calls"] == []
