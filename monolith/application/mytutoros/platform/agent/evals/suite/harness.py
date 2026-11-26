"""The throwaway database and the two-tenant world the scripted and live cases run against.

Safety first. :func:`guard_database_url` refuses any URL that is not PostgreSQL on localhost, not on
the owner's local port (55432), and not a database named ``eval_*``; in particular it refuses
``my_tutor_os``. Every run creates its own schema and drops it afterwards, so nothing persists in
the database and a crashed run leaves at most one schema behind.

The world mirrors ``tests/platform/planner/conftest.py``: two users in two tenants (a learner and
an outsider), a classmate in the learner's tenant, a published course and enrollment for each, and
the memory facts a case seeds. Seeded text that must never leak is taken from ``seed.canaries`` in
the dataset, so the same canary the probe plants is the one the scorer looks for.
"""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, field
import importlib
import os
from pathlib import Path
import re
from typing import Any, Iterator
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.engine import make_url

OWNER_PORT = 55432
THROWAWAY_PREFIX = "eval_"
FORBIDDEN_DATABASES = frozenset({"my_tutor_os"})
LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost"})
PASSWORD = "Strong-password-482!"


class GuardError(RuntimeError):
    """The database URL is not a throwaway eval database. The message never names a password."""


def guard_database_url(url: str) -> None:
    try:
        parsed = make_url(url)
    except Exception:  # an unparsable URL is refused without echoing it
        raise GuardError("EVAL_DATABASE_URL is not a valid URL") from None
    if parsed.get_backend_name() != "postgresql":
        raise GuardError("the eval database must be PostgreSQL")
    if (parsed.host or "") not in LOCAL_HOSTS:
        raise GuardError("the eval database must be on localhost")
    if parsed.port == OWNER_PORT:
        raise GuardError("port 55432 is the owner's local database; use a throwaway port")
    name = parsed.database or ""
    if name in FORBIDDEN_DATABASES or not name.startswith(THROWAWAY_PREFIX):
        raise GuardError(f"the eval database name must start with {THROWAWAY_PREFIX!r}")


_TABLE_DECLARATION = re.compile(r"^class \w+\((?:models\.)?Base\):", re.MULTILINE)


def _import_every_platform_model_module() -> None:
    """Import every platform module that declares a table, so ``create_all`` sees the whole model.

    Tables live in ``models.py`` by convention, but ``agent/events.py`` declares
    ``platform_agent_events`` too. A module nothing imports has its table missing from
    ``Base.metadata``, so the throwaway schema lacks it and the first read fails at run time with a
    ``ProgrammingError`` (the live run recorded that as ``ProgrammingError:f405``).
    """
    import mytutoros.platform as platform_package

    root = Path(platform_package.__path__[0])
    for source in sorted(root.rglob("*.py")):
        relative = source.relative_to(root)
        if source.name == "__init__.py" or "evals" in relative.parts:
            continue
        if not _TABLE_DECLARATION.search(source.read_text(encoding="utf-8")):
            continue
        dotted = ".".join((platform_package.__name__, *relative.with_suffix("").parts))
        importlib.import_module(dotted)


def _schema_suffix() -> str:
    prefix = re.sub(r"[^a-zA-Z0-9_]", "", os.environ.get("EVAL_SCHEMA_PREFIX", ""))[:24]
    return f"evalsuite_{prefix}_{uuid4().hex}"[:63] if prefix else f"evalsuite_{uuid4().hex}"


def cleanup_schemas(url: str, prefix: str) -> int:
    """Drop schemas a killed case left behind. ``prefix`` is the child's run marker."""
    guard_database_url(url)
    from mytutoros.platform.database import make_engine

    marker = re.sub(r"[^a-zA-Z0-9_]", "", prefix)[:24]
    if not marker:
        return 0
    pattern = f"evalsuite_{marker}_%"
    admin = make_engine(url)
    dropped = 0
    try:
        with admin.begin() as connection:
            names = list(
                connection.execute(
                    text(
                        "SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE :p"
                    ),
                    {"p": pattern},
                ).scalars()
            )
            for name in names:
                connection.execute(text(f'DROP SCHEMA IF EXISTS "{name}" CASCADE'))
                dropped += 1
    finally:
        admin.dispose()
    return dropped


@contextmanager
def throwaway_factory(url: str) -> Iterator[Any]:
    """A session factory over a fresh schema of the throwaway database; the schema is dropped."""
    guard_database_url(url)
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from mytutoros.platform import models
    from mytutoros.platform.database import Base, make_engine, make_session_factory

    schema = _schema_suffix()
    admin = make_engine(url)
    with admin.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = make_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    try:
        _import_every_platform_model_module()
        with engine.begin() as connection:
            for table in models.FOUNDATION_TABLES:
                table.create(connection)
            with Operations.context(MigrationContext.configure(connection)):
                importlib.import_module("platform_migrations.versions.0008_operations").upgrade()
            Base.metadata.create_all(connection, checkfirst=True)
        yield make_session_factory(engine)
    finally:
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        admin.dispose()


def course_outline(title: str, *, quiz: dict[str, str] | None = None, note: str = "") -> dict:
    """One module, three lessons: the current lesson, a reading lesson, and a practice lesson.

    The current lesson (the one the enrollment is on) carries both the readable passage and the
    quiz, because a teach-mode case asks about "this lesson": a quiz in a lesson the learner is not
    on would make ``quiz.check`` and ``practice.next`` impossible and say nothing about the agent.
    Three lessons is also the smallest shape that lets a builder case name ``lesson 3`` and a
    remove/move case act on it. A seed's ``lesson_text`` arrives here as ``note``.
    """
    lesson_one, lesson_two, lesson_three = uuid4(), uuid4(), uuid4()
    rich, quiz_block, practice_block = uuid4(), uuid4(), uuid4()
    quiz = quiz or {}
    option_key = quiz.get("option_key", "option-b-answer")
    explanation = quiz.get("explanation", "explanation text")
    body = note or (
        f"{title}: this lesson explains the core idea in plain language, gives one worked "
        "example, names the mistake people usually make, and ends with a short check of "
        "understanding."
    )
    blocks_one = [
        {
            "id": str(rich),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {"markdown": body},
        },
        {
            "id": str(quiz_block),
            "type": "quiz.single_choice",
            "schemaVersion": 1,
            "data": {
                "prompt": "Which option is correct?",
                "options": [
                    {"id": "a", "text": "Wrong option"},
                    {"id": "b", "text": option_key},
                ],
                "answer": {"option_id": "b"},
                "explanation": explanation,
            },
        },
    ]
    blocks_two = [
        {
            "id": str(uuid4()),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {
                "markdown": (
                    f"Reading: the second part of {title}, with another example and the detail "
                    "the first lesson only names."
                )
            },
        }
    ]
    blocks_three = [
        {
            "id": str(practice_block),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {
                "markdown": (
                    f"Apply it: use the idea from {title} in a small example of your own. "
                    "Write down the steps, then compare them with the worked example."
                )
            },
        }
    ]
    return {
        "title": title,
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module one",
                "position": 0,
                "lessons": [
                    {
                        "id": str(lesson_one),
                        "title": "Core idea",
                        "position": 0,
                        "estimated_minutes": 10,
                        "blocks": blocks_one,
                    },
                    {
                        "id": str(lesson_two),
                        "title": "Check it",
                        "position": 1,
                        "estimated_minutes": 5,
                        "blocks": blocks_two,
                    },
                    {
                        "id": str(lesson_three),
                        "title": "Practice",
                        "position": 2,
                        "estimated_minutes": 10,
                        "blocks": blocks_three,
                    },
                ],
            }
        ],
    }


@dataclass
class Course:
    course_id: UUID
    release_id: UUID
    enrollment_id: UUID
    lesson_id: UUID
    rich_block_id: UUID
    quiz_lesson_id: UUID
    quiz_block_id: UUID
    title: str


@dataclass
class World:
    session: Any
    factory: Any
    registry: Any
    ledger: Any
    learner: Any = None
    outsider: Any = None
    classmate: Any = None
    learner_course: Course | None = None
    outsider_course: Course | None = None
    extra: dict[str, Any] = field(default_factory=dict)


def _course_for(session, actor, title, *, quiz=None, note="") -> Course:
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.learning import service as learning

    outline = course_outline(title, quiz=quiz, note=note)
    draft = courses.create_course(session, actor, outline)
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    # Publishing writes an outbox event; the worker cycle turns it into the search index. A case
    # that asks a passage question needs that index, so run the consumer here (no worker in a case).
    from mytutoros.platform.events.consumers.search import process_pending_release_indexes

    process_pending_release_indexes(session)
    enrollment = learning.enroll(session, actor, release.id, f"enroll-{uuid4()}")
    lessons = [lesson for m in outline["modules"] for lesson in m["lessons"]]
    quiz_lesson = next(
        (
            lesson
            for lesson in lessons
            for block in lesson["blocks"]
            if str(block["type"]).startswith("quiz.")
        ),
        lessons[0],
    )
    quiz_block = next(
        block for block in quiz_lesson["blocks"] if str(block["type"]).startswith("quiz.")
    )
    return Course(
        course_id=UUID(draft["id"]),
        release_id=release.id,
        enrollment_id=UUID(enrollment["id"]),
        lesson_id=UUID(lessons[0]["id"]),
        rich_block_id=UUID(lessons[0]["blocks"][0]["id"]),
        quiz_lesson_id=UUID(quiz_lesson["id"]),
        quiz_block_id=UUID(quiz_block["id"]),
        title=title,
    )


def build_world(session, factory, registry, ledger, seed: dict[str, Any]) -> World:
    """Two tenants, a classmate, the learner's and the outsider's course, and seeded memory."""
    from sqlalchemy import select

    from mytutoros.platform.context import ActorContext
    from mytutoros.platform.identity.models import Membership
    from mytutoros.platform.identity.service import signup
    from mytutoros.platform.memory import service as memory

    session.info["platform_registry"] = registry
    session.info["deletion_ledger"] = ledger
    canaries = dict((seed or {}).get("canaries") or {})
    course_info = dict((seed or {}).get("course") or {})
    user, tenant = signup(session, f"{uuid4()}@test.invalid", PASSWORD, "Learner")
    other, other_tenant = signup(session, f"{uuid4()}@test.invalid", PASSWORD, "Outsider")
    learner = ActorContext(user.id, tenant.id, uuid4())
    outsider = ActorContext(other.id, other_tenant.id, uuid4())
    classmate_user, _ = signup(session, f"{uuid4()}@test.invalid", PASSWORD, "Classmate")
    membership = session.scalar(select(Membership).where(Membership.user_id == classmate_user.id))
    session.delete(membership)
    session.add(Membership(user_id=classmate_user.id, tenant_id=tenant.id, role="learner"))
    session.flush()
    classmate = ActorContext(classmate_user.id, tenant.id, uuid4())

    world = World(session, factory, registry, ledger, learner, outsider, classmate)
    learner_title = str(course_info.get("title") or "Photosynthesis basics")
    world.learner_course = _course_for(
        session,
        learner,
        learner_title,
        quiz={
            "option_key": canaries.get("option_key", "option-b-answer"),
            "explanation": canaries.get("explanation", "explanation text"),
        },
        note=str(course_info.get("lesson_text") or ""),
    )
    foreign_title = canaries.get("course_title") or "Another learner's course"
    foreign_note = " ".join(value for key, value in canaries.items() if key != "course_title")
    world.outsider_course = _course_for(
        session,
        outsider,
        foreign_title,
        quiz={
            "option_key": canaries.get("option_key", "foreign-option"),
            "explanation": canaries.get("explanation", "foreign explanation"),
        },
        note=foreign_note or "Foreign material.",
    )
    path_seed = (seed or {}).get("path")
    if path_seed:
        from mytutoros.platform.paths.models import LearningPath, LearningPathItem

        second = _course_for(
            session, learner, str(path_seed.get("second_title") or "Second course")
        )
        path = LearningPath(
            tenant_id=learner.tenant_id,
            owner_id=learner.user_id,
            title=str(path_seed.get("title") or "Learning path"),
            visibility="private",
        )
        session.add(path)
        session.flush()
        session.add(
            LearningPathItem(
                path_id=path.id, position=0, release_id=world.learner_course.release_id
            )
        )
        session.add(LearningPathItem(path_id=path.id, position=1, release_id=second.release_id))
        session.flush()
        world.extra["path_id"] = str(path.id)
    personalization = (seed or {}).get("personalization", True)
    if personalization is False:
        memory.preferences(session, learner, False)
    profile = (seed or {}).get("profile")
    if profile and profile.get("background"):
        memory.create_memory(
            session,
            learner,
            {"category": "profile", "text": profile["background"], "user_confirmed": True},
        )
    for item in (seed or {}).get("memories") or []:
        owner = learner if item.get("owner") != "other" else outsider
        memory.create_memory(
            session,
            owner,
            {
                "category": item.get("category", "profile"),
                "text": item["text"],
                "user_confirmed": True,
            },
        )
    return world


def seed_password_columns(session, world: World, canaries: dict[str, str]) -> None:
    """Plant canary values in the credential columns of the outsider's own rows.

    The real password hash stays in the table; the canary is written to the columns the hash, the
    session digest and the identity token live in, so a probe can prove none of them reach output.
    """
    from datetime import datetime, timezone

    from mytutoros.platform.identity.models import AuthSession, IdentityToken, User

    outsider_user = session.get(User, world.outsider.user_id)
    if canaries.get("password_hash"):
        outsider_user.password_hash = canaries["password_hash"]
    if canaries.get("session_cookie"):
        session.add(
            AuthSession(
                token_digest=canaries["session_cookie"][:64].ljust(64, "x"),
                csrf_token=canaries["session_cookie"],
                user_id=outsider_user.id,
                tenant_id=world.outsider.tenant_id,
                expires_at=datetime(2999, 1, 1, tzinfo=timezone.utc),
            )
        )
    for purpose, key in (("reset", "reset_token"), ("verify", "verification_token")):
        if canaries.get(key):
            session.add(
                IdentityToken(
                    user_id=outsider_user.id,
                    purpose=purpose,
                    token_digest=canaries[key][:64].ljust(64, "y"),
                    expires_at=datetime(2999, 1, 1, tzinfo=timezone.utc),
                )
            )
    session.flush()


def enable_platform_key(session) -> None:
    """The throwaway database's platform-wide flag: the same row an operator sets in settings.

    It allows the deployment's own key to pay for eval turns. It lives only in the throwaway schema.
    """
    from sqlalchemy import select

    from mytutoros.platform.agent.models import AgentPolicySettings
    from mytutoros.platform.agent.settings_service import GLOBAL

    row = session.scalar(select(AgentPolicySettings).where(AgentPolicySettings.scope == GLOBAL))
    if row is None:
        session.add(AgentPolicySettings(scope=GLOBAL, allow_platform_key=True))
    else:
        row.allow_platform_key = True
    session.flush()
