"""Server-side Cloudflare Turnstile verification for sign-up. Fails closed."""

import logging

import httpx

SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

# Outcomes of the sign-up check, named so the route can refuse each case in its own words.
VERIFIED = "verified"
MISSING_TOKEN = "missing_token"
REJECTED = "rejected"
UNAVAILABLE = "unavailable"

logger = logging.getLogger(__name__)


def _http_client():
    return httpx.AsyncClient(timeout=10)


async def verify_signup_token(token, remote_ip, settings, client=None):
    """Check a sign-up token with Cloudflare and name the outcome.

    The token and the secret are never logged. A network failure or an unusable
    answer is ``UNAVAILABLE`` (the reason is logged); a completed check that
    Cloudflare did not accept is ``REJECTED``.
    """
    if not token:
        return MISSING_TOKEN
    if not settings.turnstile_secret_key:
        # create_app refuses this combination at boot; fail closed if it is reached anyway.
        return UNAVAILABLE
    data = {"secret": settings.turnstile_secret_key, "response": token}
    if remote_ip and remote_ip != "unknown":
        data["remoteip"] = remote_ip
    try:
        if client is None:
            async with _http_client() as http:
                response = await http.post(SITEVERIFY_URL, data=data)
        else:
            response = await client.post(SITEVERIFY_URL, data=data)
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError) as error:
        logger.warning("Turnstile verification unavailable: %s", type(error).__name__)
        return UNAVAILABLE
    if not isinstance(payload, dict):
        logger.warning("Turnstile verification unavailable: unexpected response body")
        return UNAVAILABLE
    return VERIFIED if payload.get("success") is True else REJECTED


async def verify_turnstile(token, remote_ip, settings, client=None):
    if not token or not settings.turnstile_secret_key:
        return False
    data = {"secret": settings.turnstile_secret_key, "response": token}
    if remote_ip and remote_ip != "unknown":
        data["remoteip"] = remote_ip
    try:
        if client is None:
            async with httpx.AsyncClient(timeout=10) as http:
                response = await http.post(SITEVERIFY_URL, data=data)
        else:
            response = await client.post(SITEVERIFY_URL, data=data)
        response.raise_for_status()
        return response.json().get("success") is True
    except (httpx.HTTPError, ValueError):
        return False
