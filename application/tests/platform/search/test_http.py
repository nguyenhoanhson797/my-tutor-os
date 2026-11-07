"""Search over HTTP: what each caller may read, and nothing else."""

from fastapi.testclient import TestClient

EMPTY = {"courses": [], "lessons": [], "catalog": []}


def test_search_hides_drafts_unapproved_listings_and_unreadable_courses(learner_http):
    app = learner_http.app()
    owner_email, learner_email = learner_http.email(), learner_http.email()
    with TestClient(app) as owner, TestClient(app) as learner:
        owner_headers = learner_http.account(owner, owner_email)
        learner_headers = learner_http.account(learner, learner_email)

        # A draft that is never published, then a published course with a listing.
        learner_http.course(owner, owner_headers, title="Secret draft")
        public = learner_http.course(owner, owner_headers, title="Public course")
        release_id = learner_http.publish(owner, owner_headers, public)
        listing = owner.post(
            "/api/v1/catalog/listings",
            json={"release_id": release_id, "category": "math", "language": "en"},
            headers=owner_headers,
        )
        assert listing.status_code == 201, listing.text

        # Owner drafts stay out of search, even for their owner.
        assert owner.get("/api/v1/search?q=secret", headers=owner_headers).json() == EMPTY
        assert learner.get("/api/v1/search?q=secret", headers=learner_headers).json() == EMPTY

        # The listing is approved at submit. The unenrolled course stays hidden.
        listed = learner.get("/api/v1/search?q=public", headers=learner_headers).json()
        assert [row["id"] for row in listed["catalog"]] == [listing.json()["id"]]
        assert listed["courses"] == [] and listed["lessons"] == []

        enrolled = learner.post(
            "/api/v1/enrollments",
            json={"release_id": release_id},
            headers={**learner_headers, "Idempotency-Key": "enroll-search"},
        )
        assert enrolled.status_code == 201, enrolled.text
        assert [
            row["title"]
            for row in learner.get("/api/v1/search?q=public", headers=learner_headers).json()[
                "courses"
            ]
        ] == ["Public course"]
        assert [
            row["title"]
            for row in learner.get("/api/v1/search?q=intro", headers=learner_headers).json()[
                "lessons"
            ]
        ] == ["Intro"]
        # The owner's draft is still hidden from the learner after enrolling elsewhere.
        assert learner.get("/api/v1/search?q=secret", headers=learner_headers).json() == EMPTY
