import os
from uuid import UUID, uuid4

import pytest
import redis
from sqlalchemy import text

from mytutoros.platform import models, ratelimit
from mytutoros.platform.database import make_engine, make_session_factory
from mytutoros.platform.registry import PlatformRegistry

# One rate-limit key prefix per pytest process. Suites that share a Redis then never clear each
# other's limits. This runs at conftest import, before test modules import KEY_PREFIX, so they
# see the same value.
ratelimit.KEY_PREFIX = f"mt:rl:{uuid4().hex}:"


@pytest.fixture
def pg_factory():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL") or os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit real PostgreSQL test URL required")
    schema = "test_platform_" + uuid4().hex
    admin = make_engine(url)
    with admin.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = make_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    with engine.begin() as connection:
        for table in models.FOUNDATION_TABLES:
            table.create(connection)
        from importlib import import_module

        from alembic.migration import MigrationContext
        from alembic.operations import Operations

        with Operations.context(MigrationContext.configure(connection)):
            import_module("platform_migrations.versions.0008_operations").upgrade()
    # Signup writes consent evidence, so every schema that can sign up carries its table.
    from mytutoros.platform.consent.models import ConsentRecord, RightsRequest
    from mytutoros.platform.ratelimit_store import RateLimitWindow

    with engine.begin() as connection:
        ConsentRecord.__table__.create(connection, checkfirst=True)
        RightsRequest.__table__.create(connection, checkfirst=True)
        # The free profile keeps rate limits in PostgreSQL, so a schema that serves requests
        # carries that table too.
        RateLimitWindow.__table__.create(connection, checkfirst=True)
    yield make_session_factory(engine)
    engine.dispose()
    with admin.begin() as connection:
        connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    admin.dispose()


@pytest.fixture
def pg_session(pg_factory):
    with pg_factory() as session:
        session.info["platform_registry"] = PlatformRegistry()
        yield session
        session.rollback()


@pytest.fixture(autouse=True)
def local_signup_challenge_off(monkeypatch):
    # Production defaults to Turnstile. Local tests opt out explicitly and never call Cloudflare.
    monkeypatch.setenv("PLATFORM_SIGNUP_CHALLENGE", "off")


@pytest.fixture(autouse=True)
def maintenance_off(monkeypatch):
    # A stray PLATFORM_MAINTENANCE=true in the environment would turn every request into a 503.
    monkeypatch.setenv("PLATFORM_MAINTENANCE", "false")


@pytest.fixture(autouse=True)
def llm_prices_configured(monkeypatch):
    # A USD cap now refuses an unpriced model, by design. The suite therefore runs as a priced
    # deployment; tests that exercise the unknown-price path delete these in their own body.
    monkeypatch.setenv("PLATFORM_LLM_PRICE_IN_PER_MTOK", "2.0")
    monkeypatch.setenv("PLATFORM_LLM_PRICE_OUT_PER_MTOK", "8.0")


@pytest.fixture(autouse=True)
def clear_rate_limits():
    url = os.environ.get("PLATFORM_REDIS_URL")
    if not url:
        yield
        return
    client = redis.Redis.from_url(url)
    for key in client.scan_iter(match=ratelimit.KEY_PREFIX + "*"):
        client.delete(key)
    yield
    client.close()


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


class MemoryStorage:
    """In-memory object store, so lifecycle tests need no S3 endpoint in CI."""

    def __init__(self):
        self.objects = {}

    def put(self, key, data, mime_type):
        self.objects[key] = (data, mime_type)

    def read(self, key):
        import io

        return io.BytesIO(self.objects[key][0])

    def delete(self, key):
        self.objects.pop(key, None)


class LearnerHttp:
    """Drives the real app over HTTP: verified accounts, one quiz course, enrollments and goals."""

    ORIGIN = {"Origin": "http://localhost:3000"}
    PASSWORD = "a valid long password"

    def __init__(self, pg_factory, tmp_path):
        self.pg_factory = pg_factory
        self.tmp_path = tmp_path
        self.mail = None

    def app(self):
        from mytutoros.platform.agent.models import DraftProposal
        from mytutoros.platform.app import create_app
        from mytutoros.platform.catalog.models import (
            CatalogCollection,
            CatalogCollectionItem,
            CatalogCurationAudit,
            CatalogListing,
            CatalogReview,
            FeaturedListing,
            OrganizationProfile,
        )
        from mytutoros.platform.config import PlatformSettings
        from mytutoros.platform.courses.models import (
            CourseAudit,
            CourseDraft,
            CourseRelease,
            ReleaseAnswer,
        )
        from mytutoros.platform.learning.models import (
            Attempt,
            Enrollment,
            LearningActivity,
            LearningCommand,
            LessonProgress,
            PrivateNote,
        )
        from mytutoros.platform.mastery.models import Evidence
        from mytutoros.platform.memory.models import MemoryFact, MemoryPreference
        from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
        from mytutoros.platform.notifications.models import Notification
        from mytutoros.platform.paths.models import (
            LearningPath,
            LearningPathFollow,
            LearningPathItem,
        )
        from mytutoros.platform.planner.models import (
            Goal,
            LearningPlan,
            LearningProfile,
            PlanCommand,
        )
        from mytutoros.platform.search.models import CourseSearchDocument
        from mytutoros.platform.sharing.models import CourseGrant, CourseInvite
        from mytutoros.platform.ui.models import UiPreference

        models = (
            CourseDraft,
            CourseAudit,
            CourseRelease,
            ReleaseAnswer,
            Enrollment,
            Attempt,
            LessonProgress,
            PrivateNote,
            LearningCommand,
            LearningActivity,
            LearningProfile,
            Goal,
            LearningPlan,
            PlanCommand,
            MemoryPreference,
            MemoryFact,
            Evidence,
            CourseGrant,
            CourseInvite,
            CatalogListing,
            CatalogReview,
            LearningPath,
            LearningPathItem,
            LearningPathFollow,
            FeaturedListing,
            CatalogCollection,
            CatalogCollectionItem,
            CatalogCurationAudit,
            OrganizationProfile,
            ModerationReport,
            ModerationAudit,
            Notification,
            CourseSearchDocument,
            DraftProposal,
            UiPreference,
        )
        with self.pg_factory() as session:
            for model in models:
                model.__table__.create(session.get_bind(), checkfirst=True)
            session.commit()
        self.mail = RecordingMail()
        ledger = self.tmp_path / "deletions.jsonl"
        ledger.write_text("")
        settings = PlatformSettings(
            insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)
        )
        return create_app(
            settings,
            session_factory=self.pg_factory,
            email_adapter=self.mail,
            storage=MemoryStorage(),
        )

    def email(self):
        return f"{uuid4().hex}@example.test"

    def account(self, client, email):
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**self.ORIGIN, "X-CSRF-Token": csrf}
        created = client.post(
            "/api/v1/auth/signup",
            json={
                "email": email,
                "password": self.PASSWORD,
                "display_name": "Tester",
                "age_confirmed": True,
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        headers["X-CSRF-Token"] = created.json()["csrf_token"]
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": self.PASSWORD},
            headers=headers,
        )
        assert signed_in.status_code == 200, signed_in.text
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        requested = client.post("/api/v1/auth/verification/request", headers=headers)
        assert requested.status_code == 202, requested.text
        token = self.mail.tokens[(email, "verification")]
        confirmed = client.post(
            "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
        )
        assert confirmed.status_code == 200, confirmed.text
        return headers

    def make_operator(self, email):
        from sqlalchemy import select

        from mytutoros.platform.database import session_scope
        from mytutoros.platform.identity.models import User

        with session_scope(self.pg_factory) as session:
            session.scalar(select(User).where(User.email == email)).is_operator = True

    def user_id(self, email):
        from sqlalchemy import select

        from mytutoros.platform.database import session_scope
        from mytutoros.platform.identity.models import User

        with session_scope(self.pg_factory) as session:
            return session.scalar(select(User.id).where(User.email == email))

    def course(self, client, headers, title="Algebra", blocks=None):
        """One module, one lesson. Default block is a true/false quiz. Returns ids and the draft ETag."""
        ids = {"lesson": str(uuid4()), "block": str(uuid4())}
        lesson_blocks = blocks or [
            {
                "id": ids["block"],
                "type": "quiz.true_false",
                "schemaVersion": 1,
                "data": {
                    "prompt": "Is two plus two four?",
                    "answer": {"value": True},
                    "explanation": "Basic arithmetic.",
                },
            }
        ]
        body = {
            "title": title,
            "modules": [
                {
                    "id": str(uuid4()),
                    "title": "Start",
                    "position": 0,
                    "lessons": [
                        {
                            "id": ids["lesson"],
                            "title": "Intro",
                            "position": 0,
                            "blocks": lesson_blocks,
                        }
                    ],
                }
            ],
        }
        created = client.post("/api/v1/courses", json=body, headers=headers)
        assert created.status_code == 201, created.text
        return {
            "id": created.json()["id"],
            "etag": created.headers["ETag"],
            "lesson": ids["lesson"],
            "block": ids["block"],
        }

    def publish(self, client, headers, course):
        published = client.post(
            f"/api/v1/courses/{course['id']}/publish",
            headers={**headers, "If-Match": course["etag"]},
        )
        assert published.status_code == 201, published.text
        return published.json()["id"]


@pytest.fixture
def learner_http(pg_factory, tmp_path):
    return LearnerHttp(pg_factory, tmp_path)


@pytest.fixture
def learner_db(pg_session):
    """One learner enrolled in a one-lesson course with a true/false quiz, plus an outsider.

    Yields session, learner actor, outsider actor, enrollment id, lesson id, block id, and
    a date two days out for goals.
    """
    from datetime import timedelta

    from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
    from mytutoros.platform.context import ActorContext
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
    from mytutoros.platform.identity.models import utcnow
    from mytutoros.platform.identity.service import signup
    from mytutoros.platform.learning import service as learning
    from mytutoros.platform.learning.models import (
        Attempt,
        Enrollment,
        LearningActivity,
        LearningCommand,
        LessonProgress,
        PrivateNote,
    )
    from mytutoros.platform.planner.models import Goal, LearningPlan, LearningProfile
    from mytutoros.platform.sharing.models import CourseGrant

    session = pg_session
    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        Enrollment,
        Attempt,
        LessonProgress,
        PrivateNote,
        LearningCommand,
        LearningActivity,
        LearningProfile,
        Goal,
        LearningPlan,
        CourseGrant,
        CatalogListing,
        CatalogReview,
    ):
        model.__table__.create(session.connection(), checkfirst=True)
    session.info["platform_registry"].resource_resolvers.update(
        {
            "course": courses.resolve_course,
            "release": courses.resolve_release,
            "enrollment": learning.resolve_enrollment,
        }
    )
    user, tenant = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Learner")
    other, other_tenant = signup(
        session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Other"
    )
    actor = ActorContext(user.id, tenant.id, uuid4())
    outsider = ActorContext(other.id, other_tenant.id, uuid4())
    lesson, block = uuid4(), uuid4()
    outline = {
        "title": "Course",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module",
                "position": 0,
                "lessons": [
                    {
                        "id": str(lesson),
                        "title": "Lesson",
                        "position": 0,
                        "estimated_minutes": 20,
                        "blocks": [
                            {
                                "id": str(block),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {"prompt": "True?", "answer": {"value": True}},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, actor, outline)
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    enrollment = UUID(learning.enroll(session, actor, release.id, "enroll")["id"])
    yield session, actor, outsider, enrollment, lesson, block, utcnow() + timedelta(days=2)


def pytest_collection_modifyitems(items):
    """Mark every test that needs the real PostgreSQL test URL.

    ``pg_factory`` skips when neither PLATFORM_TEST_DATABASE_URL nor TEST_DATABASE_URL is set, and
    ``planner_db`` is built on it, but those tests carry no ``integration`` marker. The gate's
    PostgreSQL step used to select ``integration`` only, so it deselected them silently - 39 files
    and about 600 tests, the lesson-thread suite among them - while CI runs them with the URL set.
    The marker is derived here so a new database test is covered without anyone remembering to
    annotate it.
    """
    for item in items:
        names = getattr(item, "fixturenames", ())
        if "planner_db" in names or "pg_factory" in names:
            item.add_marker(getattr(pytest.mark, "postgres"))
