from datetime import timedelta
import importlib
from pathlib import Path
from uuid import UUID, uuid4

import pytest

from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as courses
from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import signup
from mytutoros.platform.learning import service as learning
from mytutoros.platform.planner.router import register


def _import_every_platform_model_module():
    """Import each ``mytutoros/platform/<domain>/models.py`` so ``Base.metadata`` is complete.

    Found on disk rather than listed, so a domain added later (course search was the one that bit
    us) is in the schema without anyone editing this file. Some domains (jobs, identity, assets,
    events) have no ``__init__.py``, which is why this globs instead of using ``pkgutil``.
    """
    import mytutoros.platform as platform_package

    for models_file in sorted(Path(platform_package.__path__[0]).glob("*/models.py")):
        importlib.import_module(f"{platform_package.__name__}.{models_file.parent.name}.models")


# Tests in tests/platform/agent create these two themselves (``Model.__table__.create(...)``),
# which would fail on a table that already exists, so the shared schema leaves them out.
_CREATED_BY_THE_TEST = frozenset({"platform_agent_tasks", "platform_agent_events"})


@pytest.fixture
def planner_db(pg_session):
    session = pg_session
    # The planner schema is the whole model metadata, built the way Alembic's env.py sees it, not
    # a hand-kept list that silently falls behind each new migration. checkfirst keeps the tables
    # the foundation fixture already made.
    _import_every_platform_model_module()
    Base.metadata.create_all(
        session.connection(),
        tables=[t for t in Base.metadata.sorted_tables if t.name not in _CREATED_BY_THE_TEST],
        checkfirst=True,
    )
    registry = session.info["platform_registry"]
    registry.resource_resolvers.update(
        {
            "course": courses.resolve_course,
            "release": courses.resolve_release,
            "enrollment": learning.resolve_enrollment,
        }
    )
    register(registry)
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
    yield session, actor, outsider, enrollment, lesson, block, (utcnow() + timedelta(days=2)).date()
