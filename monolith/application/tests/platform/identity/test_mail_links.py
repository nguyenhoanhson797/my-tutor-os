"""Identity mail must carry a link the web app can open, and say where replies go."""

from email.message import EmailMessage
from pathlib import Path
import re

from mytutoros.platform.config import DEFAULT_PUBLIC_BASE_URL, PlatformSettings
from mytutoros.platform.identity import email as email_module
from mytutoros.platform.identity.email import (
    LocalMailSink,
    SmtpIdentityMail,
    SmtpMailSender,
    identity_mail_adapter,
    identity_message,
)
from mytutoros.platform.identity.links import (
    SIGN_IN_PATH,
    VERIFY_EMAIL_PATH,
    VERIFY_EMAIL_TOKEN_PARAM,
    verification_link,
)

WEB = Path(__file__).resolve().parents[3] / "web"
BASE = "https://app.example.test"


def test_verification_mail_body_is_the_exact_link_text():
    subject, body = identity_message("verification", "abc_DEF-123", BASE)
    assert subject == "My Tutor OS verification"
    assert body == (
        "Open this link within 30 minutes to verify your email address. It works once:\n"
        "https://app.example.test/verify-email?token=abc_DEF-123"
    )


def test_the_token_is_url_encoded_and_the_base_trailing_slash_is_dropped():
    link = verification_link(" https://app.example.test/ ", "a b&c=d/e+f?g#h%i")
    assert link == "https://app.example.test/verify-email?token=a%20b%26c%3Dd%2Fe%2Bf%3Fg%23h%25i"


def test_the_default_public_base_url_builds_the_documented_shape(monkeypatch):
    monkeypatch.delenv("PLATFORM_PUBLIC_BASE_URL", raising=False)
    settings = PlatformSettings()
    assert settings.public_base_url == DEFAULT_PUBLIC_BASE_URL == "http://localhost:3000"
    assert verification_link(settings.public_base_url, "t") == (
        "http://localhost:3000/verify-email?token=t"
    )


def test_recovery_mail_names_the_sign_in_page_and_carries_the_token_unmodified():
    subject, body = identity_message("recovery", "abc_DEF-123", BASE)
    assert subject == "My Tutor OS recovery"
    assert body == (
        "To reset your password within 30 minutes, open https://app.example.test/signin, "
        'choose "Forgot password?", then "I have a recovery token", and enter this '
        "single-use token:\nabc_DEF-123"
    )


def test_already_registered_mail_has_no_link_or_token():
    _, body = identity_message("already_registered", None, BASE)
    assert "http" not in body


def test_the_backend_paths_match_what_the_web_app_serves():
    proxy = (WEB / "lib" / "proxy-policy.ts").read_text(encoding="utf-8")
    # Verification: the route exists, is public, and its page reads the token from the same param.
    assert VERIFY_EMAIL_PATH == "/verify-email"
    assert (WEB / "app" / "(product)" / "verify-email" / "page.tsx").is_file()
    assert f'"{VERIFY_EMAIL_PATH}"' in proxy
    page = (WEB / "features" / "platform" / "identity" / "VerifyEmailPage.tsx").read_text(
        encoding="utf-8"
    )
    assert f'.get("{VERIFY_EMAIL_TOKEN_PARAM}")' in page
    # Recovery: the page is the sign-in route, which hosts the reset form the mail describes.
    assert SIGN_IN_PATH == "/signin"
    assert (WEB / "app" / "(product)" / "signin" / "page.tsx").is_file()
    assert f'"{SIGN_IN_PATH}"' in proxy
    auth = (WEB / "features" / "platform" / "identity" / "AuthPage.tsx").read_text(encoding="utf-8")
    for label in ("Forgot password?", "I have a recovery token"):
        assert f't("{label}")' in auth


def test_no_other_module_hardcodes_the_verification_path():
    root = Path(email_module.__file__).resolve().parents[2]
    offenders = [
        str(path.relative_to(root))
        for path in root.rglob("*.py")
        if path.name != "links.py" and re.search(r"/verify-email\b", path.read_text("utf-8"))
    ]
    assert offenders == []


class _FakeSMTP:
    sent = []

    def __init__(self, host, port, timeout=None):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        pass

    def login(self, user, password):
        pass

    def send_message(self, message):
        _FakeSMTP.sent.append(message)


def _fake_smtp(monkeypatch):
    _FakeSMTP.sent = []
    monkeypatch.setattr(email_module.smtplib, "SMTP", _FakeSMTP)


def _send_through(monkeypatch, settings):
    _fake_smtp(monkeypatch)
    SmtpIdentityMail(settings).send("learner@example.test", "verification", "tok")
    return _FakeSMTP.sent[0]


def test_reply_to_is_absent_when_unset_and_present_when_set(monkeypatch):
    base = {
        "smtp_host": "smtp.example.test",
        "smtp_from": "no-reply@example.test",
        "public_base_url": BASE,
    }
    assert "Reply-To" not in _send_through(
        monkeypatch, PlatformSettings(**base, smtp_reply_to=None)
    )
    assert "Reply-To" not in _send_through(
        monkeypatch, PlatformSettings(**base, smtp_reply_to="  ")
    )
    configured = _send_through(
        monkeypatch, PlatformSettings(**base, smtp_reply_to="help@example.test")
    )
    assert configured["Reply-To"] == "help@example.test"
    assert configured["From"] == "no-reply@example.test"
    assert "https://app.example.test/verify-email?token=tok" in configured.get_content()


def test_the_invite_sender_shares_the_reply_to_rule(monkeypatch):
    _fake_smtp(monkeypatch)
    settings = PlatformSettings(smtp_host="smtp.example.test", smtp_reply_to="help@example.test")
    SmtpMailSender(settings).send("learner@example.test", "Invite", "Body")
    assert _FakeSMTP.sent[0]["Reply-To"] == "help@example.test"


def test_the_loopback_sink_builds_the_same_link_and_honors_reply_to(monkeypatch):
    _fake_smtp(monkeypatch)
    sink = identity_mail_adapter(
        PlatformSettings(
            smtp_host="127.0.0.1", public_base_url="http://localhost:3000", smtp_reply_to=None
        )
    )
    assert isinstance(sink, LocalMailSink)
    sink.send("learner@example.test", "verification", "tok")
    message = _FakeSMTP.sent[0]
    assert isinstance(message, EmailMessage)
    assert "Reply-To" not in message
    assert "http://localhost:3000/verify-email?token=tok" in message.get_content()
    LocalMailSink(reply_to="help@example.test").send("learner@example.test", "recovery", "tok")
    assert _FakeSMTP.sent[1]["Reply-To"] == "help@example.test"


def test_the_reply_to_setting_reads_its_env_var(monkeypatch):
    monkeypatch.delenv("PLATFORM_SMTP_REPLY_TO", raising=False)
    assert PlatformSettings().smtp_reply_to is None
    monkeypatch.setenv("PLATFORM_SMTP_REPLY_TO", "")
    assert PlatformSettings().smtp_reply_to is None
    monkeypatch.setenv("PLATFORM_SMTP_REPLY_TO", "help@example.test")
    assert PlatformSettings().smtp_reply_to == "help@example.test"
