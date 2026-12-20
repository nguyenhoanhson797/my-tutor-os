"""Google OpenID Connect sign-in: sealed state, PKCE, id_token checks, account linking."""

import base64
import hashlib
import hmac
import json
import secrets
import time
from urllib.parse import urlencode
from uuid import UUID

from authlib.jose import JsonWebKey, jwt
from authlib.jose.errors import JoseError
import httpx
from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity import allowlist
from mytutoros.platform.identity.models import ExternalIdentity, Membership, Tenant, User
from mytutoros.platform.identity.security import hash_password
from mytutoros.platform.identity.service import actor_for_user

DISCOVERY_URL = "https://accounts.google.com/.well-known/openid-configuration"
ISSUERS = frozenset({"https://accounts.google.com", "accounts.google.com"})
PROVIDER = "google"
STATE_TTL_SECONDS = 600
_discovery_cache = {}


def fetch_discovery():
    if "document" not in _discovery_cache:
        try:
            response = httpx.get(DISCOVERY_URL, timeout=10)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise PlatformError("provider_unavailable", "Google sign-in is unavailable") from exc
        _discovery_cache["document"] = response.json()
    return _discovery_cache["document"]


def fetch_jwks(discovery):
    try:
        response = httpx.get(discovery["jwks_uri"], timeout=10)
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise PlatformError("provider_unavailable", "Google sign-in is unavailable") from exc
    return response.json()


def exchange_code(discovery, settings, code, verifier, redirect_uri):
    # A Desktop-app client is a public client: PKCE proves possession, and Google rejects a
    # client_secret that was never issued to it. A web client keeps sending its secret.
    payload = {
        "code": code,
        "client_id": settings.google_client_id,
        "code_verifier": verifier,
        "grant_type": "authorization_code",
        "redirect_uri": redirect_uri,
    }
    if settings.google_client_secret:
        payload["client_secret"] = settings.google_client_secret
    try:
        response = httpx.post(discovery["token_endpoint"], data=payload, timeout=10)
    except httpx.HTTPError as exc:
        raise PlatformError("provider_unavailable", "Google sign-in is unavailable") from exc
    if response.status_code != 200:
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401)
    return response.json()


def _b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _mac(body, key):
    return _b64(hmac.new(key.encode(), body.encode(), hashlib.sha256).digest())


def seal_state(state, nonce, verifier, key, now=None, consent=False):
    payload = {
        "state": state,
        "nonce": nonce,
        "verifier": verifier,
        "consent": bool(consent),
        "exp": int(now or time.time()) + STATE_TTL_SECONDS,
    }
    body = _b64(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode())
    return f"{body}.{_mac(body, key)}"


def open_state(value, key, now=None):
    if not value or "." not in value:
        return None
    body, mac = value.rsplit(".", 1)
    if not hmac.compare_digest(mac, _mac(body, key)):
        return None
    try:
        payload = json.loads(_unb64(body))
    except ValueError:
        return None
    if not isinstance(payload, dict) or payload.get("exp", 0) <= (now or time.time()):
        return None
    return payload


def new_pkce_pair():
    verifier = secrets.token_urlsafe(64)
    return verifier, _b64(hashlib.sha256(verifier.encode()).digest())


def authorization_url(discovery, settings, state, nonce, challenge, redirect_uri):
    query = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )
    return f"{discovery['authorization_endpoint']}?{query}"


def verify_id_token(id_token, jwks, client_id, nonce):
    try:
        claims = jwt.decode(id_token, JsonWebKey.import_key_set(jwks))
        claims.validate()
    except (JoseError, ValueError) as exc:
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401) from exc
    audience = claims.get("aud")
    audiences = audience if isinstance(audience, list) else [audience]
    if (
        claims.get("iss") not in ISSUERS
        or client_id not in audiences
        or claims.get("nonce") != nonce
    ):
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401)
    return dict(claims)


def _new_personal_account(session, email, display_name):
    user = User(
        email=email,
        password_hash=hash_password(secrets.token_urlsafe(32)),
        display_name=display_name,
        email_verified=True,
    )
    tenant = Tenant(name=display_name, kind="personal")
    session.add_all([user, tenant])
    session.flush()
    session.add(Membership(user_id=user.id, tenant_id=tenant.id, role="owner"))
    session.flush()
    return user


def _link(session, user, subject, email):
    session.add(
        ExternalIdentity(user_id=user.id, provider=PROVIDER, subject=subject, email_at_link=email)
    )
    session.flush()


def sign_in_user(session, claims, settings=None, *, authenticated_user_id=None, consent=False):
    subject = str(claims["sub"])
    email = str(claims.get("email", "")).strip().casefold()
    if "@" not in email or len(email) > 320:
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401)
    identity = session.scalar(
        select(ExternalIdentity).where(
            ExternalIdentity.provider == PROVIDER, ExternalIdentity.subject == subject
        )
    )
    if identity is not None:
        user = session.get(User, identity.user_id, populate_existing=True)
    else:
        user = session.scalar(select(User).where(User.email == email))
        if user is not None:
            if not user.email_verified:
                raise PlatformError(
                    "account_link_required",
                    "Verify your existing account before linking Google",
                    status_code=409,
                )
            if authenticated_user_id is None or authenticated_user_id != user.id:
                # Binding a new Google subject to an existing account by
                # email match needs step-up proof: an authenticated session
                # for that same account (the router resolves it from
                # mt_session). A provider-verified email alone never links —
                # whoever holds a Google account for the address would
                # otherwise take the local account with it.
                raise PlatformError(
                    "account_link_required",
                    "Sign in to your existing account before linking Google",
                    status_code=409,
                )
            _link(session, user, subject, email)
        else:
            # A first sign-in creates an account, so it walks the same invite gate as
            # POST /auth/signup. An existing account is only linked, never created, and is
            # answered exactly as before.
            gated = settings is not None and allowlist.invite_only(settings)
            if gated:
                allowlist.require_invite(session, email)
            # Imported here to keep this module out of the consent service's
            # import graph. (Item 544.)
            from mytutoros.platform.consent import service as consent_service

            if consent is not True:
                # A first Google sign-in creates an account, so it needs the same
                # confirmed 18+/terms consent the email path requires before
                # anything is created.
                raise PlatformError(
                    "age_requirement_not_met",
                    consent_service.MINIMUM_AGE_MESSAGE,
                    status_code=403,
                )
            name = str(claims.get("name") or email.split("@")[0]).strip()[:120] or "Learner"
            user = _new_personal_account(session, email, name)
            _link(session, user, subject, email)
            if gated:
                allowlist.consume_invite(session, email, user.id)
            consent_service.record_signup(session, user.id, optional=set(), age_confirmed=True)
    if user is None or user.disabled or user.deleted_at:
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401)
    tenant_id = session.scalar(
        select(Membership.tenant_id)
        .where(Membership.user_id == user.id, Membership.revoked_at.is_(None))
        .order_by(Membership.id)
    )
    if tenant_id is None:
        raise PlatformError("unauthenticated", "Google sign-in failed", status_code=401)
    actor_for_user(session, user.id, tenant_id, UUID(int=0))
    tenant = session.get(Tenant, tenant_id)
    return user, tenant
