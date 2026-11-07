"""Request-body cap: oversized JSON bodies get a 413, legal large payloads still apply."""

from fastapi.testclient import TestClient

from mytutoros.platform.app import MAX_JSON_BODY_BYTES, create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.ratelimit import RateDecision

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


class _DiscardMail:
    def send(self, address, purpose, token):
        return None


def _app(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        storage=object(),
        email_adapter=_DiscardMail(),
    )


def test_body_over_the_cap_is_rejected_with_413(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/auth/signup",
            json={"padding": "x" * (MAX_JSON_BODY_BYTES + 1)},
        )
        assert response.status_code == 413, response.text
        body = response.json()
        assert body["code"] == "payload_too_large"
        assert set(body) == {"code", "message", "details", "request_id"}
        # The rejection flows back through the correlation middleware, so the id matches.
        assert response.headers["X-Request-ID"] == body["request_id"]


def test_large_but_legal_ops_payload_still_applies(learner_http):
    app = learner_http.app()

    class _AllowAll:
        """Same methods the app calls, minus Redis."""

        def hit(self, key, limit, window_seconds):
            return RateDecision(allowed=True)

        def count_failure(self, name, window_seconds):
            return 0

        def lock_remaining(self, name):
            return 0

        def start_lock(self, name, seconds):
            return None

        def clear(self, *names):
            return None

    # No Redis here; the ops route only needs a limiter that answers.
    app.state.rate_limiter = _AllowAll()
    with TestClient(app) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        ops = [
            {
                "op": "update_lesson",
                "id": course["lesson"],
                "patch": {"title": f"Lesson {index} " + "x" * 900},
            }
            for index in range(200)
        ]
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": ops},
            headers={**headers, "If-Match": course["etag"]},
        )
        assert response.status_code == 200, response.text
        assert response.headers["ETag"]


def test_asset_upload_route_is_exempt_and_uses_its_own_cap(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/assets",
            content=b"x" * (MAX_JSON_BODY_BYTES + 1024),
            headers={"content-type": "application/octet-stream", **ORIGIN},
        )
        # Unauthenticated: the route's auth gate answers, not the JSON body cap.
        assert response.status_code == 401, response.text
