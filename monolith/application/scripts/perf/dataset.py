"""Deterministic, repeatable dataset for the platform performance harness.

Two properties matter more than realism for a benchmark:

* **Same data every run.** Every row gets its id from ``uuid5`` over a fixed namespace, so a
  benchmark, a budget test and a human re-running the harness all address the same rows.
* **A throwaway target.** :func:`guard_database_url` refuses anything that is not PostgreSQL
  on loopback, not the owner's local port (55432), and not a database whose name starts with
  ``perf_``. In particular it refuses ``my_tutor_os``.

The seed mirrors the shape a real account carries: hundreds of authored courses with jsonb
content, learners enrolled in other authors' published releases, lesson progress, a streak's
worth of activity, goals with an accepted plan, notifications and a few agent rows.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import importlib
import json
from pathlib import Path
import random
import re
from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy import text
from sqlalchemy.engine import make_url

OWNER_PORT = 55432
THROWAWAY_PREFIX = "perf_"
FORBIDDEN_DATABASES = frozenset({"my_tutor_os", "my_tutor_os_test"})
LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost"})

NAMESPACE = uuid5(NAMESPACE_URL, "https://mytutoros.invalid/perf/2026-11")
DEFAULT_PASSWORD = "Perf-harness-password-482!"
SEED_NUMBER = 20261125

# The signed-in learner and author the bench measures. Tokens are fixed strings so the HTTP
# client can present them without a sign-in round trip.
SESSION_TOKEN = "perf-session-token-learner-0"
CSRF_TOKEN = "perf-csrf-token-learner-0"
CREATOR_SESSION_TOKEN = "perf-session-token-creator-0"
CREATOR_CSRF_TOKEN = "perf-csrf-token-creator-0"


class GuardError(RuntimeError):
    """The database URL is not a throwaway perf database. The message never names a password."""


def guard_database_url(url: str) -> None:
    try:
        parsed = make_url(url)
    except Exception:  # an unparsable URL is refused without echoing it
        raise GuardError("PERF_DATABASE_URL is not a valid URL") from None
    if parsed.get_backend_name() != "postgresql":
        raise GuardError("the perf database must be PostgreSQL")
    if (parsed.host or "") not in LOCAL_HOSTS:
        raise GuardError("the perf database must be on localhost")
    if parsed.port == OWNER_PORT:
        raise GuardError("port 55432 is the owner's local database; use a throwaway port")
    name = parsed.database or ""
    if name in FORBIDDEN_DATABASES or not name.startswith(THROWAWAY_PREFIX):
        raise GuardError(f"the perf database name must start with {THROWAWAY_PREFIX!r}")


def _import_every_model_module() -> None:
    """Import every platform module that declares a table, so metadata is complete."""
    import mytutoros.platform as platform_package

    root = Path(platform_package.__path__[0])
    declaration = re.compile(r"^class \w+\((?:models\.)?Base\):", re.MULTILINE)
    for source in sorted(root.rglob("*.py")):
        relative = source.relative_to(root)
        if source.name == "__init__.py" or "evals" in relative.parts:
            continue
        if not declaration.search(source.read_text(encoding="utf-8")):
            continue
        dotted = ".".join((platform_package.__name__, *relative.with_suffix("").parts))
        importlib.import_module(dotted)


def build_schema(connection) -> None:
    """Create the current model schema on a brand-new throwaway database."""
    from mytutoros.platform.database import Base

    _import_every_model_module()
    Base.metadata.create_all(connection, checkfirst=True)


def perf_id(kind: str, index: int) -> UUID:
    return uuid5(NAMESPACE, f"{kind}:{index}")


def _words(rng: random.Random, count: int) -> str:
    vocabulary = (
        "fraction equation graph variable argument evidence practice recall interval "
        "structure model example summary question method proof definition theorem "
        "learner concept exercise solution strategy review feedback notation"
    ).split()
    return " ".join(rng.choice(vocabulary) for _ in range(count))


def _markdown(rng: random.Random, paragraphs: int) -> str:
    """A realistic rich-text block: a few paragraphs of 40-90 words each."""
    return "\n\n".join(
        "## " + _words(rng, rng.randint(3, 6)).title() + "\n\n" + _words(rng, rng.randint(40, 90))
        for _ in range(paragraphs)
    )


def _quiz_block(rng: random.Random, block_id: UUID) -> dict:
    options = [
        {"id": f"option-{letter}", "text": _words(rng, rng.randint(4, 12))} for letter in "abcd"
    ]
    return {
        "id": str(block_id),
        "type": "quiz.single_choice",
        "schemaVersion": 1,
        "completionPolicy": {"mode": "answer", "required": True},
        "data": {
            "prompt": _words(rng, rng.randint(12, 30)),
            "options": options,
            "answer": {"option_id": "option-b"},
            "explanation": _words(rng, rng.randint(20, 50)),
        },
    }


def _lesson_blocks(rng: random.Random, course_index: int, lesson_index: int) -> list[dict]:
    """Six or seven blocks, the mix an authored lesson actually carries."""
    blocks = [
        {
            "id": str(perf_id(f"block:{course_index}:{lesson_index}", 0)),
            "type": "heading",
            "schemaVersion": 1,
            "data": {"text": f"Lesson {lesson_index + 1}: {_words(rng, 4).title()}", "level": 2},
        },
        {
            "id": str(perf_id(f"block:{course_index}:{lesson_index}", 1)),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {"markdown": _markdown(rng, rng.randint(2, 3))},
        },
        {
            "id": str(perf_id(f"block:{course_index}:{lesson_index}", 2)),
            "type": "callout",
            "schemaVersion": 1,
            "data": {
                "markdown": _markdown(rng, 1),
                "title": _words(rng, 4).title(),
                "variant": "definition",
            },
        },
        _quiz_block(rng, perf_id(f"block:{course_index}:{lesson_index}", 3)),
    ]
    if lesson_index % 2 == 0:
        blocks.append(
            {
                "id": str(perf_id(f"block:{course_index}:{lesson_index}", 4)),
                "type": "flashcards",
                "schemaVersion": 1,
                "data": {
                    "cards": [
                        {
                            "id": f"card-{card}",
                            "front": _words(rng, rng.randint(4, 10)),
                            "back": _words(rng, rng.randint(8, 20)),
                        }
                        for card in range(rng.randint(3, 6))
                    ]
                },
            }
        )
    else:
        blocks.append(
            {
                "id": str(perf_id(f"block:{course_index}:{lesson_index}", 4)),
                "type": "reflection",
                "schemaVersion": 1,
                "data": {"prompt": _words(rng, rng.randint(10, 24))},
            }
        )
    blocks.append(
        {
            "id": str(perf_id(f"block:{course_index}:{lesson_index}", 5)),
            "type": "code",
            "schemaVersion": 1,
            "data": {
                "code": "\n".join(
                    f"value_{line} = compute({line})" for line in range(rng.randint(4, 10))
                ),
                "language": "python",
                "caption": _words(rng, 6),
            },
        }
    )
    return blocks


def course_content(rng: random.Random, course_index: int, title: str) -> dict:
    modules = []
    for module_index in range(rng.randint(3, 5)):
        lessons = []
        for lesson_index in range(rng.randint(3, 5)):
            lessons.append(
                {
                    "id": str(perf_id(f"lesson:{course_index}:{module_index}", lesson_index)),
                    "title": f"{_words(rng, 3).title()} {lesson_index + 1}",
                    "position": lesson_index,
                    "estimated_minutes": rng.choice((15, 20, 30, 45)),
                    "blocks": _lesson_blocks(rng, course_index, module_index * 10 + lesson_index),
                }
            )
        modules.append(
            {
                "id": str(perf_id(f"module:{course_index}", module_index)),
                "title": f"Module {module_index + 1}: {_words(rng, 3).title()}",
                "position": module_index,
                "lessons": lessons,
            }
        )
    return {
        "title": title,
        "description": _markdown(rng, 1)[:600],
        "topic": _words(rng, 2).title(),
        "level": rng.choice(("beginner", "intermediate", "advanced")),
        "language": "en",
        "visibility": rng.choice(("private", "unlisted", "public")),
        "modules": modules,
    }


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _release_snapshot(content: dict) -> tuple[dict, dict, str]:
    """The same snapshot rule as ``courses.service.build_release_snapshot``, without re-validating.

    Seeded history is published data, not user input, so it does not need the authoring
    validator; skipping it keeps the seed to seconds instead of minutes. The stored shape is
    identical: answer keys move out of the snapshot and the hash covers the reader outline.
    """
    from mytutoros.platform.content.registry import learner_projection

    snapshot = deepcopy(content)
    protected = {}
    for module in snapshot["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                keys = {
                    key: block["data"].pop(key)
                    for key in ("answer", "explanation")
                    if key in block["data"]
                }
                if keys:
                    protected[block["id"]] = {"lesson_id": lesson["id"], **keys}
    public = deepcopy(snapshot)
    for module in public["modules"]:
        for lesson in module["lessons"]:
            lesson["blocks"] = learner_projection(lesson["blocks"])
    digest = hashlib.sha256(
        json.dumps(public, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    return snapshot, protected, digest


def truncate_all(session) -> None:
    """Empty every platform table in one statement. Perf databases only, by construction."""
    from mytutoros.platform.database import Base

    _import_every_model_module()
    names = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
    session.execute(text(f"TRUNCATE TABLE {names} RESTART IDENTITY CASCADE"))


def seed(
    session_factory,
    *,
    courses: int = 300,
    learners: int = 50,
    creators: int = 12,
    seed_number: int = SEED_NUMBER,
) -> dict:
    """Replace the throwaway database's content and return the ids the harness measures.

    Repeatable by construction: the same ``seed_number`` and sizes produce the same rows and
    the same ids, so before/after numbers are measured on the same dataset.
    """
    from mytutoros.platform.agent.models import AgentConversation, AgentTask
    from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
    from mytutoros.platform.identity.models import AuthSession, Membership, Tenant, User
    from mytutoros.platform.identity.security import digest, hash_password
    from mytutoros.platform.jobs.models import Job
    from mytutoros.platform.learning.models import (
        Attempt,
        Enrollment,
        LearningActivity,
        LessonProgress,
    )
    from mytutoros.platform.mastery.models import Evidence
    from mytutoros.platform.notifications.models import Notification
    from mytutoros.platform.planner.models import Goal, LearningPlan, LearningProfile
    from mytutoros.platform.sharing.models import CourseGrant

    rng = random.Random(seed_number)
    now = _utcnow()
    password_hash = hash_password(DEFAULT_PASSWORD)
    creators = max(1, min(creators, learners))

    with session_factory() as session, session.begin():
        truncate_all(session)

        # --- accounts (flushed in dependency order: SQLAlchemy does not infer FK order) ---
        organization = Tenant(id=perf_id("tenant:org", 0), name="Perf Academy", kind="organization")
        tenants, users, memberships = [], [], []
        for index in range(learners):
            tenant = Tenant(
                id=perf_id("tenant", index), name=f"Perf Learner {index}", kind="personal"
            )
            user = User(
                id=perf_id("user", index),
                email=f"perf-learner-{index}@example.invalid",
                display_name=f"Perf Learner {index}",
                password_hash=password_hash,
                email_verified=True,
            )
            tenants.append(tenant)
            users.append(user)
            memberships.append(
                Membership(
                    id=perf_id("membership:personal", index),
                    tenant_id=tenant.id,
                    user_id=user.id,
                    role="owner",
                )
            )
            if index % 2 == 0:
                memberships.append(
                    Membership(
                        id=perf_id("membership:org", index),
                        tenant_id=organization.id,
                        user_id=user.id,
                        role="learner",
                    )
                )
        session.add(organization)
        session.add_all([*tenants, *users])
        session.flush()
        session.add_all(memberships)
        session.add_all(
            [
                AuthSession(
                    id=perf_id("auth-session", 0),
                    token_digest=digest(SESSION_TOKEN),
                    csrf_token=CSRF_TOKEN,
                    user_id=users[0].id,
                    tenant_id=tenants[0].id,
                    expires_at=now + timedelta(hours=24),
                ),
                AuthSession(
                    id=perf_id("auth-session", 1),
                    token_digest=digest(CREATOR_SESSION_TOKEN),
                    csrf_token=CREATOR_CSRF_TOKEN,
                    user_id=users[0].id,
                    tenant_id=tenants[0].id,
                    expires_at=now + timedelta(hours=24),
                ),
            ]
        )
        session.flush()

        # --- authored courses with published releases ---------------------------------
        drafts: list[CourseDraft] = []
        for index in range(courses):
            owner_index = index % creators
            content = course_content(rng, index, f"{_words(rng, 3).title()} {index}")
            drafts.append(
                CourseDraft(
                    id=perf_id("course", index),
                    tenant_id=tenants[owner_index].id,
                    owner_id=users[owner_index].id,
                    revision=1,
                    title=content["title"],
                    description=content["description"],
                    topic=content["topic"],
                    level=content["level"],
                    language=content["language"],
                    visibility=content["visibility"],
                    content=content,
                    created_at=now - timedelta(days=rng.randint(10, 300)),
                    updated_at=now - timedelta(days=rng.randint(0, 9)),
                )
            )
        session.add_all(drafts)
        session.flush()

        published: list[tuple[CourseDraft, list[CourseRelease]]] = []
        releases: list[CourseRelease] = []
        answers: list[ReleaseAnswer] = []
        for index, draft in enumerate(drafts):
            if index % 5 >= 3:  # two in five courses were never published
                continue
            snapshot, protected, content_hash = _release_snapshot(draft.content)
            course_releases = []
            for number in range(1, 2 + index % 3):
                release = CourseRelease(
                    id=perf_id(f"release:{index}", number),
                    course_id=draft.id,
                    tenant_id=draft.tenant_id,
                    owner_id=draft.owner_id,
                    release_number=number,
                    draft_revision=number,
                    content_hash=content_hash,
                    snapshot=snapshot,
                    published_at=now - timedelta(days=rng.randint(1, 120)),
                )
                course_releases.append(release)
                releases.append(release)
                for block_id, data in protected.items():
                    answers.append(
                        ReleaseAnswer(
                            id=uuid5(NAMESPACE, f"release-answer:{index}:{number}:{block_id}"),
                            release_id=release.id,
                            lesson_id=UUID(data["lesson_id"]),
                            block_id=UUID(block_id),
                            protected_data={
                                key: value for key, value in data.items() if key != "lesson_id"
                            },
                        )
                    )
            published.append((draft, course_releases))
        session.add_all(releases)
        session.flush()
        session.add_all(answers)
        session.flush()

        # --- learner enrollments, progress, activity ----------------------------------
        lesson_lookup: dict[UUID, list[dict]] = {}
        for draft, course_releases in published:
            lesson_lookup[course_releases[-1].id] = [
                lesson for module in draft.content["modules"] for lesson in module["lessons"]
            ]

        enrollments: list[Enrollment] = []
        grants: list[CourseGrant] = []
        progress_rows: list[LessonProgress] = []
        attempts: list[Attempt] = []
        evidence_rows: list[Evidence] = []
        activity_rows: list[LearningActivity] = []
        for learner_index, (user, tenant) in enumerate(zip(users, tenants, strict=True)):
            candidates = [item for item in published if item[0].owner_id != user.id]
            rng.shuffle(candidates)
            for slot, (draft, course_releases) in enumerate(candidates[:8]):
                release = course_releases[-1]
                lessons = lesson_lookup[release.id]
                completed = [lesson["id"] for lesson in lessons[: learner_index % 4]]
                resume = lessons[len(completed)] if len(completed) < len(lessons) else lessons[-1]
                enrollment = Enrollment(
                    id=perf_id(f"enrollment:{learner_index}", slot),
                    tenant_id=tenant.id,
                    learner_id=user.id,
                    course_id=draft.id,
                    release_id=release.id,
                    status="active",
                    progress_percent=round(100 * len(completed) / len(lessons), 2),
                    completed_lesson_ids=completed,
                    resume_lesson_id=UUID(resume["id"]),
                    created_at=now - timedelta(days=rng.randint(1, 90)),
                )
                enrollments.append(enrollment)
                grants.append(
                    CourseGrant(
                        id=perf_id(f"grant:{learner_index}", slot),
                        course_id=draft.id,
                        source_tenant_id=draft.tenant_id,
                        created_by=draft.owner_id,
                        scope="user",
                        target_id=user.id,
                        actions=["course.read", "release.read"],
                    )
                )
                progress_rows.append(
                    LessonProgress(
                        id=perf_id(f"progress:{learner_index}", slot),
                        enrollment_id=enrollment.id,
                        release_id=release.id,
                        lesson_id=UUID(resume["id"]),
                        completed_block_ids=[
                            block["id"]
                            for block in resume["blocks"][: max(1, len(resume["blocks"]) // 2)]
                        ],
                        practice_state={},
                    )
                )
                quiz_blocks = [
                    block for block in resume["blocks"] if block["type"].startswith("quiz.")
                ][:2]
                for attempt_index, block in enumerate(quiz_blocks):
                    attempts.append(
                        Attempt(
                            id=perf_id(f"attempt:{learner_index}:{slot}", attempt_index),
                            enrollment_id=enrollment.id,
                            release_id=release.id,
                            lesson_id=UUID(resume["id"]),
                            block_id=UUID(block["id"]),
                            attempt_number=1,
                            response={"option_id": "option-a"},
                            score=1.0 if attempt_index % 2 == 0 else 0.0,
                            max_score=1.0,
                            passed=attempt_index % 2 == 0,
                            feedback={"message": "Recorded"},
                            submitted_at=now - timedelta(days=rng.randint(1, 30)),
                        )
                    )
                    evidence_rows.append(
                        Evidence(
                            id=perf_id(f"evidence:{learner_index}:{slot}", attempt_index),
                            tenant_id=tenant.id,
                            user_id=user.id,
                            event_id=perf_id(
                                f"evidence-event:{learner_index}:{slot}", attempt_index
                            ),
                            enrollment_id=enrollment.id,
                            release_id=release.id,
                            lesson_id=UUID(resume["id"]),
                            kind="attempt",
                            source_id=perf_id(
                                f"evidence-source:{learner_index}:{slot}", attempt_index
                            ),
                            score=1.0 if attempt_index % 2 == 0 else 0.0,
                            provenance={"rule": "perf-seed"},
                            occurred_at=now - timedelta(days=rng.randint(1, 30)),
                        )
                    )
                for day_offset in range(45):
                    if rng.random() < 0.3:
                        continue
                    for activity_index in range(rng.randint(1, 4)):
                        activity_rows.append(
                            LearningActivity(
                                id=perf_id(
                                    f"activity:{learner_index}:{slot}:{day_offset}", activity_index
                                ),
                                tenant_id=tenant.id,
                                learner_id=user.id,
                                enrollment_id=enrollment.id,
                                kind="block",
                                occurred_at=now
                                - timedelta(days=day_offset, hours=rng.randint(0, 12)),
                            )
                        )
        session.add_all(enrollments)
        session.flush()
        session.add_all([*grants, *progress_rows, *attempts, *evidence_rows, *activity_rows])
        session.flush()

        # --- goals, an accepted plan, preferences -------------------------------------
        profiles: list[LearningProfile] = []
        goals: list[Goal] = []
        plans: list[LearningPlan] = []
        notifications: list[Notification] = []
        for learner_index, (user, tenant) in enumerate(zip(users, tenants, strict=True)):
            own = [item for item in enrollments if item.learner_id == user.id]
            if not own:
                continue
            profiles.append(
                LearningProfile(
                    id=perf_id(f"profile:{learner_index}", 0),
                    tenant_id=tenant.id,
                    user_id=user.id,
                    availability=[
                        {"date": (now + timedelta(days=offset)).date().isoformat(), "minutes": 30}
                        for offset in range(14)
                    ],
                    preferences={"time_zone": "Asia/Bangkok", "personalization": True},
                )
            )
            for goal_index, enrollment in enumerate(own[:2]):
                lessons = lesson_lookup[enrollment.release_id]
                goal = Goal(
                    id=perf_id(f"goal:{learner_index}", goal_index),
                    tenant_id=tenant.id,
                    user_id=user.id,
                    enrollment_id=enrollment.id,
                    title=f"Goal {goal_index + 1}",
                    target_date=(now + timedelta(days=14 + goal_index * 7)).date(),
                    priority=1 + goal_index,
                    revision=1,
                )
                goals.append(goal)
                if goal_index != 0:
                    continue
                items = [
                    {
                        "lesson_id": lesson["id"],
                        "title": lesson["title"],
                        "date": (now + timedelta(days=item_index // 2)).date().isoformat(),
                        "minutes": 20,
                        "kind": "review" if item_index % 4 == 3 else "lesson",
                        "status": "scheduled",
                        "rationale": "Pinned course order",
                    }
                    for item_index, lesson in enumerate(lessons[:14])
                ]
                plans.append(
                    LearningPlan(
                        id=perf_id(f"plan:{learner_index}", 0),
                        tenant_id=tenant.id,
                        user_id=user.id,
                        goal_id=goal.id,
                        state="accepted",
                        revision=1,
                        goal_revision=1,
                        schedule={
                            "items": items,
                            "availability": [
                                {
                                    "date": (now + timedelta(days=offset)).date().isoformat(),
                                    "minutes": 30,
                                }
                                for offset in range(14)
                            ],
                            "release_id": str(enrollment.release_id),
                            "rationale": "Pinned course sequence",
                            "goal_priority": goal.priority,
                            "personalization": True,
                        },
                        accepted_at=now - timedelta(days=2),
                    )
                )
            for notification_index in range(20):
                notifications.append(
                    Notification(
                        id=perf_id(f"notification:{learner_index}", notification_index),
                        tenant_id=tenant.id,
                        user_id=user.id,
                        kind=rng.choice(("plan_reminder", "invite", "release")),
                        title=f"Notification {notification_index}",
                        body=_words(rng, 12),
                        ref={"type": "plan_day"},
                        dedupe_key=f"perf:{learner_index}:{notification_index}",
                        created_at=now - timedelta(hours=rng.randint(1, 200)),
                    )
                )
        session.add_all([*profiles, *goals, *plans])
        session.flush()
        session.add_all(notifications)
        session.flush()

        # --- a few agent rows for the signed-in learner --------------------------------
        jobs = [
            Job(
                id=perf_id("job", task_index),
                tenant_id=tenants[0].id,
                actor_id=users[0].id,
                session_id=perf_id("auth-session", 0),
                kind="agent.task",
                resource_kind="agent_task",
                resource_id=perf_id("agent-task", task_index),
                resource_tenant_id=tenants[0].id,
                resource_owner_id=users[0].id,
                idempotency_key=f"perf-job-{task_index}",
                request_digest="0" * 64,
                payload={"task_type": "home_chat"},
                state="done",
            )
            for task_index in range(3)
        ]
        session.add_all(jobs)
        session.flush()
        session.add(
            AgentConversation(
                id=perf_id("agent-conversation", 0),
                tenant_id=tenants[0].id,
                user_id=users[0].id,
                kind="home",
            )
        )
        session.flush()
        session.add_all(
            [
                AgentTask(
                    id=perf_id("agent-task", task_index),
                    tenant_id=tenants[0].id,
                    user_id=users[0].id,
                    job_id=perf_id("job", task_index),
                    task_type="home_chat",
                    inputs={"message": "What should I study today?"},
                    output=None,
                    conversation_id=perf_id("agent-conversation", 0),
                    created_at=now - timedelta(hours=task_index + 1),
                )
                for task_index in range(3)
            ]
        )
        session.flush()
        # A freshly loaded dataset has no planner statistics; measure a planned database.
        session.execute(text("ANALYZE"))

        # --- the ids the harness measures ---------------------------------------------
        learner_enrollments = [item for item in enrollments if item.learner_id == users[0].id]
        target_enrollment = learner_enrollments[0]
        target_lessons = lesson_lookup[target_enrollment.release_id]
        target_lesson = target_lessons[0]
        published_ids = {draft.id for draft, _ in published}
        editable = next(draft for draft in drafts if draft.id in published_ids)
        return {
            "database": session.get_bind().url.database,
            "users": len(users),
            "courses": len(drafts),
            "published_courses": len(published),
            "enrollments": len(enrollments),
            "seed_number": seed_number,
            "learner": {
                "user_id": str(users[0].id),
                "tenant_id": str(tenants[0].id),
                "session_token": SESSION_TOKEN,
                "csrf_token": CSRF_TOKEN,
            },
            "creator": {
                "user_id": str(users[0].id),
                "tenant_id": str(tenants[0].id),
                "session_token": CREATOR_SESSION_TOKEN,
                "csrf_token": CREATOR_CSRF_TOKEN,
            },
            "course_id": str(editable.id),
            "course_revision": editable.revision,
            "course_lesson_id": editable.content["modules"][0]["lessons"][0]["id"],
            "course_block_id": editable.content["modules"][0]["lessons"][0]["blocks"][0]["id"],
            "enrollment_id": str(target_enrollment.id),
            "release_id": str(target_enrollment.release_id),
            "release_ids": [str(item.release_id) for item in learner_enrollments],
            "lesson_id": target_lesson["id"],
            "block_id": next(
                block["id"]
                for block in target_lesson["blocks"]
                if not block["type"].startswith("quiz.")
            ),
        }
