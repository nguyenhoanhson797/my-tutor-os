"""The three identity mail templates. No caller-supplied subject or body.

These strings must stay byte-for-byte equal to
``mytutoros.platform.identity.email.identity_message``; a monolith test asserts
that equality, so a drift fails locally rather than silently changing mail.
"""

PURPOSES = ("verification", "recovery", "already_registered")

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


def render(purpose: str, token: str) -> tuple[str, str]:
    """Subject and body for one purpose. The token is the only variable."""
    try:
        subject, body = _TEMPLATES[purpose]
    except KeyError as exc:
        raise ValueError("unknown template") from exc
    return subject, body.format(token=token)
