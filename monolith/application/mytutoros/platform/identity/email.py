import base64
from email.message import EmailMessage
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import smtplib
import ssl
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from mytutoros.platform.config import DEFAULT_PUBLIC_BASE_URL
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.links import sign_in_link, verification_link
from mytutoros.utils.secret_files import ensure_private_directory, harden_new_secret_file

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
RELAY_SIGNATURE_HEADER = "X-Relay-Signature"
DEFAULT_RELAY_INSTALL_ID = "monolith"
# already_registered carries no token; the relay schema still wants the field.
PLACEHOLDER_TOKEN = "-"
# Mirrors relay/registry.py: a generated pair must pass the relay's own checks.
RELAY_INSTALL_ID_PATTERN = re.compile(r"[A-Za-z0-9._-]{8,100}\Z")
RELAY_INSTALL_SECRET_PATTERN = re.compile(r"[A-Za-z0-9_-]{32,256}\Z")
RELAY_REGISTER_PATH = "/v1/installs/register"
INSTALL_STATE_FILENAME = "mail_relay_install.json"
SECRET_FILE_MODE = 0o600


def set_reply_to(message, reply_to):
    """Set Reply-To only when an address is configured; never invent one."""
    if reply_to and reply_to.strip():
        message["Reply-To"] = reply_to.strip()


def identity_message(purpose, token, public_base_url):
    """Subject and body for an identity mail. Only verification and recovery carry a token."""
    if purpose == "already_registered":
        return (
            "My Tutor OS: account already exists",
            "An account already exists for this address. Sign in, or use password "
            "recovery if you forgot your password. No action is needed otherwise.",
        )
    if purpose == "verification":
        return (
            "My Tutor OS verification",
            "Open this link within 30 minutes to verify your email address. "
            "It works once:\n" + verification_link(public_base_url, token),
        )
    # Recovery has no link that carries the token: the web app takes it in a form on the sign-in
    # page. The mail gives that page and the token, with the steps to use them.
    return (
        "My Tutor OS " + purpose,
        "To reset your password within 30 minutes, open "
        + sign_in_link(public_base_url)
        + ', choose "Forgot password?", then "I have a recovery token", and enter this '
        "single-use token:\n" + token,
    )


class LocalMailSink:
    """Explicit loopback SMTP sink. No implicit real delivery."""

    def __init__(
        self,
        host="127.0.0.1",
        port=1025,
        public_base_url=DEFAULT_PUBLIC_BASE_URL,
        reply_to=None,
    ):
        if host not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("Local mail sink must use loopback")
        self.host, self.port = host, port
        self.public_base_url, self.reply_to = public_base_url, reply_to

    def send(self, address, purpose, token):
        subject, body = identity_message(purpose, token, self.public_base_url)
        message = EmailMessage()
        message["From"] = "no-reply@localhost"
        message["To"] = address
        set_reply_to(message, self.reply_to)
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
        set_reply_to(message, self.settings.smtp_reply_to)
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
        self.public_base_url = settings.public_base_url

    def send(self, address, purpose, token):
        self.sender.send(address, *identity_message(purpose, token, self.public_base_url))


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


def default_relay_install_state_path():
    """Follow the app's data-dir convention: ``<runtime>/data/user``."""
    # Imported lazily: the path service is heavy and this module is imported by
    # the platform app before any storage is touched.
    from mytutoros.services.path_service import PathService

    return PathService.get_instance().user_data_dir / INSTALL_STATE_FILENAME


def write_private_json(path, payload):
    """Atomically write owner-only JSON: temp file, fsync, replace, mode 0600."""
    path = Path(path)
    ensure_private_directory(path.parent, strict=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=".mail-relay-", suffix=".tmp")
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            # Owner-only protected DACL before the first secret byte (audit #69).
            harden_new_secret_file(temporary)
            json.dump(payload, handle, sort_keys=True)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, SECRET_FILE_MODE)
        os.replace(temporary, path)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


class RelayIdentityMail:
    """Identity mail through the signed HTTPS relay. The install secret never leaves here.

    With ``PLATFORM_MAIL_RELAY_TOKEN`` the install id and secret are static.
    Without it the first send registers this install once, stores the pair in
    ``PLATFORM_MAIL_RELAY_INSTALL_STATE`` and reuses it for every later send.
    ``PLATFORM_MAIL_RELAY_INSTALL_ID`` is only used with a token; a registered
    install always uses the generated id.
    """

    def __init__(self, settings):
        url = settings.mail_relay_url
        if not url:
            raise ValueError("PLATFORM_MAIL_RELAY_URL is required")
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme != "https" and parsed.hostname not in LOOPBACK_HOSTS:
            raise ValueError("Mail relay must use HTTPS except on loopback")
        base = url.rstrip("/")
        if base.endswith("/v1/messages"):
            base = base[: -len("/v1/messages")]
        self.base_url = base
        self.endpoint = base + "/v1/messages"
        self.registration_endpoint = base + RELAY_REGISTER_PATH
        self.timeout = settings.mail_relay_timeout_seconds
        self.public_base_url = settings.public_base_url
        # An older relay knows six fields only; remembered per process after the
        # first refusal so the link is dropped for the rest of this run.
        self._omit_base_url = False
        self._lock = threading.Lock()
        self._static = bool(settings.mail_relay_token)
        if self._static:
            self.install_id = settings.mail_relay_install_id or DEFAULT_RELAY_INSTALL_ID
            self._state_path = None
            self._credentials = (self.install_id, settings.mail_relay_token)
        else:
            self.install_id = None
            configured = settings.mail_relay_install_state
            self._state_path = (
                Path(configured) if configured else default_relay_install_state_path()
            )
            self._credentials = None

    def send(self, address, purpose, token):
        install_id, secret = self._credentials_for_send()
        status = self._post_message(install_id, secret, address, purpose, token)
        if status == 400 and not self._omit_base_url:
            # An older relay knows six fields only: drop the link, remember, retry once.
            self._omit_base_url = True
            status = self._post_message(install_id, secret, address, purpose, token)
        if status in (200, 202):
            return
        if status == 401 and not self._static:
            # The relay forgot this install (its state file was wiped or it was
            # restarted with a fresh one): register the same pair once, retry
            # once. A second refusal is final.
            install_id, secret = self._reregister(install_id, secret)
            status = self._post_message(install_id, secret, address, purpose, token)
            if status in (200, 202):
                return
        raise PlatformError("service_unavailable", "Mail relay refused the message")

    def _credentials_for_send(self):
        with self._lock:
            if self._credentials is not None:
                return self._credentials
            stored = self._load_state()
            if stored is None:
                stored = self._register_new()
            self._credentials = stored
            return stored

    def _register_new(self):
        # 16 random bytes as lowercase base32: 26 characters the relay accepts.
        install_id = base64.b32encode(os.urandom(16)).decode("ascii").lower().rstrip("=")
        secret = secrets.token_urlsafe(32)
        self._register(install_id, secret)
        self._persist_state(install_id, secret)
        return install_id, secret

    def _reregister(self, install_id, secret):
        with self._lock:
            self._register(install_id, secret)
        return install_id, secret

    def _register(self, install_id, secret):
        body = json.dumps(
            {"install_id": install_id, "install_secret": secret},
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        request = urllib.request.Request(
            self.registration_endpoint,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "User-Agent": "MyTutorOS-mail-relay/1.0",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                status = response.status
        except urllib.error.HTTPError as exc:
            raise PlatformError(
                "service_unavailable", "Mail relay registration was refused"
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise PlatformError("service_unavailable", "Mail relay is unreachable") from exc
        if status not in (200, 201):
            raise PlatformError("service_unavailable", "Mail relay registration was refused")

    def _post_message(self, install_id, secret, address, purpose, token):
        payload = {
            "install_id": install_id,
            "template": purpose,
            "to": address,
            "token": token or PLACEHOLDER_TOKEN,
            "nonce": secrets.token_urlsafe(24),
            "issued_at": int(time.time()),
        }
        if not self._omit_base_url:
            # Where this install's own web app lives, so the relay can render
            # the same link the SMTP path renders. Signed like every field.
            payload["base_url"] = self.public_base_url
        body = relay_canonical_body(payload)
        request = urllib.request.Request(
            self.endpoint,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "User-Agent": "MyTutorOS-mail-relay/1.0",
                RELAY_SIGNATURE_HEADER: relay_signature(body, secret),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return response.status
        except urllib.error.HTTPError as exc:
            return exc.code
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise PlatformError("service_unavailable", "Mail relay is unreachable") from exc

    def _load_state(self):
        if self._state_path is None:
            return None
        try:
            raw = self._state_path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None
        except OSError as exc:
            raise PlatformError(
                "service_unavailable", "Mail relay install state is unreadable"
            ) from exc
        try:
            data = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as exc:
            raise PlatformError(
                "service_unavailable", "Mail relay install state is corrupt"
            ) from exc
        if not isinstance(data, dict):
            raise PlatformError("service_unavailable", "Mail relay install state is corrupt")
        install_id = data.get("install_id")
        secret = data.get("install_secret")
        if (
            not isinstance(install_id, str)
            or not RELAY_INSTALL_ID_PATTERN.match(install_id)
            or not isinstance(secret, str)
            or not RELAY_INSTALL_SECRET_PATTERN.match(secret)
        ):
            raise PlatformError("service_unavailable", "Mail relay install state is corrupt")
        return install_id, secret

    def _persist_state(self, install_id, secret):
        payload = {
            "install_id": install_id,
            "install_secret": secret,
            "relay_url": self.base_url,
            "created_at": int(time.time()),
        }
        try:
            write_private_json(self._state_path, payload)
        except OSError as exc:
            raise PlatformError(
                "service_unavailable", "Mail relay install state could not be saved"
            ) from exc


def identity_mail_adapter(settings):
    """Relay when a relay URL is configured, otherwise the unchanged SMTP or loopback adapter."""
    if settings.mail_relay_url:
        return RelayIdentityMail(settings)
    if not settings.smtp_host:
        raise PlatformError("service_unavailable", "No mail transport is configured")
    if settings.smtp_host in LOOPBACK_HOSTS:
        return LocalMailSink(
            settings.smtp_host,
            settings.smtp_port,
            public_base_url=settings.public_base_url,
            reply_to=settings.smtp_reply_to,
        )
    return SmtpIdentityMail(settings)
