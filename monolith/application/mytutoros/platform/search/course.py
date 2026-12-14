"""Course-wide retrieval over published releases.

The index is written from a release snapshot by the ``course.release_published.v1`` consumer.
A query is always scoped to one course and to the release(s) the actor may read: an enrollment
pins the learner's release, and a creator or invitee falls back to the latest release the read
policy allows. A grant may open a course that belongs to another tenant, so the tenant boundary
is enforced by that read policy (``get_reader_release``), not by a tenant equality on the rows;
the course id itself is globally unique. Results are bounded in count and characters and carry
lesson and block ids so an answer can cite them.

This is separate from ``search.service``, which searches course and lesson titles and the
catalog. Nothing here changes that path.
"""

from __future__ import annotations

import re
from uuid import UUID

from sqlalchemy import MetaData, Table, delete, func, inspect, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.search.models import CourseSearchDocument

# The same keys a teach turn must never surface. The snapshot already drops answer keys; this is
# the second line of defence, so a future snapshot change cannot leak them into the index.
NON_INDEXABLE_KEYS = frozenset(
    {
        "answer",
        "answers",
        "answer_key",
        "correct",
        "correct_answer",
        "explanation",
        "solution",
        "rubric",
        "id",
        "type",
        "kind",
        "order",
        "position",
        "schemaVersion",
    }
)
MAX_RESULTS = 8
MAX_CHARS = 1200
SNIPPET_CHARS = 240
MAX_QUERY_CHARS = 200


def block_text(value) -> str:
    """Every string under a block, minus the keys that must not be searchable."""
    if isinstance(value, dict):
        parts = [
            block_text(item)
            for key, item in value.items()
            if str(key).strip().lower() not in NON_INDEXABLE_KEYS
        ]
        return " ".join(part for part in parts if part)
    if isinstance(value, (list, tuple)):
        return " ".join(block_text(item) for item in value)
    if isinstance(value, str):
        return value
    return "" if value is None else str(value)


def index_release(session, *, tenant_id, course_id, release_id, snapshot) -> int:
    """Replace the index rows of one release with the text of its learner-view snapshot."""
    session.execute(
        delete(CourseSearchDocument).where(CourseSearchDocument.release_id == release_id)
    )
    rows = []
    for module in snapshot.get("modules") or []:
        for lesson in module.get("lessons") or []:
            lesson_id = lesson.get("id")
            for block in lesson.get("blocks") or []:
                block_id = block.get("id")
                if not lesson_id or not block_id:
                    continue
                body = " ".join(block_text(block).split())
                if not body:
                    continue
                rows.append(
                    {
                        "tenant_id": tenant_id,
                        "course_id": course_id,
                        "release_id": release_id,
                        "lesson_id": UUID(str(lesson_id)),
                        "block_id": UUID(str(block_id)),
                        "body": body[:4000],
                    }
                )
    if not rows:
        return 0
    session.execute(pg_insert(CourseSearchDocument).values(rows))
    session.flush()
    return len(rows)


def drop_course_documents(session, course_id) -> int:
    """Delete every index row of one course. Called by course removal, in its transaction."""
    result = session.execute(
        delete(CourseSearchDocument).where(CourseSearchDocument.course_id == UUID(str(course_id)))
    )
    return result.rowcount or 0


def drop_release_documents(session, release_id) -> int:
    """Delete every index row of one release, in the caller's transaction.

    Called when a release is suppressed (owner-deletion quarantine or an
    operator takedown): the derived search copy must not outlive the
    release's readability, or former enrollees keep obtaining passages
    through search after direct reads are denied.

    Table-presence-aware like the lifecycle inventory: partial-schema
    deployments/tests that never created the search table have no derived
    copy to purge, so absence is a no-op rather than an error.
    """
    connection = session.connection()
    if not inspect(connection).has_table("platform_course_search_documents"):
        return 0
    table = Table(
        "platform_course_search_documents",
        MetaData(),
        autoload_with=connection,
    )
    result = session.execute(delete(table).where(table.c.release_id == UUID(str(release_id))))
    return result.rowcount or 0


def readable_release_ids(session, actor, course_id) -> list[UUID]:
    """The releases in this course the actor may read, pinned to one release per learner."""
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.courses.models import CourseRelease
    from mytutoros.platform.learning.models import Enrollment

    course_id = UUID(str(course_id))
    enrolled = session.scalar(
        select(Enrollment.release_id).where(
            Enrollment.tenant_id == actor.tenant_id,
            Enrollment.learner_id == actor.user_id,
            Enrollment.course_id == course_id,
        )
    )
    if enrolled is not None:
        # The pin is not an authorization: apply the same reader policy as
        # the latest-release branch so a suppressed/taken-down release drops
        # out as not_found instead of remaining searchable by enrollees.
        courses.get_reader_release(session, actor, enrolled)
        return [enrolled]
    latest = session.scalar(
        select(CourseRelease.id)
        .where(CourseRelease.course_id == course_id)
        .order_by(CourseRelease.release_number.desc())
        .limit(1)
    )
    if latest is None:
        raise PlatformError("not_found")
    # Reuses the read policy: owner, grant, listing or refusal. A refusal is not_found.
    courses.get_reader_release(session, actor, latest)
    return [latest]


def _tokens(query: str) -> list[str]:
    tokens = [token for token in re.split(r"\W+", query.lower()) if len(token) >= 2][:8]
    return tokens or [query.lower()]


def _snippet(body: str, query: str) -> str:
    lowered = body.lower()
    for token in sorted(_tokens(query), key=len, reverse=True):
        at = lowered.find(token)
        if at >= 0:
            start = max(0, at - SNIPPET_CHARS // 3)
            return body[start : start + SNIPPET_CHARS].strip()
    return body[:SNIPPET_CHARS].strip()


def index_missing_releases(session, limit=20) -> int:
    """Index published releases that have no documents, oldest first.

    The outbox is the normal path, and no code prunes ``platform_outbox_events`` today, so a
    release published before this consumer existed still replays its event. This sweep is the
    safety net for the case where an event is gone anyway (a manual delete, a future retention
    policy): it reads the release snapshot directly, exactly like the consumer.

    A release of an archived course is skipped: removal deletes the course's index rows, and this
    sweep must not put them back - an archived course is out of search by design.
    """
    from mytutoros.platform.courses.models import CourseDraft, CourseRelease
    from mytutoros.platform.courses.service import reader_outline

    rows = session.execute(
        select(
            CourseRelease.id,
            CourseRelease.tenant_id,
            CourseRelease.course_id,
        )
        .join(CourseDraft, CourseDraft.id == CourseRelease.course_id)
        .where(
            CourseDraft.archived_at.is_(None),
            ~select(CourseSearchDocument.id)
            .where(CourseSearchDocument.release_id == CourseRelease.id)
            .exists(),
        )
        .order_by(CourseRelease.published_at)
        .limit(limit)
    ).all()
    count = 0
    for release_id, tenant_id, course_id in rows:
        release = session.get(CourseRelease, release_id)
        if release is None:
            continue
        index_release(
            session,
            tenant_id=tenant_id,
            course_id=course_id,
            release_id=release_id,
            snapshot=reader_outline(release.snapshot),
        )
        count += 1
    return count


def search_course(session, actor, course_id, query, limit=5) -> list[dict]:
    """Rank the readable passages of one course against a query, bounded and cited."""
    query = " ".join(str(query or "").split())[:MAX_QUERY_CHARS]
    if not query:
        return []
    releases = readable_release_ids(session, actor, course_id)
    indexed = session.scalar(
        select(func.count())
        .select_from(CourseSearchDocument)
        .where(CourseSearchDocument.release_id.in_(releases))
    )
    if not indexed:
        # An empty index is not evidence that the course lacks the fact.
        raise PlatformError("not_indexed", "This course has no search index yet")
    try:
        limit = int(limit or 5)
    except (TypeError, ValueError):
        limit = 5
    limit = max(1, min(MAX_RESULTS, limit))
    tsquery = func.to_tsquery("english", " | ".join(_tokens(query)))
    rank = func.ts_rank_cd(CourseSearchDocument.tsv, tsquery).label("rank")
    rows = session.execute(
        select(
            CourseSearchDocument.lesson_id,
            CourseSearchDocument.block_id,
            CourseSearchDocument.body,
            rank,
        )
        .where(
            CourseSearchDocument.course_id == UUID(str(course_id)),
            CourseSearchDocument.release_id.in_(releases),
            CourseSearchDocument.tsv.op("@@")(tsquery),
        )
        .order_by(rank.desc(), CourseSearchDocument.lesson_id, CourseSearchDocument.block_id)
        .limit(limit)
    ).all()
    results = []
    used = 0
    for lesson_id, block_id, body, score in rows:
        snippet = _snippet(body, query)
        if used + len(snippet) > MAX_CHARS:
            break
        used += len(snippet)
        results.append(
            {
                "lesson_id": str(lesson_id),
                "block_id": str(block_id),
                "snippet": snippet,
                "score": round(float(score), 4),
            }
        )
    return results
