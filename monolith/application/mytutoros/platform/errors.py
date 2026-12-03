class PlatformError(Exception):
    def __init__(
        self,
        code: str,
        message: str | None = None,
        status_code: int | None = None,
        details: dict | None = None,
    ):
        self.code = code
        self.message = message or code.replace("_", " ").capitalize()
        self.status_code = status_code or {
            "unauthenticated": 401,
            "forbidden": 403,
            "not_found": 404,
            "conflict": 409,
            "idempotency_conflict": 409,
            "revision_conflict": 412,
            "validation_error": 422,
            "listing_checks_failed": 422,
            "rate_limited": 429,
            "service_unavailable": 503,
            "provider_unavailable": 503,
            "agent_engine_unavailable": 503,
        }.get(code, 400)
        self.details = details or {}
        super().__init__(self.message)
