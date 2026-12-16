"""Every /api/v1 route refuses anonymous callers unless it is a deliberately public route."""

import re
from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.registry import PlatformRegistry
from mytutoros.platform.sharing.models import CourseInvite

PUBLIC_ROUTES = {
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/ready"),
    # Public by design: the signed-out invite pre-check (the token is the secret) and the
    # deployment probe. The integrations probe is unthrottled; guarding it is tracked separately.
    ("GET", "/api/v1/invites/{token}"),
    ("GET", "/api/v1/health/integrations"),
    ("GET", "/api/v1/auth/session"),
    # The shell gate's one-read handshake: like /auth/session it answers 200 to a
    # signed-out visitor (user null, no context) and issues the session cookie.
    ("GET", "/api/v1/ui/bootstrap"),
    ("POST", "/api/v1/auth/signup"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/logout"),
    ("GET", "/api/v1/auth/google/start"),
    ("GET", "/api/v1/auth/google/callback"),
    ("POST", "/api/v1/auth/verification/confirm"),
    ("POST", "/api/v1/auth/recovery/request"),
    ("POST", "/api/v1/auth/recovery/confirm"),
    ("GET", "/api/v1/catalog/listings"),
    ("GET", "/api/v1/catalog/listings/{listing_id}"),
    ("GET", "/api/v1/catalog/listings/{listing_id}/reviews"),
    ("GET", "/api/v1/catalog/creators/{creator_id}"),
    ("GET", "/api/v1/catalog/featured"),
    ("GET", "/api/v1/catalog/collections"),
    ("GET", "/api/v1/catalog/collections/{slug}"),
    ("GET", "/api/v1/organizations/{slug}/public"),
    ("GET", "/api/v1/paths/{path_id}"),
}


def test_every_non_public_api_route_refuses_anonymous_callers(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    # The public invite pre-check reads course_invites, which migration 0011 adds. pg_factory only
    # builds the foundation tables, so create the invite table and the course table it references.
    with pg_factory() as session:
        for model in (CourseDraft, CourseInvite):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        registry=PlatformRegistry(),
        session_factory=pg_factory,
        storage=object(),
        email_adapter=object(),
    )
    offenders, checked = [], 0
    schema_paths = app.openapi()["paths"]
    with TestClient(app, raise_server_exceptions=False) as client:
        for template, operations in schema_paths.items():
            if not template.startswith("/api/v1/"):
                continue
            path = re.sub(r"\{[^}]+\}", lambda _: str(uuid4()), template)
            for method in sorted(operations.keys() & {"get", "post", "put", "patch", "delete"}):
                method = method.upper()
                if (method, template) in PUBLIC_ROUTES:
                    continue
                checked += 1
                response = client.request(method, path, json={})
                if response.status_code not in {401, 403}:
                    offenders.append((method, template, response.status_code))
        # The web proxy forwards these legacy paths, but no legacy API is mounted here.
        legacy = [client.get(path).status_code for path in ("/api/knowledge-bases", "/files/x")]
    assert checked >= 60, checked
    assert offenders == [], offenders
    assert legacy == [404, 404], legacy
