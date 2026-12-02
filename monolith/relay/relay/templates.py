"""The three identity mail templates. No caller-supplied subject or body.

With only a token the relay renders the historical token-only bodies. When the
client also sends its ``base_url`` the relay renders the link-bearing bodies the
monolith's ``identity_message`` sends: verification carries a one-time link to
``<base>/verify-email?token=…`` and recovery carries the sign-in page plus the
token (the web app takes the recovery token in a form, never in the address).
The link construction must stay byte-for-byte equal to
``mytutoros.platform.identity.links`` and these strings to
``identity_message``; tests on both sides assert that, so a drift fails locally
rather than silently changing mail.

The relay never imports the monolith; the equality is pinned by tests, not by
sharing code.
"""

import urllib.parse

PURPOSES = ("verification", "recovery", "already_registered")

# The paths the web app answers on. Mirrors monolith links.py; its test checks
# them against the web app's routes.
VERIFICATION_PATH = "/verify-email"
VERIFICATION_TOKEN_PARAM = "token"
SIGN_IN_PATH = "/signin"

_TEMPLATES = {
    "verification": (
        "My Tutor OS verification",
        "Use this single-use token within 30 minutes:\n{token}",
    ),
    "recovery": (
        "My Tutor OS recovery",
        "Use this single-use token within 30 minutes:\n{token}",
    ),
    "already_registered": (
        "My Tutor OS: account already exists",
        (
            "An account already exists for this address. Sign in, or use password "
            "recovery if you forgot your password. No action is needed otherwise."
        ),
    ),
}

_LINK_TEMPLATES = {
    "verification": (
        "My Tutor OS verification",
        (
            "Open this link within 30 minutes to verify your email address. "
            "It works once:\n{link}"
        ),
    ),
    "recovery": (
        "My Tutor OS recovery",
        (
            "To reset your password within 30 minutes, open {signin}, choose "
            '"Forgot password?", then "I have a recovery token", and enter this '
            "single-use token:\n{token}"
        ),
    ),
}


def verification_link(base_url: str, token: str) -> str:
    """Byte-equal to monolith links.verification_link (same query quoting)."""
    query = urllib.parse.urlencode(
        {VERIFICATION_TOKEN_PARAM: token}, quote_via=urllib.parse.quote
    )
    return base_url.strip().rstrip("/") + VERIFICATION_PATH + "?" + query


def sign_in_link(base_url: str) -> str:
    """Byte-equal to monolith links.sign_in_link."""
    return base_url.strip().rstrip("/") + SIGN_IN_PATH


def render(purpose: str, token: str, base_url: str | None = None) -> tuple[str, str]:
    """Subject and body for one purpose.

    ``base_url=None`` keeps the historical token-only body (old clients). With a
    base URL, verification and recovery render exactly what the SMTP path
    renders for the same ``public_base_url``.
    """
    if purpose == "already_registered":
        return _TEMPLATES[purpose]
    if base_url is None:
        try:
            subject, body = _TEMPLATES[purpose]
        except KeyError as exc:
            raise ValueError("unknown template") from exc
        return subject, body.format(token=token)
    try:
        subject, body = _LINK_TEMPLATES[purpose]
    except KeyError as exc:
        raise ValueError("unknown template") from exc
    if purpose == "verification":
        return subject, body.format(link=verification_link(base_url, token))
    return subject, body.format(signin=sign_in_link(base_url), token=token)
