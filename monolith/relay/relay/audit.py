"""Audit log lines that carry no address, token, key or message body.

Every line holds: install id, template, result and a salted hash of the
recipient. The hash lets an operator correlate refusals or bursts for one
address without storing the address itself.
"""

import hashlib
import hmac
import logging

LOGGER_NAME = "relay.audit"


def _safe_label(value: str | None, limit: int = 100) -> str:
    """Keep log labels on one line and free of control characters."""
    if not value:
        return "-"
    cleaned = "".join(
        character if character.isalnum() or character in "._:-" else "?"
        for character in str(value)
    )
    return cleaned[:limit] or "-"


class AuditLog:
    def __init__(self, salt: str, logger: logging.Logger | None = None):
        if not salt:
            raise ValueError("A log salt is required")
        self._salt = salt.encode("utf-8")
        self._logger = logger or logging.getLogger(LOGGER_NAME)

    def recipient_hash(self, address: str | None) -> str:
        if not address:
            return "-"
        normalised = address.strip().casefold().encode("utf-8")
        return hmac.new(self._salt, normalised, hashlib.sha256).hexdigest()[:16]

    def install_hash(self, install_id: str | None) -> str:
        """The same salted hash for a registration line, which holds no clear id."""
        if not install_id:
            return "-"
        return hmac.new(
            self._salt, str(install_id).encode("utf-8"), hashlib.sha256
        ).hexdigest()[:16]

    def record_registration(self, *, install_id: str | None, result: str) -> None:
        """A registration line: result plus a salted install hash, never the id."""
        self._logger.info(
            "mail_relay_register install_hash=%s result=%s",
            self.install_hash(install_id),
            _safe_label(result, limit=40),
        )

    def record(
        self,
        *,
        install_id: str | None,
        template: str | None,
        result: str,
        recipient: str | None = None,
    ) -> None:
        self._logger.info(
            "mail_relay install=%s template=%s result=%s recipient_hash=%s",
            _safe_label(install_id),
            _safe_label(template, limit=40),
            _safe_label(result, limit=40),
            self.recipient_hash(recipient),
        )
