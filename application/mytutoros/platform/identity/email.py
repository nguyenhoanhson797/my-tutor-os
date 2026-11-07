from email.message import EmailMessage
import smtplib
import ssl

from mytutoros.platform.errors import PlatformError

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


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
