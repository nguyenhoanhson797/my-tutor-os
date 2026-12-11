"""Deployment profiles and integration readiness.

A profile is a named, validated set of external integrations. It never
selects domain behavior: reading, practice, planning and progress work the
same in every profile. The profile only decides which adapter seams must be
configured before the app may serve traffic.

``local``
    Everything runs on one machine: PostgreSQL, Redis, MinIO/S3, a local SMTP
    sink and ClamAV in Compose. Only PostgreSQL is mandatory because the
    product data model is relational. The other seams may be absent; the app
    degrades explicitly instead of pretending they are live.

``free``
    A single free VM (Oracle Always Free, GCP trial) or free managed services.
    The same Compose stack may still run the data services on that one VM.
    Real database, Redis, object storage, SMTP and Google OAuth are required.

``scale``
    Managed, external data services and more than one app instance. The same
    contracts must point outside the Compose project, the public URL must be
    HTTPS, and the real agent must be configured. This is the profile to grow
    toward; it is not a different application.
"""

from __future__ import annotations

from dataclasses import dataclass
import os
from urllib.parse import urlsplit

from mytutoros.platform.config import ConfigError

PROFILE_LOCAL = "local"
PROFILE_FREE = "free"
PROFILE_SCALE = "scale"
PROFILES = (PROFILE_LOCAL, PROFILE_FREE, PROFILE_SCALE)

# Adapters that create_app may receive explicitly. An injected adapter proves
# the seam is wired even when the matching environment variables are absent,
# which is how tests and embedding applications compose the same app.
PROVIDED_DATABASE = "database"
PROVIDED_CACHE = "cache"
PROVIDED_STORAGE = "object_storage"
PROVIDED_EMAIL = "email"
PROVIDED_SCANNER = "scanner"
PROVIDED_AGENT = "agent"

_LOCAL_HOSTS = {
    "localhost",
    "127.0.0.1",
    "::1",
    "host.docker.internal",
    "postgres",
    "redis",
    "minio",
    "clamav",
}


def _env(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def _host(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return urlsplit(value if "://" in value else "//" + value).hostname
    except ValueError:
        return None


def _postgres_url(value: str | None) -> bool:
    return bool(value) and value.startswith(("postgresql://", "postgresql+psycopg://"))


def _redis_url(value: str | None) -> bool:
    return bool(value) and value.startswith(("redis://", "rediss://"))


@dataclass(frozen=True)
class IntegrationCheck:
    """One adapter seam and whether this profile can use it."""

    name: str
    kind: str
    required: bool
    enabled: bool
    configured: bool
    missing: tuple[str, ...] = ()
    detail: str = ""

    @property
    def problem(self) -> str | None:
        if not self.required or self.configured:
            return None
        parts = []
        if self.missing:
            parts.append("set " + ", ".join(self.missing))
        if self.detail:
            parts.append(self.detail)
        return f"{self.name}: " + "; ".join(parts)


@dataclass(frozen=True)
class ProfileReport:
    profile: str
    environment: str
    checks: tuple[IntegrationCheck, ...]
    warnings: tuple[str, ...] = ()

    @property
    def ok(self) -> bool:
        return not self.problems

    @property
    def problems(self) -> tuple[str, ...]:
        return tuple(problem for check in self.checks if (problem := check.problem))

    @property
    def missing(self) -> dict[str, tuple[str, ...]]:
        return {
            check.name: check.missing
            for check in self.checks
            if check.required and not check.configured
        }

    def require_ready(self) -> None:
        problems = self.problems
        if not problems:
            return
        raise ConfigError(
            f"Integration profile '{self.profile}' is not ready:\n- " + "\n- ".join(problems)
        )


def _check(
    name: str,
    kind: str,
    *,
    required: bool,
    enabled: bool,
    missing: tuple[str, ...] = (),
    detail: str = "",
    configured: bool | None = None,
) -> IntegrationCheck:
    if configured is None:
        configured = not missing
    return IntegrationCheck(
        name=name,
        kind=kind,
        required=required,
        enabled=enabled,
        configured=configured,
        missing=missing,
        detail=detail,
    )


def _database(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_DATABASE in provided
    value = getattr(settings, "database_url", "") or ""
    configured = injected or _postgres_url(value)
    enabled = True
    missing: tuple[str, ...] = ()
    detail = "the app requires PostgreSQL; SQLite and MySQL are not supported"
    if not configured:
        missing = ("PLATFORM_DATABASE_URL",)
        if value:
            detail = "only postgresql:// or postgresql+psycopg:// URLs are supported"
    return _check(
        "database",
        "postgresql",
        required=True,
        enabled=enabled,
        configured=configured,
        missing=missing,
        detail=detail,
    )


def _cache(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_CACHE in provided
    value = getattr(settings, "redis_url", None) or ""
    if profile == PROFILE_FREE and not value and not injected:
        # The free profile keeps rate limits in PostgreSQL (ratelimit_store.py), so no Redis
        # is required. A configured PLATFORM_REDIS_URL still switches to Redis and is then
        # validated and required below, as before.
        return _check(
            "cache",
            "postgres",
            required=False,
            enabled=True,
            configured=True,
            detail="rate limits are kept in PostgreSQL; set PLATFORM_REDIS_URL to use Redis",
        )
    required = profile in {PROFILE_FREE, PROFILE_SCALE}
    enabled = required or bool(value) or injected
    configured = injected or _redis_url(value)
    missing: tuple[str, ...] = ()
    detail = "Redis carries rate limits and cross-instance coordination"
    if enabled and not configured:
        missing = ("PLATFORM_REDIS_URL",)
        if value:
            detail = "only redis:// or rediss:// URLs are supported"
    return _check(
        "cache",
        "redis",
        required=required or bool(value),
        enabled=enabled,
        configured=configured,
        missing=missing,
        detail=detail,
    )


def _storage(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_STORAGE in provided
    if getattr(settings, "asset_storage", "") == "local":
        local_dir = getattr(settings, "asset_local_dir", "") or ""
        configured = injected or bool(local_dir)
        return _check(
            "object_storage",
            "local",
            required=profile in {PROFILE_FREE, PROFILE_SCALE},
            enabled=True,
            configured=configured,
            missing=() if configured else ("PLATFORM_ASSET_LOCAL_DIR",),
            detail="asset uploads need a private local directory",
        )
    endpoint = getattr(settings, "s3_endpoint_url", None)
    access = getattr(settings, "s3_access_key", None)
    secret = getattr(settings, "s3_secret_key", None)
    bucket = getattr(settings, "s3_bucket", None)
    required = profile in {PROFILE_FREE, PROFILE_SCALE}
    # A partially configured local stack is a mistake, not an absent optional.
    touched = bool(endpoint or access or secret)
    enabled = required or touched or injected
    explicit_bucket = bool(_env("PLATFORM_S3_BUCKET")) or bool(
        bucket and bucket != "platform-assets"
    )
    missing: list[str] = []
    if not injected:
        if not endpoint:
            missing.append("PLATFORM_S3_ENDPOINT_URL")
        if not bucket or (required and not explicit_bucket):
            missing.append("PLATFORM_S3_BUCKET")
        if not access:
            missing.append("PLATFORM_S3_ACCESS_KEY")
        if not secret:
            missing.append("PLATFORM_S3_SECRET_KEY")
    configured = injected or not missing
    return _check(
        "object_storage",
        "s3",
        required=required or touched,
        enabled=enabled,
        configured=configured,
        missing=tuple(missing),
        detail="asset uploads need private object storage",
    )


def _email(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_EMAIL in provided
    host = getattr(settings, "smtp_host", None)
    username = getattr(settings, "smtp_username", None)
    password = getattr(settings, "smtp_password", None)
    port = getattr(settings, "smtp_port", None)
    sender = getattr(settings, "smtp_from", None)
    required = profile in {PROFILE_FREE, PROFILE_SCALE}
    touched = bool(host or username or password)
    enabled = required or touched or injected
    missing: list[str] = []
    if not injected:
        if not host:
            missing.append("PLATFORM_SMTP_HOST")
        if required and port == 1025:
            missing.append("PLATFORM_SMTP_PORT")
        if required and (not sender or sender == "no-reply@localhost"):
            missing.append("PLATFORM_SMTP_FROM")
    configured = injected or not missing
    return _check(
        "email",
        "smtp",
        required=required or bool((username or password) and not host),
        enabled=enabled,
        configured=configured,
        missing=tuple(missing),
        detail="real verification and invitation email is required outside local",
    )


def _google(settings, profile) -> IntegrationCheck:
    client_id = (getattr(settings, "google_client_id", None) or "").strip()
    client_secret = (getattr(settings, "google_client_secret", None) or "").strip()
    # Google sign-in is recommended for free, required only for scale. Free must boot on a
    # VM that has no OAuth client yet: email/password sign-in works without it, and a
    # required-but-absent client is a hard startup failure the owner cannot clear at deploy
    # time. ``evaluate_profile`` adds a warning so the gap is visible in the report.
    required = profile == PROFILE_SCALE
    enabled = required or bool(client_id or client_secret)
    missing: list[str] = []
    if not client_id:
        missing.append("PLATFORM_GOOGLE_CLIENT_ID")
    if not client_secret:
        missing.append("PLATFORM_GOOGLE_CLIENT_SECRET")
    return _check(
        "google_oauth",
        "oidc",
        required=required,
        enabled=enabled,
        configured=not missing,
        missing=tuple(missing),
        detail="Google sign-in needs both halves of the OAuth web client",
    )


def _signup_challenge(settings) -> IntegrationCheck:
    challenge = (getattr(settings, "signup_challenge", "off") or "off").strip().lower()
    enabled = challenge == "turnstile"
    secret = bool(getattr(settings, "turnstile_secret_key", None))
    return _check(
        "signup_challenge",
        "turnstile",
        required=enabled,
        enabled=enabled,
        configured=secret,
        missing=("PLATFORM_TURNSTILE_SECRET_KEY",) if enabled and not secret else (),
        detail="Turnstile is enabled but its secret key is missing",
    )


def _agent(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_AGENT in provided
    agent_on = bool(getattr(settings, "agent_enabled", False))
    required = profile == PROFILE_SCALE
    enabled = agent_on or required or injected
    base_url = _env("PLATFORM_LLM_BASE_URL")
    model = _env("PLATFORM_LLM_MODEL")
    api_key = _env("PLATFORM_LLM_API_KEY")
    missing: list[str] = []
    if not injected:
        if not agent_on:
            missing.append("PLATFORM_AGENT_ENABLED=true")
        if not base_url:
            missing.append("PLATFORM_LLM_BASE_URL")
        if not model:
            missing.append("PLATFORM_LLM_MODEL")
        if not api_key:
            missing.append("PLATFORM_LLM_API_KEY")
    configured = injected or not missing
    detail = "the real agent needs an enabled policy and an HTTPS OpenAI-compatible provider"
    if base_url and urlsplit(base_url).scheme != "https":
        configured = False
        detail = "only HTTPS provider base URLs are supported"
    return _check(
        "agent",
        "openai-compatible",
        required=required,
        enabled=enabled,
        configured=configured,
        missing=tuple(missing),
        detail=detail,
    )


def _scanner(settings, profile, provided) -> IntegrationCheck:
    injected = PROVIDED_SCANNER in provided
    host = getattr(settings, "clamav_host", None)
    port = getattr(settings, "clamav_port", None)
    local = (
        getattr(settings, "asset_storage", "") == "local"
        and PROVIDED_STORAGE not in provided
        and not host
        and not port
        and not injected
        and profile in {PROFILE_LOCAL, PROFILE_FREE}
    )
    if local:
        # create_app builds LocalScanner for this combination. It is a format and size
        # gate, not an antivirus; the scale profile still requires real ClamAV.
        return _check(
            "scanner",
            "local-signature",
            required=False,
            enabled=True,
            configured=True,
            detail="format and size gate only; ClamAV is not bundled",
        )
    required = profile == PROFILE_SCALE
    touched = bool(host or port)
    enabled = required or touched or injected
    missing: list[str] = []
    if not injected:
        if not host:
            missing.append("PLATFORM_CLAMAV_HOST")
        if not port:
            missing.append("PLATFORM_CLAMAV_PORT")
    return _check(
        "scanner",
        "clamav",
        required=required or touched,
        enabled=enabled,
        configured=injected or not missing,
        missing=tuple(missing),
        detail="asset uploads fail closed without a scanner",
    )


def _public_tls(settings, profile) -> IntegrationCheck:
    required = profile in {PROFILE_FREE, PROFILE_SCALE}
    enabled = required
    base = (getattr(settings, "public_base_url", "") or "").strip()
    origins = tuple(
        origin.strip()
        for origin in (getattr(settings, "frontend_origins", ()) or ())
        if origin and origin.strip()
    )
    problems: list[str] = []
    missing: list[str] = []
    if not base.startswith("https://"):
        problems.append("the public base URL is not HTTPS")
        missing.append("PLATFORM_PUBLIC_BASE_URL")
    if not origins or any(not origin.startswith("https://") for origin in origins):
        problems.append("the allowed frontend origins are not all HTTPS")
        missing.append("PLATFORM_FRONTEND_ORIGINS")
    if getattr(settings, "insecure_loopback_cookies", False):
        problems.append("insecure loopback cookies are enabled")
        missing.append("PLATFORM_INSECURE_LOOPBACK_COOKIES")
    return _check(
        "public_tls",
        "https",
        required=required,
        enabled=enabled,
        configured=not problems,
        missing=tuple(missing),
        detail="; ".join(problems),
    )


def _external_services(settings, profile) -> IntegrationCheck:
    required = profile == PROFILE_SCALE
    enabled = required
    if not required:
        return _check("external_services", "topology", required=False, enabled=False)

    problems: list[str] = []
    missing: list[str] = []
    for env_name, value in (
        ("PLATFORM_DATABASE_URL", getattr(settings, "database_url", "")),
        ("PLATFORM_REDIS_URL", getattr(settings, "redis_url", "")),
        ("PLATFORM_S3_ENDPOINT_URL", getattr(settings, "s3_endpoint_url", "")),
        ("PLATFORM_SMTP_HOST", getattr(settings, "smtp_host", "")),
    ):
        host = _host(value)
        if host and host.lower() in _LOCAL_HOSTS:
            problems.append(env_name)
            missing.append(env_name)
    return _check(
        "external_services",
        "topology",
        required=True,
        enabled=True,
        configured=not problems,
        missing=tuple(missing),
        detail="managed services must be outside the Compose project",
    )


def evaluate_profile(settings, *, provided=frozenset()) -> ProfileReport:
    """Return the configuration report for the selected deployment profile.

    ``provided`` names adapters injected directly into ``create_app``. It is a
    set drawn from the ``PROVIDED_*`` constants. Evaluation never reads secret
    values into the report, only environment-variable names.
    """

    profile = (getattr(settings, "profile", "") or PROFILE_LOCAL).strip().lower()
    if profile not in PROFILES:
        raise ConfigError(
            "PLATFORM_PROFILE must be one of: " + ", ".join(PROFILES) + f" (found {profile!r})"
        )

    checks = (
        _database(settings, profile, provided),
        _cache(settings, profile, provided),
        _storage(settings, profile, provided),
        _email(settings, profile, provided),
        _google(settings, profile),
        _signup_challenge(settings),
        _agent(settings, profile, provided),
        _scanner(settings, profile, provided),
        _public_tls(settings, profile),
        _external_services(settings, profile),
    )

    warnings: list[str] = []
    if profile == PROFILE_FREE:
        hosts = {
            _host(getattr(settings, "database_url", "")),
            _host(getattr(settings, "redis_url", "")),
            _host(getattr(settings, "s3_endpoint_url", "")),
        }
        if any(host and host.lower() in _LOCAL_HOSTS for host in hosts):
            warnings.append(
                "free profile uses service-local hostnames; this is a single-host topology "
                "and must move to external services before scale"
            )
    if getattr(settings, "agent_enabled", False) and not (
        getattr(settings, "llm_price_in_per_mtok", None)
        and getattr(settings, "llm_price_out_per_mtok", None)
    ):
        warnings.append(
            "the agent is enabled without both token price keys; the USD cap cannot be enforced"
        )
    signup_mode = (getattr(settings, "signup_mode", "open") or "open").strip().lower()
    if (
        profile in {PROFILE_FREE, PROFILE_SCALE}
        and signup_mode == "open"
        and (getattr(settings, "signup_challenge", "") or "").strip().lower() != "turnstile"
    ):
        warnings.append(
            "open sign-up is not protected by Turnstile; enable the challenge before public traffic"
        )
    google = next(check for check in checks if check.name == "google_oauth")
    if profile in {PROFILE_FREE, PROFILE_SCALE} and not google.configured:
        warnings.append(
            "Google sign-in is recommended but not configured; only email and password "
            "sign-in will be offered (set PLATFORM_GOOGLE_CLIENT_ID and "
            "PLATFORM_GOOGLE_CLIENT_SECRET)"
        )

    return ProfileReport(
        profile=profile,
        environment=getattr(settings, "environment", "development"),
        checks=checks,
        warnings=tuple(warnings),
    )


def validate_profile(settings, *, provided=frozenset()) -> ProfileReport:
    """Evaluate and raise ``ConfigError`` when the profile is not ready."""
    report = evaluate_profile(settings, provided=provided)
    report.require_ready()
    return report


def missing_for_profile(settings, *, provided=frozenset()) -> dict[str, tuple[str, ...]]:
    """Environment-variable names that must be set for this profile."""
    return evaluate_profile(settings, provided=provided).missing
