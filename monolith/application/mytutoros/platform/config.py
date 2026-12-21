from dataclasses import dataclass, field
import os
from urllib.parse import urlparse

DEFAULT_PUBLIC_BASE_URL = "http://localhost:3000"


class ConfigError(RuntimeError):
    """Startup configuration is missing or inconsistent. The app must not start."""


# The signing-key literal shipped in .github/workflows/ci.yml and
# monolith/runtime/check-pr.ps1 so both gates agree on a test value. It is
# public, so a deployment that inherits it would sign with a known key: a
# deployed profile (free, scale) refuses it at startup. Local and development
# keep accepting it, which is what lets the gates themselves run. Do not
# change the literal: it is what makes both gates agree.
CI_SIGNING_KEY_LITERAL = "ci-signing-key-0123456789abcdef0123456789abcdef"
DEPLOYED_PROFILES = frozenset({"free", "scale"})


def _optional_float(name):
    value = os.environ.get(name)
    return float(value) if value else None


def _csv(name, default=""):
    return tuple(item.strip() for item in os.environ.get(name, default).split(",") if item.strip())


def _bounded_int(name, default, low, high, *, strict=False):
    """An integer setting bounded to its range; a missing value is the default.

    A malformed or out-of-range value is the default/clamped by default. With ``strict``
    it raises ``ConfigError`` naming the variable instead, so a bad value cannot silently
    disable a bound.
    """
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        if strict:
            raise ConfigError(f"{name} must be an integer") from None
        return default
    if strict and not low <= value <= high:
        raise ConfigError(f"{name} must be between {low} and {high}")
    return max(low, min(high, value))


# Display/estimate price in USD per million tokens. It is NOT a billing fallback: under a USD cap
# an unpriced model is refused (unknown_price) before the turn starts, because an estimate can
# undercount the real bill. The value is used only where no cap applies, and outputs are flagged
# price_source="fallback".
DEFAULT_LLM_PRICE_IN_PER_MTOK = 0.15
DEFAULT_LLM_PRICE_OUT_PER_MTOK = 0.60


@dataclass
class PlatformSettings:
    # Deployment profile: local, free or scale. It selects which integrations
    # must be configured before the app may serve traffic; it never changes
    # domain behavior.
    profile: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_PROFILE", "local").strip().lower()
    )
    environment: str = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_ENVIRONMENT", "development").strip().lower()
        )
    )
    database_url: str = field(default_factory=lambda: os.environ.get("PLATFORM_DATABASE_URL", ""))
    frontend_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            os.environ.get("PLATFORM_FRONTEND_ORIGINS", "http://localhost:3000").split(",")
        )
    )
    insecure_loopback_cookies: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_INSECURE_LOOPBACK_COOKIES", "").lower() == "true"
        )
    )
    s3_endpoint_url: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_S3_ENDPOINT_URL")
    )
    s3_bucket: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_S3_BUCKET", "platform-assets")
    )
    s3_access_key: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_S3_ACCESS_KEY")
    )
    s3_secret_key: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_S3_SECRET_KEY")
    )
    s3_region: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_S3_REGION", "us-east-1")
    )
    # "" keeps the existing rule: S3 is used when PLATFORM_S3_ENDPOINT_URL is set, and
    # asset uploads stay unavailable when it is absent. "local" stores objects under
    # PLATFORM_ASSET_LOCAL_DIR and runs the format/size scanner instead of ClamAV; it is
    # for the desktop install, where neither S3 nor clamd exists. Any other value is
    # refused at startup, never treated as a silent fallback to S3.
    asset_storage: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_ASSET_STORAGE", "").strip().lower()
    )
    asset_local_dir: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_ASSET_LOCAL_DIR", "").strip()
    )
    # Upload body cap and the local scanner's ceiling. 25 MiB keeps the desktop's single
    # author workflow inside the same bound the cloud path uses; Caddy caps bodies at 32 MB.
    max_asset_bytes: int = field(
        default_factory=lambda: _bounded_int(
            "PLATFORM_MAX_ASSET_BYTES", 25 * 1024 * 1024, 1, 1024 * 1024 * 1024
        )
    )
    # Per-user (personal tenant) or per-workspace (organization tenant) storage ceiling.
    # 200 MiB holds the course material one author needs without letting a single verified
    # account fill the volume. 0 disables the quota (not recommended in production). A
    # negative or non-numeric value refuses startup with this variable named, instead of
    # failing every upload as "quota exceeded" or raising a bare ValueError at import.
    max_user_asset_bytes: int = field(
        default_factory=lambda: _bounded_int(
            "PLATFORM_MAX_USER_ASSET_BYTES",
            200 * 1024 * 1024,
            0,
            1024 * 1024 * 1024 * 1024,
            strict=True,
        )
    )
    # Uploads a single account may start per minute. Caddy also caps each body at 32 MB.
    uploads_per_minute: int = field(
        default_factory=lambda: int(os.environ.get("PLATFORM_UPLOADS_PER_MINUTE", "20"))
    )
    smtp_host: str | None = field(default_factory=lambda: os.environ.get("PLATFORM_SMTP_HOST"))
    smtp_port: int = field(
        default_factory=lambda: int(os.environ.get("PLATFORM_SMTP_PORT", "1025"))
    )
    # Signed HTTPS relay for identity mail. A URL alone selects it and the
    # client registers itself on first run; with a token the install id and
    # secret are static. Without a URL, SMTP/Mailpit stays in charge.
    mail_relay_url: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_MAIL_RELAY_URL")
    )
    mail_relay_token: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_MAIL_RELAY_TOKEN"), repr=False
    )
    mail_relay_install_id: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_MAIL_RELAY_INSTALL_ID", "monolith")
    )
    # Where a self-registered install id and secret are kept. Empty follows the
    # runtime data dir (<MYTUTOROS_HOME>/data/user/mail_relay_install.json).
    mail_relay_install_state: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_MAIL_RELAY_INSTALL_STATE")
    )
    mail_relay_timeout_seconds: int = field(
        default_factory=lambda: int(os.environ.get("PLATFORM_MAIL_RELAY_TIMEOUT_SECONDS", "10"))
    )
    deletion_ledger_path: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_DELETION_LEDGER_PATH", "")
    )
    maintenance: bool = field(
        default_factory=lambda: os.environ.get("PLATFORM_MAINTENANCE", "").lower() == "true"
    )
    staged_objects_path: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_STAGED_OBJECTS_PATH", "")
    )
    clamav_host: str | None = field(default_factory=lambda: os.environ.get("PLATFORM_CLAMAV_HOST"))
    clamav_port: int | None = field(
        default_factory=lambda: (
            int(os.environ["PLATFORM_CLAMAV_PORT"])
            if os.environ.get("PLATFORM_CLAMAV_PORT")
            else None
        )
    )
    agent_state_root: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_AGENT_STATE_ROOT")
    )
    redis_url: str | None = field(default_factory=lambda: os.environ.get("PLATFORM_REDIS_URL"))
    agent_enabled: bool = field(
        default_factory=lambda: os.environ.get("PLATFORM_AGENT_ENABLED", "").lower() == "true"
    )
    # Own-account agent backends (0.0.8): ``GET /agent/backends`` reports which
    # of claude/codex/agy/opencode is installed and signed in. Off by default
    # until the settings page consumes it; the route answers 404 while off.
    agent_backends_enabled: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_AGENT_BACKENDS_ENABLED", "").strip().lower() == "true"
        )
    )
    # "tool_loop" is the existing engine. "langgraph" routes only the task types
    # named by PLATFORM_AGENT_LANGGRAPH_TASKS through the LangGraph adapter, and "deepagents"
    # those named by PLATFORM_AGENT_DEEPAGENTS_TASKS through the deepagents adapter.
    agent_engine: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_AGENT_ENGINE", "tool_loop").strip().lower()
    )
    agent_langgraph_tasks: tuple[str, ...] = field(
        default_factory=lambda: _csv("PLATFORM_AGENT_LANGGRAPH_TASKS", "home_chat")
    )
    # A2UI 1.0 surfaces: the ``ui.render`` tool that returns an operation list validated against
    # the shipped catalog. Off by default, because the renderer that draws a surface and the
    # stored replay land separately: until both exist, turning this on is the only change and a
    # learner turn gains one more offered tool.
    agent_a2ui_enabled: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_AGENT_A2UI_ENABLED", "").strip().lower() == "true"
        )
    )
    # The activity drawer history API (item 79 backend slice). Off by default: the routes
    # answer 404 until the drawer ships, so enabling this is the only change.
    agent_activity_enabled: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_AGENT_ACTIVITY_ENABLED", "").strip().lower() == "true"
        )
    )
    # The most characters of the "Learner profile" block every agent run carries (0 turns it off).
    agent_profile_max_chars: int = field(
        default_factory=lambda: _bounded_int("PLATFORM_AGENT_PROFILE_MAX_CHARS", 600, 0, 4000)
    )
    # Set by the desktop runtime on its own loopback API. It lets a fresh install reach the
    # product as one local owner before anyone signs in; an account is only for cloud sync.
    # Default off, and refused outside the local profile or behind a public origin, so a
    # hosted deployment cannot turn it on by accident.
    desktop_local_auth: bool = field(
        default_factory=lambda: (
            os.environ.get("MYTUTOROS_DESKTOP_LOCAL_AUTH", "").strip().lower() in {"1", "true"}
        )
    )
    # Per-install secret the desktop shell presents when asking its loopback
    # API for the local-owner session. Required whenever desktop_local_auth
    # is on: loopback alone would let any local process take the session.
    desktop_local_secret: str | None = field(
        default_factory=lambda: os.environ.get("MYTUTOROS_DESKTOP_LOCAL_SECRET") or None
    )
    signing_key: str | None = field(default_factory=lambda: os.environ.get("PLATFORM_SIGNING_KEY"))
    public_base_url: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_PUBLIC_BASE_URL", DEFAULT_PUBLIC_BASE_URL)
    )
    google_client_id: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_GOOGLE_CLIENT_ID")
    )
    google_client_secret: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_GOOGLE_CLIENT_SECRET")
    )
    signup_challenge: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_SIGNUP_CHALLENGE", "turnstile")
    )
    # "open" is today's behavior. "invite_only" gates the creation of a new account on a row
    # in platform_signup_allowlist carrying the address (see identity/allowlist.py); a taken
    # address answers exactly as before, so the response cannot probe the invite list. The
    # operator surface for the rows is POST/GET/DELETE /api/v1/platform-admin/signup-allowlist.
    signup_mode: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_SIGNUP_MODE", "open").strip().lower()
    )
    turnstile_secret_key: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_TURNSTILE_SECRET_KEY")
    )
    # Server-side check of the sign-up token, separate from signup_challenge (which only
    # decides whether the browser shows the widget). Off by default: production runs the
    # challenge for the widget, and turning verification on there without a secret would
    # refuse every sign-up.
    turnstile_verify_signup: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_TURNSTILE_VERIFY_SIGNUP", "").strip().lower() in {"1", "true"}
        )
    )
    smtp_username: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_SMTP_USERNAME")
    )
    smtp_password: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_SMTP_PASSWORD")
    )
    smtp_from: str = field(
        default_factory=lambda: os.environ.get("PLATFORM_SMTP_FROM", "no-reply@localhost")
    )
    # Optional Reply-To for identity and invite mail. Unset means no header.
    smtp_reply_to: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_SMTP_REPLY_TO") or None
    )
    anonymous_sessions_per_hour: int = field(
        default_factory=lambda: int(os.environ.get("PLATFORM_ANONYMOUS_SESSIONS_PER_HOUR", "600"))
    )
    # Address of the one reverse proxy allowed to set X-Forwarded-For (Caddy in production).
    trusted_proxy: str | None = field(
        default_factory=lambda: os.environ.get("PLATFORM_TRUSTED_PROXY") or None
    )
    # USD per million tokens. Both must be set for a capped deployment: with either unset, a
    # start is refused with unknown_price before any row exists. DEFAULT_LLM_PRICE_* is only an
    # estimate for an uncapped path, never a billing substitute.
    llm_price_in_per_mtok: float | None = field(
        default_factory=lambda: _optional_float("PLATFORM_LLM_PRICE_IN_PER_MTOK")
    )
    llm_price_out_per_mtok: float | None = field(
        default_factory=lambda: _optional_float("PLATFORM_LLM_PRICE_OUT_PER_MTOK")
    )
    # Rolling 24-hour limits per user, over the usage of that user's agent tasks.
    agent_daily_usd: float = field(
        default_factory=lambda: float(os.environ.get("PLATFORM_AGENT_DAILY_USD", "1.00"))
    )
    agent_daily_tokens: int = field(
        default_factory=lambda: int(os.environ.get("PLATFORM_AGENT_DAILY_TOKENS", "400000"))
    )
    # Product-wide ceilings over every tenant, in USD: a rolling 24-hour window and the current
    # UTC calendar month. They sit above the per-user caps so one runaway account, or many busy
    # ones, cannot spend the whole provider budget. The monthly ceiling defaults below
    # 50 users x the $1 daily cap, which is the worst case the assessment warned about.
    agent_global_daily_usd: float = field(
        default_factory=lambda: float(os.environ.get("PLATFORM_AGENT_GLOBAL_DAILY_USD", "15.00"))
    )
    agent_global_monthly_usd: float = field(
        default_factory=lambda: float(os.environ.get("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "200.00"))
    )
    # Per-mode/per-agent settings (run_models: agent modes, default binding, sub-agents,
    # user skills). Default off (on only when the value is "true", case-insensitive): while
    # off, the AI & Models modes/sub-agents section's API routes answer 404 and turns keep
    # resolving through resolve_turn (the legacy saved-profile path) exactly as before. It
    # is not only a settings/UI flag: with it on, the turn-start path resolves through the
    # run catalog (resolve_run_models) instead of resolve_turn, so the start gate refuses a
    # start mode that does not resolve, billing becomes byok (the owner's own profile and
    # key pay) and the credential comes from the resolved binding instead of the saved key
    # layers.
    agent_agent_settings_enabled: bool = field(
        default_factory=lambda: (
            os.environ.get("PLATFORM_AGENT_AGENT_SETTINGS_ENABLED", "").lower() == "true"
        )
    )
    # Characters (system plus prompt) one memory consolidation may send to the model.
    memory_consolidation_max_chars: int = field(
        default_factory=lambda: int(
            os.environ.get("PLATFORM_MEMORY_CONSOLIDATION_MAX_CHARS", "12000")
        )
    )

    def __post_init__(self):
        if self.profile in DEPLOYED_PROFILES and self.signing_key == CI_SIGNING_KEY_LITERAL:
            raise ConfigError(
                "PLATFORM_SIGNING_KEY is the public CI test literal; "
                f"profile {self.profile!r} is deployed and must use a real secret signing key"
            )
        if self.agent_global_daily_usd <= 0 or self.agent_global_monthly_usd <= 0:
            raise ValueError("Agent global spend ceilings must be greater than zero")
        if self.insecure_loopback_cookies and any(
            urlparse(origin).hostname not in {"localhost", "127.0.0.1", "::1"}
            for origin in self.frontend_origins
        ):
            raise ValueError("Insecure cookies require loopback-only frontend origins")
        if self.desktop_local_auth:
            # The local owner is a desktop convenience, never a hosted sign-in path: a
            # deployment that serves anyone but this machine must not be able to offer it,
            # even with the variable set by mistake.
            if self.profile != "local":
                raise ValueError("MYTUTOROS_DESKTOP_LOCAL_AUTH requires PLATFORM_PROFILE=local")
            if any(
                urlparse(origin).hostname not in {"localhost", "127.0.0.1", "::1"}
                for origin in self.frontend_origins
            ):
                raise ValueError(
                    "MYTUTOROS_DESKTOP_LOCAL_AUTH requires loopback-only frontend origins"
                )
            if not self.desktop_local_secret:
                raise ValueError(
                    "MYTUTOROS_DESKTOP_LOCAL_SECRET is required when "
                    "MYTUTOROS_DESKTOP_LOCAL_AUTH is on"
                )
        if self.mail_relay_token and not self.mail_relay_url:
            raise ValueError(
                "PLATFORM_MAIL_RELAY_URL is required when PLATFORM_MAIL_RELAY_TOKEN is set"
            )
