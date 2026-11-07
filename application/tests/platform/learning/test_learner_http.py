"""Learner read endpoints over HTTP: auth gate, response shape, and per-learner isolation."""

from datetime import timedelta

from fastapi.testclient import TestClient

from mytutoros.platform.identity.models import utcnow

NEW_READ_PATHS = (
    "/api/v1/me/streak",
    "/api/v1/plans/today",
    "/api/v1/enrollments?summary=true",
    "/api/v1/mastery/topics",
    "/api/v1/recommendations",
    "/api/v1/notifications",
    "/api/v1/notifications/unread-count",
    "/api/v1/search?q=intro",
)


def test_new_read_endpoints_refuse_anonymous_callers(learner_http):
    app = learner_http.app()
    with TestClient(app) as anonymous:
        for path in NEW_READ_PATHS:
            response = anonymous.get(path)
            assert response.status_code == 401, path
            assert response.json()["code"] == "unauthenticated", path


def test_learner_dashboard_endpoints_return_the_documented_shapes(learner_http):
    app = learner_http.app()
    email, other_email = learner_http.email(), learner_http.email()
    with TestClient(app) as learner, TestClient(app) as other:
        headers = learner_http.account(learner, email)
        other_headers = learner_http.account(other, other_email)
        course = learner_http.course(learner, headers)
        release_id = learner_http.publish(learner, headers, course)
        enrolled = learner.post(
            "/api/v1/enrollments",
            json={"release_id": release_id},
            headers={**headers, "Idempotency-Key": "enroll-dashboard"},
        )
        assert enrolled.status_code == 201, enrolled.text
        enrollment_id = enrolled.json()["id"]

        today = utcnow().date()
        goal = learner.post(
            "/api/v1/goals",
            json={
                "title": "Algebra",
                "enrollment_id": enrollment_id,
                "target_date": (today + timedelta(days=5)).isoformat(),
                "priority": 1,
            },
            headers=headers,
        )
        assert goal.status_code == 201, goal.text
        proposal = learner.post(
            f"/api/v1/goals/{goal.json()['id']}/proposals",
            json={"availability": [{"date": today.isoformat(), "minutes": 30}]},
            headers=headers,
        )
        assert proposal.status_code == 201, proposal.text
        plan_id = proposal.json()["id"]
        accepted = learner.post(
            f"/api/v1/plans/{plan_id}/accept",
            headers={**headers, "If-Match": '"1"', "Idempotency-Key": "accept-dashboard"},
        )
        assert accepted.status_code == 200, accepted.text
        attempt = learner.post(
            f"/api/v1/enrollments/{enrollment_id}/attempts",
            json={
                "lesson_id": course["lesson"],
                "block_id": course["block"],
                "response": {"value": True},
            },
            headers={**headers, "Idempotency-Key": "attempt-dashboard"},
        )
        assert attempt.status_code == 200, attempt.text

        streak = learner.get("/api/v1/me/streak", headers=headers).json()
        assert streak["current_days"] == 1 and streak["longest_days"] == 1
        assert len(streak["week"]) == 7
        assert streak["week"][-1] == {"date": today.isoformat(), "active": True}

        items = learner.get("/api/v1/plans/today", headers=headers).json()
        assert [(item["plan_id"], item["date"], item["kind"], item["title"]) for item in items] == [
            (plan_id, today.isoformat(), "lesson", "Intro")
        ]

        summary = learner.get("/api/v1/enrollments?summary=true", headers=headers).json()
        row = summary["items"][0]
        assert row["current_lesson_title"] == "Intro"
        assert row["module_title"] == "Start"
        assert row["percent"] == 0
        assert row["last_activity_at"] is not None
        assert row["counts"] == {"modules": 1, "lessons": 1, "assessments": 1}
        plain = learner.get("/api/v1/enrollments", headers=headers).json()["items"][0]
        assert "counts" not in plain

        assert learner.get("/api/v1/mastery/topics", headers=headers).json() == [
            {"topic": "Start", "level": "strong", "score": 1.0}
        ]

        goals = learner.get("/api/v1/goals", headers=headers).json()["items"]
        assert goals[0]["status"] == "active"
        assert goals[0]["progress"] == {"done": 0, "total": 1}

        recommendations = learner.get("/api/v1/recommendations", headers=headers).json()
        assert recommendations[0] == {
            "kind": "lesson",
            "ref": course["lesson"],
            "reason": "Continue Intro",
        }

        # The other learner sees none of this.
        assert other.get("/api/v1/plans/today", headers=other_headers).json() == []
        assert other.get("/api/v1/enrollments?summary=true", headers=other_headers).json() == {
            "items": [],
            "next_cursor": None,
        }
        assert other.get("/api/v1/me/streak", headers=other_headers).json()["current_days"] == 0
        assert other.get("/api/v1/mastery/topics", headers=other_headers).json() == []
