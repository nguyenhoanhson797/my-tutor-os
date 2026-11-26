"""Relay configuration, read from the environment only.

Secret values are never printed: errors name the variable, never its value.
"""

import json
import os
import secrets
from collections.abc import Mapping
from dataclasses import dataclass, field

PROVIDERS = ("brevo", "fake")


class ConfigError(RuntimeError):
    """The relay cannot start with this configuration. It must fail closed."""


def _bool(environ: Mapping[str, str], name: str, default: bool) -> bool:
    raw = (environ.get(name) or "").strip().lower()
    if not raw:
        return default
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be true or false")


def _int(environ: Mapping[str, str], name: str, default: int) -> int:
    raw = (environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer") from exc
    if value <= 0:
        raise ConfigError(f"{name} must be greater than zero")
    return value


@dataclass(frozen=True)
class RelaySettings:
    # install id -> per-install HMAC secret. Both sides must hold the same value.
    installs: dict[str, str] = field(repr=False)
    provider: str = "brevo"
    brevo_host: str = "smtp-relay.brevo.com"
    brevo_port: int = 587
    brevo_login: str = field(default="", repr=False)
    brevo_key: str = field(default="", repr=False)
    brevo_from: str = ""
    brevo_from_name: str = "My Tutor OS"
    # Salt for the recipient hash in logs. Set it once per deployment so hashes
    # stay comparable across restarts; an unset value gets an ephemeral salt.
    log_salt: str = field(default="", repr=False)
    max_body_bytes: int = 4096
    clock_skew_seconds: int = 300
    nonce_ttl_seconds: int = 600
    install_hourly: int = 5
    install_daily: int = 20
    recipient_hourly: int = 3
    ip_hourly: int = 20
    # Ceiling over every install together. The default stays under the Brevo
    # Free allowance of 300 messages a day, so one relay cannot drain the plan.
    global_hourly: int = 100
    global_daily: int = 250
    # First-run self-registration. Both names are set, or neither: with neither
    # the relay only accepts the static RELAY_INSTALLS list.
    state_path: str = ""
    registry_key: str = field(default="", repr=False)
    registration_per_ip_daily: int = 3
    registration_per_ip_monthly: int = 10
    registration_gap_seconds: int = 60
    registration_global_daily: int = 50
    registry_max_installs: int = 1000
    # A revoked install answers exactly like an unknown one on every path.
    revoked_installs: frozenset[str] = frozenset()
    request_timeout_seconds: int = 15
    # Only enable behind a proxy that overwrites X-Forwarded-For. With it off,
    # every request behind a PaaS proxy shares one per-IP bucket.
    trust_proxy: bool = False

    @property
    def registration_enabled(self) -> bool:
        return bool(self.state_path)

    def __post_init__(self) -> None:
        if self.provider not in PROVIDERS:
            raise ConfigError(f"RELAY_PROVIDER must be one of {', '.join(PROVIDERS)}")
        if self.state_path and not self.registry_key:
            raise ConfigError(
                "RELAY_REGISTRY_KEY is required when RELAY_STATE_PATH is set"
            )
        if self.registry_key and not self.state_path:
            raise ConfigError(
                "RELAY_STATE_PATH is required when RELAY_REGISTRY_KEY is set"
            )
        if self.registry_key and len(self.registry_key) < 16:
            raise ConfigError("RELAY_REGISTRY_KEY must be at least 16 characters")
        if not self.installs and not self.state_path:
            # A relay with neither a static install nor registration accepts
            # nothing, so refuse to start instead of serving a dead service.
            raise ConfigError(
                "RELAY_INSTALLS must name at least one install unless "
                "RELAY_STATE_PATH enables registration"
            )
        for install_id, secret in self.installs.items():
            if not install_id or len(install_id) > 100:
                raise ConfigError("RELAY_INSTALLS contains an invalid install id")
            if not isinstance(secret, str) or len(secret) < 16:
                raise ConfigError(
                    f"RELAY_INSTALLS secret for {install_id!r} must be at least 16 characters"
                )
        if self.provider == "brevo":
            # Fail closed: a relay that cannot authenticate to Brevo must not
            # accept messages and pretend they were sent.
            missing = [
                name
                for name, value in (
                    ("RELAY_BREVO_KEY", self.brevo_key),
                    ("RELAY_BREVO_LOGIN", self.brevo_login),
                    ("RELAY_BREVO_FROM", self.brevo_from),
                )
                if not value
            ]
            if missing:
                raise ConfigError(
                    "provider brevo requires "
                    + ", ".join(missing)
                    + " (set from relay env only)"
                )
        if self.max_body_bytes > 64 * 1024:
            raise ConfigError("RELAY_MAX_BODY_BYTES may not exceed 65536")


def load_settings(environ: Mapping[str, str] | None = None) -> RelaySettings:
    """Build settings from env. Raises ConfigError rather than starting half-configured."""
    environ = os.environ if environ is None else environ
    raw_installs = (environ.get("RELAY_INSTALLS") or "").strip()
    parsed: dict = {}
    if raw_installs:
        # A public relay may run with registration only and no static install;
        # RelaySettings refuses a relay with neither.
        try:
            parsed = json.loads(raw_installs)
        except json.JSONDecodeError as exc:
            raise ConfigError("RELAY_INSTALLS must be a JSON object") from exc
        if not isinstance(parsed, dict):
            raise ConfigError("RELAY_INSTALLS must be a JSON object")

    provider = (environ.get("RELAY_PROVIDER") or "brevo").strip().lower()
    brevo_key = environ.get("RELAY_BREVO_KEY") or ""
    if provider == "brevo" and not brevo_key:
        # Name the problem without echoing anything else.
        raise ConfigError("RELAY_BREVO_KEY is required when RELAY_PROVIDER=brevo")
    log_salt = environ.get("RELAY_LOG_SALT") or secrets.token_hex(16)

    revoked = frozenset(
        item.strip()
        for item in (environ.get("RELAY_REVOKED_INSTALLS") or "").split(",")
        if item.strip()
    )

    return RelaySettings(
        installs=parsed,
        provider=provider,
        brevo_host=(environ.get("RELAY_BREVO_HOST") or "smtp-relay.brevo.com").strip(),
        brevo_port=_int(environ, "RELAY_BREVO_PORT", 587),
        brevo_login=(environ.get("RELAY_BREVO_LOGIN") or "").strip(),
        brevo_key=brevo_key,
        brevo_from=(environ.get("RELAY_BREVO_FROM") or "").strip(),
        brevo_from_name=(environ.get("RELAY_BREVO_FROM_NAME") or "My Tutor OS").strip(),
        log_salt=log_salt,
        max_body_bytes=_int(environ, "RELAY_MAX_BODY_BYTES", 4096),
        clock_skew_seconds=_int(environ, "RELAY_CLOCK_SKEW_SECONDS", 300),
        nonce_ttl_seconds=_int(environ, "RELAY_NONCE_TTL_SECONDS", 600),
        install_hourly=_int(environ, "RELAY_INSTALL_HOURLY", 5),
        install_daily=_int(environ, "RELAY_INSTALL_DAILY", 20),
        recipient_hourly=_int(environ, "RELAY_RECIPIENT_HOURLY", 3),
        ip_hourly=_int(environ, "RELAY_IP_HOURLY", 20),
        global_hourly=_int(environ, "RELAY_GLOBAL_HOURLY", 100),
        global_daily=_int(environ, "RELAY_GLOBAL_DAILY", 250),
        state_path=(environ.get("RELAY_STATE_PATH") or "").strip(),
        registry_key=(environ.get("RELAY_REGISTRY_KEY") or "").strip(),
        registration_per_ip_daily=_int(environ, "RELAY_REGISTRATION_PER_IP_DAILY", 3),
        registration_per_ip_monthly=_int(
            environ, "RELAY_REGISTRATION_PER_IP_MONTHLY", 10
        ),
        registration_gap_seconds=_int(environ, "RELAY_REGISTRATION_GAP_SECONDS", 60),
        registration_global_daily=_int(environ, "RELAY_REGISTRATION_GLOBAL_DAILY", 50),
        registry_max_installs=_int(environ, "RELAY_REGISTRY_MAX_INSTALLS", 1000),
        revoked_installs=revoked,
        request_timeout_seconds=_int(environ, "RELAY_REQUEST_TIMEOUT_SECONDS", 15),
        trust_proxy=_bool(environ, "RELAY_TRUST_PROXY", False),
    )
