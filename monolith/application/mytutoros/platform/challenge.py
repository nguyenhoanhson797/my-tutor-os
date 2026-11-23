"""Server-side Cloudflare Turnstile verification for sign-up. Fails closed."""

import httpx

SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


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
