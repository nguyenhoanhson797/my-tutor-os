import asyncio
import hmac
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from mytutoros.platform import challenge
from mytutoros.platform.clientip import client_ip, source_key
from mytutoros.platform.consent import service as consent_service
from mytutoros.platform.dependencies import check_csrf, get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity import google
from mytutoros.platform.identity.local_owner import ensure_local_owner
from mytutoros.platform.identity.models import Membership, Tenant, User, utcnow
from mytutoros.platform.identity.security import digest
from mytutoros.platform.identity.service import (
    OPERATOR_PERMISSIONS,
    authenticate,
    consume_identity_token,
    create_session,
    issue_identity_token,
    load_session,
    signup,
)
from mytutoros.platform.ratelimit import (
    SIGN_IN_FAILURES_BEFORE_LOCK,
    enforce,
    lock_seconds,
)
from mytutoros.services.mcp.oauth import callback_path_for

router = APIRouter()

HOUR = 3600
SIGN_IN_WINDOW = 15 * 60


def _enforce_limits(request, *limits):
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    for key, limit, window in limits:
        enforce(limiter, key, limit, window)


def _client_ip(request):
    return client_ip(request)


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


class Signup(Credentials):
    display_name: str = Field(min_length=1, max_length=120)
    challenge_token: str | None = Field(default=None, max_length=2048)
    # One entry per optional purpose the person ticked. Absent means none: no box is pre-ticked.
    optional_consents: list[str] = Field(default_factory=list, max_length=3)
    # Self-declared: the person is 18 or older. Required; the server refuses any other value.
    age_confirmed: bool | None = None


class TokenRequest(BaseModel):
    token: str = Field(max_length=128)


class Recovery(TokenRequest):
    password: str = Field(min_length=12, max_length=1024)


class EmailRequest(BaseModel):
    email: str = Field(max_length=320)


class WorkspaceRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: str = "organization"


class WorkspaceSwitch(BaseModel):
    tenant_id: UUID


def session_view(session, record):
    user = session.get(User, record.user_id) if record.user_id else None
    if user and (user.disabled or user.deleted_at):
        raise PlatformError("unauthenticated")
    ledger = session.info.get("deletion_ledger")
    if user and ledger is not None and ledger.contains(user.id):
        raise PlatformError("unauthenticated")
    memberships = (
        session.execute(
            select(Membership, Tenant)
            .join(Tenant, Tenant.id == Membership.tenant_id)
            .where(Membership.user_id == record.user_id, Membership.revoked_at.is_(None))
        ).all()
        if user
        else []
    )
    tenant = next((tenant for member, tenant in memberships if tenant.id == record.tenant_id), None)
    local_owner = bool(user and user.is_local_owner)
    return dict(
        user=dict(
            id=str(user.id),
            # A local owner has no address: the placeholder that keeps the unique column
            # honest is never returned, so no client can show or mail it.
            email=None if local_owner else user.email,
            display_name=user.display_name,
            email_verified=user.email_verified,
            local_owner=local_owner,
        )
        if user
        else None,
        tenant=dict(id=str(tenant.id), name=tenant.name, kind=tenant.kind) if tenant else None,
        memberships=[
            dict(tenant_id=str(tenant.id), name=tenant.name, role=member.role)
            for member, tenant in memberships
        ],
        # Same rule as actor_for_user and admin.service.require_operator: operator flag plus an
        # active membership in the session's tenant. Anyone else gets an empty list.
        permissions=sorted(OPERATOR_PERMISSIONS) if user and user.is_operator and tenant else [],
        csrf_token=record.csrf_token,
    )


def set_cookie(response, request, token):
    response.set_cookie(
        "mt_session",
        token,
        httponly=True,
        secure=not request.app.state.settings.insecure_loopback_cookies,
        samesite="lax",
        path="/",
        max_age=86400,
    )
    response.headers["Cache-Control"] = "no-store"


def issue_session_cookie(response, request, session, token):
    """Hand the browser a token only once the row it names is committed.

    The next request may arrive the moment this response lands: the shell reads
    /ui/context right after sign-in, and the sign-in page posts /auth/login with the
    cookie it just got from /auth/session. While the insert is still open in this
    request's transaction those reads answer 401 for a session that already exists,
    so the commit has to happen before the bytes leave.
    """
    session.commit()
    set_cookie(response, request, token)


def _desktop_local_session(request, session):
    """Return a new session for this install's local owner, or None when not allowed.

    The flag is the desktop runtime's, read from the process environment; a request
    cannot set it. The caller must also present this install's desktop secret:
    loopback proves the machine, the secret proves the shell. The caller builds
    the view and commits: the read after this one must see a committed row, not
    an open insert.
    """
    if not request.app.state.settings.desktop_local_auth:
        return None
    # Only this machine's own web server may sign in this way. A desktop install binds its
    # API to loopback; if it were ever exposed on a LAN, a remote caller still gets nothing.
    if client_ip(request) not in {"127.0.0.1", "::1", "::ffff:127.0.0.1"}:
        return None
    # Any local process can call from loopback, so loopback alone is not
    # authority: the shell presents the per-install secret only it holds
    # (settings refuse to offer this path at all without one).
    presented = request.headers.get("x-mytutoros-desktop-secret", "")
    expected = request.app.state.settings.desktop_local_secret or ""
    if not expected or not hmac.compare_digest(presented, expected):
        return None
    owner = ensure_local_owner(session)
    if owner is None:
        return None
    user, tenant = owner
    old = request.cookies.get("mt_session")
    if old:
        try:
            load_session(session, old).revoked_at = utcnow()
        except PlatformError:
            pass
    return create_session(session, user, tenant)


def resolve_session_record(request, session):
    """The session record behind GET /auth/session, creating one when needed.

    Returns ``(record, token)``: the token is the just-created session's
    credential when this read created it (the caller issues the cookie), or
    ``None`` when the presented cookie already named a live session. Shared
    with GET /ui/bootstrap so both reads resolve — and create — the session
    in exactly the same way, local-owner path included.
    """
    token = None
    try:
        record = load_session(session, request.cookies.get("mt_session"))
        if not record.user_id:
            # An anonymous cookie from before the install went local: replace it with the
            # local owner's session. Without the flag this leaves today's response alone.
            local = _desktop_local_session(request, session)
            if local is not None:
                record, token = local
    except PlatformError:
        local = _desktop_local_session(request, session)
        if local is not None:
            record, token = local
        else:
            # Every session row needs a bound: count only creations, never reuse of a live session.
            _enforce_limits(
                request,
                (
                    f"anon-session:{_client_ip(request)}",
                    request.app.state.settings.anonymous_sessions_per_hour,
                    HOUR,
                ),
            )
            record, token = create_session(session)
    return record, token


def session_view_for_request(request, session, record):
    """The /auth/session view for ``record``, honoring an X-Tenant-ID selection."""
    if record.user_id and request.headers.get("x-tenant-id"):
        from mytutoros.platform.identity.service import actor_for_user

        try:
            selected = UUID(request.headers["x-tenant-id"])
        except ValueError as exc:
            raise PlatformError("validation_error") from exc
        actor_for_user(session, record.user_id, selected, record.id)
        return session_view(session, AuthSessionView(record, selected))
    return session_view(session, record)


@router.get("/auth/session")
def current_session(request: Request, response: Response, session=Depends(get_session)):
    record, token = resolve_session_record(request, session)
    response.headers["Cache-Control"] = "no-store"
    view = session_view_for_request(request, session, record)
    # The next request may arrive the moment this response lands; commit before it does.
    if token is not None:
        issue_session_cookie(response, request, session, token)
    return view


class AuthSessionView:
    def __init__(self, record, tenant_id):
        self.user_id, self.tenant_id, self.csrf_token = record.user_id, tenant_id, record.csrf_token


def establish(request, response, session, user, tenant):
    old = load_session(session, request.cookies.get("mt_session"))
    old.revoked_at = utcnow()
    record, token = create_session(session, user, tenant)
    view = session_view(session, record)
    issue_session_cookie(response, request, session, token)
    return view


@router.post("/auth/signup", status_code=201)
def signup_route(body: Signup, request: Request, response: Response, session=Depends(get_session)):
    check_csrf(request, session)
    _enforce_limits(request, (f"signup-ip:{_client_ip(request)}", 5, HOUR))
    settings = request.app.state.settings
    if settings.turnstile_verify_signup:
        # The new flag owns the server-side check, so a token is verified at most once even
        # when the widget's challenge is also on for this deployment.
        outcome = asyncio.run(
            challenge.verify_signup_token(body.challenge_token or "", _client_ip(request), settings)
        )
        if outcome == challenge.UNAVAILABLE:
            raise PlatformError(
                "service_unavailable",
                "The sign-up security check is unavailable. Try again.",
            )
        if outcome != challenge.VERIFIED:
            raise PlatformError("challenge_failed", "Sign-up challenge failed", status_code=403)
    elif settings.signup_challenge == "turnstile":
        passed = asyncio.run(
            challenge.verify_turnstile(body.challenge_token or "", _client_ip(request), settings)
        )
        if not passed:
            raise PlatformError("challenge_failed", "Sign-up challenge failed", status_code=403)
    if body.age_confirmed is not True:
        raise PlatformError(
            "age_requirement_not_met",
            consent_service.MINIMUM_AGE_MESSAGE,
            status_code=403,
        )
    account, tenant = signup(session, body.email, body.password, body.display_name, settings)
    if tenant is not None:
        consent_service.record_signup(
            session,
            account.id,
            optional=set(body.optional_consents),
            age_confirmed=True,
        )
    adapter_configured = getattr(request.app.state, "email_adapter", None) is not None
    if tenant is None:
        # The address is taken: tell its owner. The caller gets no account either way.
        if adapter_configured:
            send_identity_email(request, account, None, "already_registered")
    elif adapter_configured:
        send_identity_email(
            request, account, issue_identity_token(session, account, "verification"), "verification"
        )
    # Sign-up never authenticates, so GET /auth/session cannot reveal whether the address exists.
    view = establish(request, response, session, None, None)
    return {"status": "check_email", "csrf_token": view["csrf_token"]}


@router.post("/auth/login")
def login_route(
    body: Credentials, request: Request, response: Response, session=Depends(get_session)
):
    check_csrf(request, session)
    email_key = digest(body.email.strip().casefold())
    # Sign-in limits key on the source prefix (IPv6 /64, IPv4 unchanged) so one address
    # block cannot mint a fresh budget per address (item 217).
    source = source_key(_client_ip(request))
    _enforce_limits(request, (f"login-ip:{source}", 10, SIGN_IN_WINDOW))
    # The lock is per (account, source), not per account (item 217 decision): the failure
    # count stays per account and still drives when locks start and how long they last, but
    # a lock only ever refuses attempts from the source that earned it. One wrong password
    # after a lock expires therefore re-locks only its own source; an attacker naming the
    # victim's e-mail from rotating addresses cannot keep the victim locked out, and the
    # victim's correct password from an unlocked source always goes through. Attempts
    # refused by a lock are not counted, as before. Residual: an attacker sharing the
    # victim's source prefix (same /64 or NAT) shares the victim's lock.
    limiter = request.app.state.rate_limiter
    fail_key = f"signin-fail:{email_key}"
    lock_key = f"signin-lock:{email_key}:{source}"
    locked_for = limiter.lock_remaining(lock_key)
    if locked_for:
        raise _sign_in_locked(locked_for)
    try:
        user, tenant = authenticate(session, body.email, body.password)
    except PlatformError as exc:
        if exc.code != "unauthenticated":
            raise
        # Only wrong passwords count. The eleventh one starts a lock, on this source,
        # that doubles up to 30 seconds as the account-wide count climbs.
        failures = limiter.count_failure(fail_key, SIGN_IN_WINDOW)
        if failures <= SIGN_IN_FAILURES_BEFORE_LOCK:
            raise
        delay = lock_seconds(failures)
        limiter.start_lock(lock_key, delay)
        raise _sign_in_locked(delay) from exc
    limiter.clear(fail_key, lock_key)
    return establish(request, response, session, user, tenant)


def _sign_in_locked(seconds):
    return PlatformError(
        "rate_limited",
        "Too many attempts. Try again later.",
        details={"retry_after_seconds": seconds},
    )


@router.post("/auth/logout", status_code=204)
def logout(request: Request, session=Depends(get_session), actor=Depends(require_actor)):
    load_session(session, request.cookies.get("mt_session")).revoked_at = utcnow()
    response = Response(status_code=204)
    response.delete_cookie(
        "mt_session",
        path="/",
        httponly=True,
        secure=not request.app.state.settings.insecure_loopback_cookies,
        samesite="lax",
    )
    return response


GOOGLE_COOKIE = "mt_google"


def _google_settings(request):
    settings = request.app.state.settings
    # The secret is optional: a Desktop-app client is a public client and signs in with PKCE.
    # Only the client ID and the key that seals the state cookie are required.
    if not (settings.google_client_id and settings.signing_key):
        raise PlatformError("service_unavailable", "Google sign-in is not configured")
    return settings


def _google_redirect_uri(settings):
    return settings.public_base_url.rstrip("/") + "/api/v1/auth/google/callback"


@router.get("/auth/google/start")
def google_start(request: Request, consent: int = 0):
    settings = _google_settings(request)
    discovery = google.fetch_discovery()
    state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    verifier, challenge = google.new_pkce_pair()
    redirect_uri = _google_redirect_uri(settings)
    url = google.authorization_url(discovery, settings, state, nonce, challenge, redirect_uri)
    response = RedirectResponse(url, status_code=302)
    response.set_cookie(
        GOOGLE_COOKIE,
        google.seal_state(state, nonce, verifier, settings.signing_key, consent=bool(consent)),
        max_age=google.STATE_TTL_SECONDS,
        httponly=True,
        secure=not settings.insecure_loopback_cookies,
        samesite="lax",
        path=callback_path_for(redirect_uri),
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@router.get("/auth/google/callback")
def google_callback(
    request: Request, code: str = "", state: str = "", session=Depends(get_session)
):
    settings = _google_settings(request)
    sealed = google.open_state(request.cookies.get(GOOGLE_COOKIE), settings.signing_key)
    if sealed is None or not code or not hmac.compare_digest(sealed["state"], state):
        raise PlatformError("invalid_state", "Sign-in expired or invalid. Start again.", 400)
    discovery = google.fetch_discovery()
    redirect_uri = _google_redirect_uri(settings)
    tokens = google.exchange_code(discovery, settings, code, sealed["verifier"], redirect_uri)
    claims = google.verify_id_token(
        tokens.get("id_token", ""),
        google.fetch_jwks(discovery),
        settings.google_client_id,
        sealed["nonce"],
    )
    if claims.get("email_verified") is not True:
        raise PlatformError(
            "google_email_unverified", "Google account email is not verified", status_code=403
        )
    # Email-match linking to an existing account requires step-up proof: the
    # authenticated session this callback arrived with, when it belongs to
    # that same account. An invalid or anonymous cookie resolves to nobody.
    authenticated_user_id = None
    session_token = request.cookies.get("mt_session")
    if session_token:
        try:
            authenticated_user_id = load_session(session, session_token).user_id
        except PlatformError:
            authenticated_user_id = None
    try:
        user, tenant = google.sign_in_user(
            session,
            claims,
            settings,
            authenticated_user_id=authenticated_user_id,
            consent=bool(sealed.get("consent")),
        )
    except PlatformError as exc:
        if exc.code != "age_requirement_not_met":
            raise
        # A brand-new Google account needs the 18+/terms confirmation first.
        # Send the person to the sign-up page that shows those boxes rather
        # than a JSON error a browser navigation cannot explain.
        response = RedirectResponse(
            settings.public_base_url.rstrip("/") + "/signup?error=age_requirement_not_met",
            status_code=302,
        )
        response.delete_cookie(GOOGLE_COOKIE, path=callback_path_for(redirect_uri))
        response.headers["Cache-Control"] = "no-store"
        return response
    response = RedirectResponse(settings.public_base_url.rstrip("/") + "/", status_code=302)
    old = request.cookies.get("mt_session")
    if old:
        try:
            load_session(session, old).revoked_at = utcnow()
        except PlatformError:
            pass
    record, token = create_session(session, user, tenant)
    issue_session_cookie(response, request, session, token)
    response.delete_cookie(GOOGLE_COOKIE, path=callback_path_for(redirect_uri))
    return response


def send_identity_email(request, user, token, purpose):
    adapter = getattr(request.app.state, "email_adapter", None)
    if adapter is None:
        raise PlatformError("service_unavailable", "Local email adapter is not configured")
    adapter.send(user.email, purpose, token)


@router.post("/auth/verification/request", status_code=202)
def verify_request(request: Request, session=Depends(get_session), actor=Depends(require_actor)):
    _enforce_limits(request, (f"verify:{actor.user_id}", 3, HOUR))
    user = session.get(User, actor.user_id)
    send_identity_email(
        request, user, issue_identity_token(session, user, "verification"), "verification"
    )
    return {"status": "accepted"}


@router.post("/auth/verification/confirm")
def verify_confirm(body: TokenRequest, request: Request, session=Depends(get_session)):
    check_csrf(request, session)
    consume_identity_token(session, body.token, "verification")
    # The app reads the session and can upload next. Commit before the response is sent;
    # otherwise that read can still see email_verified=False for about 0.3 s (measured),
    # because the session dependency commits after the response, not before it.
    session.commit()
    return {"status": "verified"}


@router.post("/auth/recovery/request", status_code=202)
def recovery_request(body: EmailRequest, request: Request, session=Depends(get_session)):
    check_csrf(request, session)
    if getattr(request.app.state, "email_adapter", None) is None:
        raise PlatformError("service_unavailable", "Local email adapter is not configured")
    _enforce_limits(request, (f"recovery:{digest(body.email.strip().casefold())}", 5, HOUR))
    user = session.scalar(
        select(User).where(
            User.email == body.email.strip().casefold(),
            User.deleted_at.is_(None),
            User.disabled.is_(False),
        )
    )
    if user:
        send_identity_email(
            request, user, issue_identity_token(session, user, "recovery"), "recovery"
        )
    return {"status": "accepted"}


@router.post("/auth/recovery/confirm")
def recovery_confirm(body: Recovery, request: Request, session=Depends(get_session)):
    check_csrf(request, session)
    consume_identity_token(session, body.token, "recovery", body.password)
    # The sign-in that follows this response must see the new password hash.
    session.commit()
    return {"status": "accepted"}


@router.get("/workspaces")
def workspaces(session=Depends(get_session), actor=Depends(require_actor)):
    rows = session.execute(
        select(Membership, Tenant)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.user_id == actor.user_id, Membership.revoked_at.is_(None))
    ).all()
    return {
        "items": [
            dict(id=str(tenant.id), name=tenant.name, kind=tenant.kind, role=member.role)
            for member, tenant in rows
        ],
        "next_cursor": None,
    }


@router.post("/workspaces", status_code=201)
def create_workspace(
    body: WorkspaceRequest, session=Depends(get_session), actor=Depends(require_actor)
):
    if body.kind != "organization":
        raise PlatformError("validation_error")
    tenant = Tenant(name=body.name.strip(), kind="organization")
    session.add(tenant)
    session.flush()
    session.add(Membership(user_id=actor.user_id, tenant_id=tenant.id, role="owner"))
    return dict(id=str(tenant.id), name=tenant.name, kind=tenant.kind, role="owner")


@router.post("/workspaces/switch")
def switch_workspace(
    body: WorkspaceSwitch,
    request: Request,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    membership = session.scalar(
        select(Membership).where(
            Membership.user_id == actor.user_id,
            Membership.tenant_id == body.tenant_id,
            Membership.revoked_at.is_(None),
        )
    )
    if membership is None:
        raise PlatformError("not_found")
    record = load_session(session, request.cookies.get("mt_session"))
    record.tenant_id = body.tenant_id
    return session_view(session, record)


def register(registry):
    registry.register_domain("identity", router, {}, {})
