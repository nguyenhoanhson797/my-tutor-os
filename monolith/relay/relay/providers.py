"""The provider seam: Brevo SMTP in production, a recording fake in tests.

The Brevo login and key come from the relay's own environment and are never
logged. STARTTLS is required before credentials are sent.
"""

import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
from typing import Protocol

from .config import RelaySettings


@dataclass(frozen=True)
class OutgoingMessage:
    to: str
    subject: str
    body: str


class MailProvider(Protocol):
    def send(self, message: OutgoingMessage) -> None: ...


class FakeProvider:
    """Records messages in memory. Used by tests; never reaches a network."""

    def __init__(self) -> None:
        self.messages: list[OutgoingMessage] = []

    def send(self, message: OutgoingMessage) -> None:
        self.messages.append(message)


class BrevoSmtpProvider:
    """Brevo transactional SMTP relay on 587 with STARTTLS before login."""

    def __init__(self, settings: RelaySettings):
        if not settings.brevo_key:
            raise ValueError("Brevo provider requires RELAY_BREVO_KEY")
        self.host = settings.brevo_host
        self.port = settings.brevo_port
        self.login = settings.brevo_login
        self.key = settings.brevo_key
        self.from_address = settings.brevo_from
        self.from_name = settings.brevo_from_name
        self.timeout = settings.request_timeout_seconds

    def send(self, message: OutgoingMessage) -> None:
        email = EmailMessage()
        email["From"] = formataddr((self.from_name, self.from_address))
        email["To"] = message.to
        email["Subject"] = message.subject
        email.set_content(message.body)
        context = ssl.create_default_context()
        with smtplib.SMTP(self.host, self.port, timeout=self.timeout) as connection:
            connection.ehlo()
            connection.starttls(context=context)
            connection.ehlo()
            connection.login(self.login, self.key)
            connection.send_message(email)


def build_provider(settings: RelaySettings) -> MailProvider:
    if settings.provider == "brevo":
        return BrevoSmtpProvider(settings)
    return FakeProvider()
