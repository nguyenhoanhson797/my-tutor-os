"""Ad-hoc benchmark: how many SQL statements does one /search call cost?

Seeds one workspace with N courses and published releases, then varies how many the caller
is enrolled in, and times `app.services.search.search` while counting statements.
Not part of the suite; run against a scratch database.
"""

import os
import statistics
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, event, select

from app.core.db import make_engine, session_factory
from app.core.permissions import PERMISSIONS_BY_ROLE, Actor
from app.models.courses import CourseDraft, CourseRelease
from app.models.identity import Membership, User, Workspace
from app.models.learning import Enrollment
from app.services.search import search

URL = os.environ["BENCH_DATABASE_URL"]
engine = make_engine(URL)
Session = session_factory(engine)

counter = {"n": 0}


@event.listens_for(engine, "before_cursor_execute")
def _count(conn, cursor, statement, parameters, context, executemany):
    counter["n"] += 1


def snapshot(index: int) -> dict:
    return {
        "modules": [
            {
                "id": str(uuid.uuid4()),
                "title": f"Module {index}",
                "lessons": [
                    {
                        "id": str(uuid.uuid4()),
                        "title": f"Lesson {index}-{j} algebra",
                        "blocks": [],
                    }
                    for j in range(3)
                ],
            }
        ]
    }


def seed(total: int) -> tuple[uuid.UUID, uuid.UUID]:
    with Session() as session:
        session.execute(delete(Enrollment))
        session.execute(delete(CourseRelease))
        session.execute(delete(CourseDraft))
        session.execute(delete(Membership))
        session.execute(delete(User))
        session.execute(delete(Workspace))
        session.commit()

        user = User(email="bench@example.test", display_name="Bench", password_hash="x")
        workspace = Workspace(name="Bench", kind="personal")
        session.add_all([user, workspace])
        session.flush()
        session.add(Membership(workspace_id=workspace.id, user_id=user.id, role="owner"))

        for i in range(total):
            course_id = uuid.uuid4()
            release_id = uuid.uuid4()
            content = snapshot(i)
            session.add(
                CourseDraft(
                    id=course_id,
                    workspace_id=workspace.id,
                    owner_id=user.id,
                    title=f"Course {i}",
                    content=content,
                    visibility="public",
                )
            )
            session.add(
                CourseRelease(
                    id=release_id,
                    course_id=course_id,
                    workspace_id=workspace.id,
                    owner_id=user.id,
                    release_number=1,
                    draft_revision=1,
                    content_hash="0" * 64,
                    snapshot=content,
                )
            )
            session.flush()
            session.add(
                Enrollment(
                    workspace_id=workspace.id,
                    learner_id=user.id,
                    course_id=course_id,
                    release_id=release_id,
                )
            )
        session.commit()
        return user.id, workspace.id


def actor_for(user_id: uuid.UUID, workspace_id: uuid.UUID) -> Actor:
    return Actor(
        user_id=user_id,
        name="Bench",
        email_verified=True,
        is_operator=False,
        workspace_id=workspace_id,
        workspace_kind="personal",
        role="owner",
        permissions=PERMISSIONS_BY_ROLE["owner"],
        jti=uuid.uuid4(),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )


def main() -> None:
    total = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    user_id, workspace_id = seed(total)
    actor = actor_for(user_id, workspace_id)

    with Session() as session:
        pairs = session.execute(
            select(CourseDraft.id, CourseRelease.id).join(
                CourseRelease, CourseRelease.course_id == CourseDraft.id
            ).order_by(CourseDraft.id)
        ).all()

    print(f"{'enrolled':>9} {'statements':>10} {'median ms':>10} {'max ms':>8}")
    for keep in (0, 1, 10, 50, total):
        with Session() as session:
            session.execute(delete(Enrollment).where(Enrollment.learner_id == user_id))
            for course_id, release_id in pairs[:keep]:
                session.add(
                    Enrollment(
                        workspace_id=workspace_id,
                        learner_id=user_id,
                        course_id=course_id,
                        release_id=release_id,
                    )
                )
            session.commit()

        times = []
        statements = 0
        for _ in range(5):
            with Session() as session:
                counter["n"] = 0
                start = time.perf_counter()
                search(session, actor, "algebra", limit=10)
                times.append((time.perf_counter() - start) * 1000)
                statements = counter["n"]
        print(f"{keep:>9} {statements:>10} {statistics.median(times):>10.1f} {max(times):>8.1f}")


if __name__ == "__main__":
    main()
