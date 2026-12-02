import logging

import pytest

from relay.audit import AuditLog
from relay.templates import render


def test_verification_and_recovery_templates_are_the_monolith_strings():
    for purpose in ("verification", "recovery"):
        subject, body = render(purpose, "tok-123")
        assert subject == "My Tutor OS " + purpose
        assert body == "Use this single-use token within 30 minutes:\ntok-123"


def test_a_base_url_renders_the_link_the_smtp_path_sends():
    base = "https://app.example.test"
    subject, body = render("verification", "tok-123", base)
    assert subject == "My Tutor OS verification"
    assert body == (
        "Open this link within 30 minutes to verify your email address. "
        "It works once:\nhttps://app.example.test/verify-email?token=tok-123"
    )
    subject, body = render("recovery", "tok-123", base)
    assert subject == "My Tutor OS recovery"
    assert body == (
        "To reset your password within 30 minutes, open https://app.example.test/signin"
        ', choose "Forgot password?", then "I have a recovery token", and enter this '
        "single-use token:\ntok-123"
    )


def test_already_registered_ignores_the_base_url():
    assert render("already_registered", "-", "https://app.example.test") == render(
        "already_registered", "-"
    )


def test_the_verification_link_strips_a_trailing_slash_and_quotes_like_the_monolith():
    _subject, body = render("verification", "a-b_C123", "https://app.example.test/")
    assert body.endswith("https://app.example.test/verify-email?token=a-b_C123")


def test_already_registered_template_carries_no_token():
    subject, body = render("already_registered", "tok-123")
    assert subject == "My Tutor OS: account already exists"
    assert "tok-123" not in body
    assert "sign in" in body.lower()


def test_unknown_template_is_a_programming_error():
    with pytest.raises(ValueError, match="unknown template"):
        render("course_invite", "tok")


def test_token_is_inserted_literally_and_is_not_a_format_string():
    _subject, body = render("verification", "{token} {0} %s")
    assert body.endswith("\n{token} {0} %s")


def test_audit_hash_is_stable_case_insensitive_and_salted():
    first = AuditLog("salt-one")
    second = AuditLog("salt-two")
    assert first.recipient_hash("Learner@Example.test") == first.recipient_hash(
        " learner@example.test "
    )
    assert first.recipient_hash("learner@example.test") != second.recipient_hash(
        "learner@example.test"
    )
    assert first.recipient_hash(None) == "-"


def test_audit_line_holds_only_the_documented_fields(caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    AuditLog("salt").record(
        install_id="install-a",
        template="verification",
        result="delivered",
        recipient="learner@example.test",
    )
    line = caplog.records[-1].getMessage()
    assert line.startswith("mail_relay ")
    assert "install=install-a" in line
    assert "template=verification" in line
    assert "result=delivered" in line
    assert "recipient_hash=" in line
    assert "learner@example.test" not in line


def test_audit_labels_cannot_forge_a_second_log_line(caplog):
    caplog.set_level(logging.INFO, logger="relay.audit")
    AuditLog("salt").record(
        install_id="evil\nmail_relay install=forged",
        template="bad\r\ntemplate",
        result="delivered",
    )
    line = caplog.records[-1].getMessage()
    assert len(caplog.records) == 1
    assert "\n" not in line
    assert "\r" not in line
    assert "install=forged" not in line
