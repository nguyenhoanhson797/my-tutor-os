"""The client address used for rate limits, honouring X-Forwarded-For only from the trusted proxy."""


def client_ip(request):
    peer = request.client.host if request.client else "unknown"
    trusted = request.app.state.settings.trusted_proxy
    forwarded = request.headers.get("x-forwarded-for", "")
    if trusted and peer == trusted and forwarded:
        # The trusted proxy appends the address it saw, so the last entry is the real client.
        return forwarded.split(",")[-1].strip() or peer
    return peer
