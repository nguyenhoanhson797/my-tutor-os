from email.message import EmailMessage
import hashlib
import hmac
import json
import secrets
import smtplib
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request

from mytutoros.platform.errors import PlatformError

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
RELAY_SIGNATURE_HEADER = "X-Relay-Signature"
DEFAULT_RELAY_INSTALL_ID = "monolith"
# already_registered carries no token; the relay schema still wants the field.
PLACEHOLDER_TOKEN = "-"


def identity_message(purpose, token):
    """Subject and body for an identity mail. Only verification and recovery carry a token."""
    if purpose == "already_registered":
        return (
            "My Tutor OS: account already exists",
            "An account already exists for this address. Sign in, or use password "
            "recovery if you forgot your password. No action is needed otherwise.",
        )
    return (
        "My Tutor OS " + purpose,
        "Use this single-use token within 30 minutes:\n" + token,
    )


class LocalMailSink:
    """Explicit loopback SMTP sink. No implicit real delivery."""

    def __init__(self, host="127.0.0.1", port=1025):
        if host not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("Local mail sink must use loopback")
        self.host, self.port = host, port

    def send(self, address, purpose, token):
        subject, body = identity_message(purpose, token)
        message = EmailMessage()
        message["From"] = "no-reply@localhost"
        message["To"] = address
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP(self.host, self.port, timeout=5) as connection:
            connection.send_message(message)


class SmtpMailSender:
    """Configured SMTP provider. Credentials are sent only after STARTTLS succeeds."""

    def __init__(self, settings):
        self.settings = settings

    def send(self, recipient, subject, body):
        if not self.settings.smtp_host:
            raise PlatformError("service_unavailable", "SMTP is not configured")
        message = EmailMessage()
        message["From"] = self.settings.smtp_from
        message["To"] = recipient
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP(
            self.settings.smtp_host, self.settings.smtp_port, timeout=10
        ) as connection:
            if self.settings.smtp_host not in LOOPBACK_HOSTS:
                # Remote mail is never sent in plaintext, with or without credentials.
                try:
                    connection.starttls(context=ssl.create_default_context())
                except smtplib.SMTPNotSupportedError as exc:
                    raise PlatformError(
                        "service_unavailable", "SMTP server must offer STARTTLS"
                    ) from exc
            if self.settings.smtp_username:
                connection.login(self.settings.smtp_username, self.settings.smtp_password or "")
            connection.send_message(message)


class SmtpIdentityMail:
    """Verification and recovery mail through the configured SMTP provider."""

    def __init__(self, settings):
        self.sender = SmtpMailSender(settings)

    def send(self, address, purpose, token):
        self.sender.send(address, *identity_message(purpose, token))


def relay_canonical_body(payload):
    """The exact bytes the relay signs: sorted keys, compact JSON, UTF-8."""
    return json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def relay_signature(body, secret):
    digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    return "sha256=" + digest


class RelayIdentityMail:
    """Identity mail through the signed HTTPS relay. The install secret never leaves here."""

    def __init__(self, settings):
        if not settings.mail_relay_url or not settings.mail_relay_token:
            raise ValueError("Mail relay URL and token are both required")
        parsed = urllib.parse.urlparse(settings.mail_relay_url)
        if parsed.scheme != "https" and parsed.hostname not in LOOPBACK_HOSTS:
            raise ValueError("Mail relay must use HTTPS except on loopback")
        base = settings.mail_relay_url.rstrip("/")
        self.endpoint = base if base.endswith("/v1/messages") else base + "/v1/messages"
        self.install_id = settings.mail_relay_install_id or DEFAULT_RELAY_INSTALL_ID
        self.secret = settings.mail_relay_token
        self.timeout = settings.mail_relay_timeout_seconds

    def send(self, address, purpose, token):
        payload = {
            "install_id": self.install_id,
            "template": purpose,
            "to": address,
            "token": token or PLACEHOLDER_TOKEN,
            "nonce": secrets.token_urlsafe(24),
            "issued_at": int(time.time()),
        }
        body = relay_canonical_body(payload)
        request = urllib.request.Request(
            self.endpoint,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "User-Agent": "MyTutorOS-mail-relay/1.0",
                RELAY_SIGNATURE_HEADER: relay_signature(body, self.secret),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                status = response.status
        except urllib.error.HTTPError as exc:
            raise PlatformError("service_unavailable", "Mail relay refused the message") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise PlatformError("service_unavailable", "Mail relay is unreachable") from exc
        if status not in (200, 202):
            raise PlatformError("service_unavailable", "Mail relay refused the message")


def identity_mail_adapter(settings):
    """Relay when configured, otherwise the unchanged SMTP or loopback adapter."""
    if settings.mail_relay_url and settings.mail_relay_token:
        return RelayIdentityMail(settings)
    if not settings.smtp_host:
        raise PlatformError("service_unavailable", "No mail transport is configured")
    if settings.smtp_host in LOOPBACK_HOSTS:
        return LocalMailSink(settings.smtp_host, settings.smtp_port)
    return SmtpIdentityMail(settings)
