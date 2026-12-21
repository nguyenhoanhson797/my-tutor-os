import json
import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, InterfaceError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from starlette.datastructures import Headers

from mytutoros.platform.clientip import client_ip
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.database import make_engine, make_session_factory, require_database_ready
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.allowlist import SIGNUP_MODES
from mytutoros.platform.integrations import evaluate_profile
from mytutoros.platform.integrations.health import integration_health as collect_integration_health
from mytutoros.platform.integrations.profiles import (
    PROFILE_FREE,
    PROFILE_SCALE,
    PROVIDED_AGENT,
    PROVIDED_CACHE,
    PROVIDED_DATABASE,
    PROVIDED_EMAIL,
    PROVIDED_SCANNER,
    PROVIDED_STORAGE,
)
from mytutoros.platform.registry import PlatformRegistry

# Application-level request-body cap for JSON endpoints. The largest legitimate payload is a
# 200-op course draft submission, well under this limit.
MAX_JSON_BODY_BYTES = 2 * 1024 * 1024
BODY_METHODS = {"POST", "PUT", "PATCH"}
# The asset upload route streams its body and enforces its own max_asset_bytes cap.
ASSET_UPLOAD_PATH = "/api/v1/assets"

logger = logging.getLogger(__name__)


class RequestBodyLimit:
    """Reject request bodies over the platform cap with a 413 before routes run."""

    def __init__(self, app, max_bytes=MAX_JSON_BODY_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] != "http"
            or scope.get("method") not in BODY_METHODS
            or scope.get("path") == ASSET_UPLOAD_PATH
        ):
            await self.app(scope, receive, send)
            return
        declared = Headers(scope=scope).get("content-length")
        if declared and declared.isdigit() and int(declared) > self.max_bytes:
            await self._reject(scope, send)
            return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body.extend(message.get("body", b""))
            if len(body) > self.max_bytes:
                await self._reject(scope, send)
                return
            if not message.get("more_body", False):
                break
        consumed = False

        async def replay_receive():
            nonlocal consumed
            if not consumed:
                consumed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return {"type": "http.disconnect"}

        await self.app(scope, replay_receive, send)

    async def _reject(self, scope, send):
        payload = json.dumps(
            {
                "code": "payload_too_large",
                "message": "Request body too large",
                "details": {},
                "request_id": (scope.get("state") or {}).get("request_id") or str(uuid4()),
            }
        ).encode()
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(payload)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": payload})


def create_app(
    settings=None,
    *,
    registry=None,
    session_factory=None,
    storage=None,
    email_adapter=None,
    scanner=None,
    workspace_adapter=None,
    cache_adapter=None,
    agent_gateway=None,
    staged_objects=None,
    rate_limiter=None,
):
    settings = settings or PlatformSettings()
    if settings.asset_storage not in {"", "local"}:
        raise ConfigError("PLATFORM_ASSET_STORAGE must be empty or local")
    if settings.signup_challenge not in {"off", "turnstile"}:
        raise ConfigError("Sign-up challenge must be off or turnstile")
    if settings.signup_challenge == "turnstile" and not settings.turnstile_secret_key:
        raise ConfigError("Turnstile secret key is required when sign-up challenge is enabled")
    if settings.turnstile_verify_signup and not settings.turnstile_secret_key:
        raise ConfigError(
            "PLATFORM_TURNSTILE_SECRET_KEY is required when PLATFORM_TURNSTILE_VERIFY_SIGNUP is on"
        )
    if settings.signup_mode not in SIGNUP_MODES:
        raise ConfigError("PLATFORM_SIGNUP_MODE must be open or invite_only")
    if settings.agent_engine not in {"tool_loop", "loop", "langgraph", "deepagents"}:
        raise ConfigError(
            "PLATFORM_AGENT_ENGINE must be tool_loop (or loop), langgraph or deepagents"
        )
    provided = set()
    if session_factory is not None:
        provided.add(PROVIDED_DATABASE)
    if rate_limiter is not None:
        provided.add(PROVIDED_CACHE)
    if storage is not None:
        provided.add(PROVIDED_STORAGE)
    if email_adapter is not None:
        provided.add(PROVIDED_EMAIL)
    if scanner is not None:
        provided.add(PROVIDED_SCANNER)
    if agent_gateway is not None:
        provided.add(PROVIDED_AGENT)
    if settings.asset_storage == "local" and storage is None and not settings.asset_local_dir:
        # Selecting local storage without a directory is a configuration mistake. It must
        # not quietly fall back to S3 (which would have no endpoint anyway) and start an
        # app whose uploads fail later.
        raise ConfigError("PLATFORM_ASSET_LOCAL_DIR is required when PLATFORM_ASSET_STORAGE=local")
    app = FastAPI(title="My Tutor OS", version="1.0.0")
    app.state.settings = settings
    app.state.integration_report = evaluate_profile(settings, provided=provided)
    app.state.integration_report.require_ready()
    app.state.registry = registry or PlatformRegistry()
    app.state.session_factory = session_factory or make_session_factory(
        make_engine(settings.database_url)
    )
    # The health probe gets its own one-connection engine so it can never queue behind
    # application traffic: on the live host a probe that shared the application pool waited
    # the pool's 30 s checkout while its caller had already given up after one second.
    if session_factory is None:
        from mytutoros.platform.liveness import make_probe_engine

        app.state.database_probe = make_session_factory(make_probe_engine(settings.database_url))
    # Startup probes are independent bounded IO checks (database ping, limiter store, ledger
    # file). They are collected below and run concurrently (item 475); collecting the futures
    # in probe order keeps the reported failure deterministic (database, limiter, ledger),
    # exactly as the sequential checks did.
    probes = []
    if session_factory is None:
        # This engine is ours, so this is the one place that may prove it answers. An injected
        # factory belongs to the caller and is never probed.
        probes.append(lambda: require_database_ready(app.state.session_factory))
    if rate_limiter is None and settings.redis_url:
        import redis

        from mytutoros.platform.ratelimit import RateLimiter

        # Bounded timeouts: a black-holed Redis must not hang the boot either.
        rate_limiter = RateLimiter(
            redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0, socket_timeout=2.0)
        )
        if settings.profile in (PROFILE_FREE, PROFILE_SCALE):
            # The profile report proves the URL is configured; this proves Redis answers.
            # Without it a dead Redis leaves a container that looks healthy while every
            # rate-limited route answers 503.
            probes.append(rate_limiter.require_ready)
    elif rate_limiter is None and settings.profile == PROFILE_FREE:
        from mytutoros.platform.ratelimit_store import PostgresRateLimiter

        # The free profile keeps its counters in PostgreSQL unless a Redis URL says
        # otherwise, so a pilot runs no extra container. The same startup rule applies:
        # a table that does not answer fails the boot instead of every sign-in.
        # The key hashes are HMACs under a secret derived from the signing key; without it
        # the limiter refuses to start rather than store plain hashes.
        rate_limiter = PostgresRateLimiter(app.state.session_factory, settings.signing_key)
        probes.append(rate_limiter.require_ready)
    app.state.rate_limiter = rate_limiter
    from mytutoros.platform.operations.ledger import DeletionLedger

    ledger = DeletionLedger(settings.deletion_ledger_path or "")

    def _ledger_probe():
        if not settings.deletion_ledger_path:
            raise RuntimeError("Explicit external deletion ledger path required")
        ledger.require_ready()

    probes.append(_ledger_probe)
    if probes:
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=len(probes)) as executor:
            futures = [executor.submit(probe) for probe in probes]
            for future in futures:
                future.result()
    if storage is None and settings.asset_storage == "local":
        from mytutoros.platform.assets.storage import LocalStorage

        # Construction creates the directory or raises ConfigError naming the variable, so
        # a local install fails at startup rather than on its first upload.
        storage = LocalStorage(settings.asset_local_dir)
        local_assets = True
    else:
        local_assets = False
    if storage is None and settings.s3_endpoint_url:
        from mytutoros.platform.assets.storage import S3Storage

        storage = S3Storage(settings)
    if email_adapter is None and (settings.mail_relay_url or settings.smtp_host):
        from mytutoros.platform.identity.email import identity_mail_adapter

        email_adapter = identity_mail_adapter(settings)
    app.state.storage = storage
    app.state.email_adapter = email_adapter
    if scanner is None and settings.clamav_host and settings.clamav_port:
        from mytutoros.platform.assets.scanner import ClamAVScanner

        scanner = ClamAVScanner(
            settings.clamav_host, settings.clamav_port, max_bytes=settings.max_asset_bytes
        )
    elif scanner is None and local_assets:
        from mytutoros.platform.assets.scanner import LocalScanner

        # The desktop has no clamd. This gate checks size and the declared format only;
        # it is not an antivirus, and the PR/README say so.
        scanner = LocalScanner(max_bytes=settings.max_asset_bytes)
    app.state.scanner = scanner
    from mytutoros.platform.operations.service import LifecycleCoordinator
    from mytutoros.platform.operations.wiring import default_lifecycle_adapters

    workspace_adapter, cache_adapter = default_lifecycle_adapters(
        settings, workspace_adapter=workspace_adapter, cache_adapter=cache_adapter
    )
    if staged_objects is None and settings.staged_objects_path:
        from mytutoros.platform.operations.staging import StagedObjects

        staged_objects = StagedObjects(settings.staged_objects_path)
    app.state.staged_objects = staged_objects
    app.state.session_factory.configure(
        info={
            "platform_registry": app.state.registry,
            "platform_storage": storage,
            "platform_scanner": scanner,
            "deletion_ledger": ledger,
            "platform_staged_objects": staged_objects,
        }
    )
    app.state.operations = LifecycleCoordinator(ledger, workspace_adapter, storage, cache_adapter)
    app.state.operations.staged_objects = staged_objects
    from mytutoros.platform.assets.router import register as assets
    from mytutoros.platform.identity.router import register as identity
    from mytutoros.platform.jobs.router import register as jobs

    identity(app.state.registry)
    assets(app.state.registry)
    jobs(app.state.registry)
    from mytutoros.platform.courses.router import register as courses
    from mytutoros.platform.learning.router import register as learning
    from mytutoros.platform.organizations import register as organizations
    from mytutoros.platform.portability import register as portability
    from mytutoros.platform.sharing import register as sharing

    courses(app.state.registry)
    learning(app.state.registry)
    sharing(app.state.registry)
    organizations(app.state.registry)
    portability(app.state.registry)
    from mytutoros.platform.planner.router import register as planner

    planner(app.state.registry)
    from mytutoros.platform.notifications.router import register as notifications

    notifications(app.state.registry)
    from mytutoros.platform.mastery.router import register as mastery

    mastery(app.state.registry)
    from mytutoros.platform.search.router import register as search

    search(app.state.registry)
    from mytutoros.platform.agent.gateway import SDKGateway
    from mytutoros.platform.agent.router import register as agent

    app.state.agent_gateway = agent_gateway or SDKGateway()
    agent(
        app.state.registry,
        gateway=app.state.agent_gateway,
        factory=app.state.session_factory,
        storage=storage,
        scanner=scanner,
        deletion_ledger=ledger,
    )
    from mytutoros.platform.catalog.router import register as catalog

    catalog(app.state.registry)
    from mytutoros.platform.funnel.router import register as funnel

    funnel(app.state.registry)
    from mytutoros.platform.paths.router import register as paths

    paths(app.state.registry)
    from mytutoros.platform.operations.router import register as operations

    operations(app.state.registry)
    from mytutoros.platform.admin.router import register as admin
    from mytutoros.platform.moderation.router import register as moderation
    from mytutoros.platform.reporting.router import register as reporting

    admin(app.state.registry)
    moderation(app.state.registry)
    reporting(app.state.registry)
    from mytutoros.platform.ui import register as ui

    ui(app.state.registry)
    from mytutoros.platform.consent import register as consent

    consent(app.state.registry)
    for router in app.state.registry.domains.values():
        app.include_router(router, prefix="/api/v1")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.frontend_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "X-CSRF-Token",
            "X-Tenant-ID",
            "Idempotency-Key",
            "If-Match",
            "X-Filename",
        ],
    )
    # Registered before the correlation middleware, so a 413 it returns still flows back
    # through correlation (X-Request-ID header) with the request id it generated.
    app.add_middleware(RequestBodyLimit, max_bytes=MAX_JSON_BODY_BYTES)

    @app.middleware("http")
    async def correlation(request, call_next):
        request.state.request_id = str(uuid4())
        if settings.maintenance:
            return JSONResponse(
                status_code=503,
                content=dict(
                    code="service_unavailable",
                    message="Maintenance in progress",
                    details={},
                    request_id=request.state.request_id,
                ),
            )
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    @app.exception_handler(PlatformError)
    async def platform_error(request: Request, exc):
        return JSONResponse(
            status_code=exc.status_code,
            content=dict(
                code=exc.code,
                message=exc.message,
                details=exc.details,
                request_id=request.state.request_id,
            ),
        )

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc):
        return await platform_error(request, PlatformError("validation_error"))

    @app.exception_handler(IntegrityError)
    async def conflict(request: Request, exc):
        return await platform_error(request, PlatformError("conflict"))

    @app.exception_handler(OperationalError)
    @app.exception_handler(InterfaceError)
    @app.exception_handler(PoolTimeoutError)
    async def database_unavailable(request: Request, exc):
        # A database that is down, restarting or out of pooled connections is retryable: the
        # caller gets a 503 in the standard envelope instead of a bare 500, and can retry.
        # Only the class name is logged - a psycopg message can echo the DSN or learner rows.
        logger.warning("%s: database unavailable", type(exc).__name__)
        return JSONResponse(
            status_code=503,
            content=dict(
                code="service_unavailable",
                message="Database unavailable",
                details={},
                request_id=request.state.request_id,
            ),
        )

    @app.get("/api/v1/health")
    def health():
        # Liveness only: no dependency is touched, so an orchestrator never restarts this
        # process because PostgreSQL or Redis blipped. The shape stays {"status": "ok"}
        # because compose healthchecks, deploy/local/home.py and the route sweep read it.
        # "Can this deployment serve traffic right now?" is /api/v1/ready.
        return {"status": "ok"}

    @app.get("/api/v1/ready")
    def ready():
        # Dependency-aware readiness. The required set comes from the startup profile
        # report; every probe is bounded and cached, and no provider text is returned.
        from mytutoros.platform.readiness import readiness

        payload, status_code = readiness(app)
        return JSONResponse(
            status_code=status_code,
            content=payload,
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/api/v1/health/integrations")
    def integrations_health(request: Request):
        # Public by design: the deploy smoke check and uptime monitors call it without a
        # session. Bound the amplification instead of requiring auth: probes are cached for
        # 10s in integration_health(), and one caller may ask 60 times a minute. The caller
        # is the client address behind the trusted proxy: keyed on the peer, every monitor
        # behind Caddy would share one bucket. This route fails OPEN when the store is down
        # (``unavailable`` is not refused below) so a monitor can still see the outage.
        limiter = getattr(app.state, "rate_limiter", None)
        if limiter is not None:
            decision = limiter.hit(f"integrations-health:{client_ip(request)}", 60, 60)
            if not decision.allowed and not decision.unavailable:
                raise PlatformError(
                    "rate_limited",
                    "Too many requests. Try again later.",
                    details={"retry_after_seconds": decision.retry_after},
                )
        payload, status_code = collect_integration_health(app)
        return JSONResponse(
            status_code=status_code,
            content=payload,
            headers={"Cache-Control": "no-store"},
        )

    return app
