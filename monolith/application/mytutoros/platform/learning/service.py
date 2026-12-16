import hashlib
import json
from uuid import UUID

from sqlalchemy import func, select, text

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError

from .activity import record as record_activity
from .grading import grade_response, upgrade_mapping
from .models import (
    Attempt,
    Enrollment,
    LearningActivity,
    LearningCommand,
    LessonProgress,
    PrivateNote,
)


def command_digest(payload):
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()


def check_owner(actor, enrollment):
    if (
        enrollment is None
        or enrollment.tenant_id != actor.tenant_id
        or enrollment.learner_id != actor.user_id
    ):
        raise PlatformError("not_found")


def _courses():
    from mytutoros.platform.courses import service

    return service


def _release(session, actor, release_id):
    return _courses().get_reader_release(session, actor, release_id)


def _json(value):
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    return value


def _lessons(release):
    return [lesson for module in _json(release)["modules"] for lesson in module["lessons"]]


def _enrollment(session, actor, enrollment_id, lock=False):
    query = select(Enrollment).where(Enrollment.id == enrollment_id)
    row = session.scalar(query.with_for_update() if lock else query)
    check_owner(actor, row)
    _release(session, actor, row.release_id)  # enrollment is never a source grant
    return row


def resolve_enrollment(session, actor, resource_id):
    row = _enrollment(session, actor, resource_id)
    return ResolvedResource(
        ResourceRef("enrollment", row.id, row.tenant_id, row.learner_id),
        frozenset({"learning.read", "learning.write"}),
    )


def enrollment_view(row):
    return {
        key: str(getattr(row, key)) for key in ("id", "release_id", "course_id", "learner_id")
    } | {
        "status": row.status,
        "resume_lesson_id": str(row.resume_lesson_id) if row.resume_lesson_id else None,
        "completed_lesson_ids": row.completed_lesson_ids,
        "progress_percent": row.progress_percent,
    }


def _command(session, actor, operation, key, payload, execute):
    if not key or len(key) > 200:
        raise PlatformError("validation_error", "Idempotency-Key is required")
    digest = command_digest(payload)
    # Serialize actor commands even for new enrollments, which lack a lockable row.
    lock = int.from_bytes(
        hashlib.sha256(f"{actor.tenant_id}:{actor.user_id}".encode()).digest()[:8],
        "big",
        signed=True,
    )
    session.execute(text("SELECT pg_advisory_xact_lock(:lock)"), {"lock": lock})
    existing = session.scalar(
        select(LearningCommand).where(
            LearningCommand.tenant_id == actor.tenant_id,
            LearningCommand.actor_id == actor.user_id,
            LearningCommand.operation == operation,
            LearningCommand.idempotency_key == key,
        )
    )
    if existing:
        if existing.request_digest != digest:
            raise PlatformError("idempotency_conflict")
        return existing.result
    result = execute()
    session.add(
        LearningCommand(
            tenant_id=actor.tenant_id,
            actor_id=actor.user_id,
            operation=operation,
            idempotency_key=key,
            request_digest=digest,
            result=result,
        )
    )
    session.flush()
    return result


def _event(session, actor, row, kind, key, payload):
    from mytutoros.platform.events.outbox import append_event

    event_key = command_digest([kind, key])
    append_event(
        session,
        actor,
        kind,
        ResourceRef("enrollment", row.id, row.tenant_id, row.learner_id),
        event_key,
        payload,
    )


def enroll(session, actor, release_id, idempotency_key):
    release = _json(_release(session, actor, release_id))

    def execute():
        row = session.scalar(
            select(Enrollment).where(
                Enrollment.tenant_id == actor.tenant_id,
                Enrollment.learner_id == actor.user_id,
                Enrollment.release_id == release_id,
            )
        )
        if row is None:
            row = Enrollment(
                tenant_id=actor.tenant_id,
                learner_id=actor.user_id,
                release_id=release_id,
                course_id=UUID(str(release["course_id"])),
            )
            session.add(row)
            session.flush()
        return enrollment_view(row)

    return _command(session, actor, "enroll", idempotency_key, {"release_id": release_id}, execute)


def get_enrollment(session, actor, enrollment_id):
    return enrollment_view(_enrollment(session, actor, enrollment_id))


_UNSET = object()


def _summary(session, actor, row, release=None, last_activity_at=_UNSET):
    """Dashboard fields for one enrollment. Uses the pinned release outline only.

    A list endpoint already holds both facts for the whole page: the release it authorized to
    build the row and a grouped last-activity read. Passing them in keeps the per-row query
    count at zero instead of re-reading the release (and losing its authorization) per row.
    """
    release = _json(release if release is not None else _release(session, actor, row.release_id))
    lessons = [(module, lesson) for module in release["modules"] for lesson in module["lessons"]]
    by_id = {str(lesson["id"]): (module, lesson) for module, lesson in lessons}
    completed = set(row.completed_lesson_ids)
    current = str(row.resume_lesson_id) if row.resume_lesson_id else None
    if current not in by_id:
        current = next(
            (str(lesson["id"]) for _, lesson in lessons if str(lesson["id"]) not in completed),
            str(lessons[-1][1]["id"]) if lessons else None,
        )
    module, lesson = by_id.get(current, (None, None))
    if last_activity_at is _UNSET:
        last_activity_at = session.scalar(
            select(func.max(LearningActivity.occurred_at)).where(
                LearningActivity.enrollment_id == row.id
            )
        )
    return {
        "current_lesson_id": str(lesson["id"]) if lesson else None,
        "current_lesson_title": lesson["title"] if lesson else None,
        "module_title": module["title"] if module else None,
        "percent": row.progress_percent,
        "last_activity_at": last_activity_at.isoformat() if last_activity_at else None,
        "counts": {
            "modules": len(release["modules"]),
            "lessons": len(lessons),
            "assessments": sum(
                block["type"].startswith("quiz.")
                for _, lesson in lessons
                for block in lesson["blocks"]
            ),
        },
    }


def list_enrollments(session, actor, limit=25, cursor=None, summary=False):
    from mytutoros.platform.courses.service import reader_releases
    from mytutoros.platform.identity.service import actor_for_user, actor_resolution_cache

    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    with actor_resolution_cache(session):
        actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
        query = (
            select(Enrollment)
            .where(Enrollment.tenant_id == actor.tenant_id, Enrollment.learner_id == actor.user_id)
            .order_by(Enrollment.id)
            .limit(limit + 1)
        )
        if cursor:
            try:
                import base64

                after = UUID(
                    base64.urlsafe_b64decode((cursor + "=" * (-len(cursor) % 4)).encode()).decode()
                )
            except (ValueError, UnicodeError):
                raise PlatformError("validation_error", "Invalid cursor") from None
            query = query.where(Enrollment.id > after)
        rows = list(session.scalars(query))
        page = rows[:limit]
        last_seen = {}
        if summary and page:
            # One grouped read for the page instead of one max() per enrollment.
            last_seen = dict(
                session.execute(
                    select(LearningActivity.enrollment_id, func.max(LearningActivity.occurred_at))
                    .where(LearningActivity.enrollment_id.in_([row.id for row in page]))
                    .group_by(LearningActivity.enrollment_id)
                ).all()
            )
        # One bulk release read authorizes the whole page; unreadable rows are skipped exactly
        # as the per-row read skipped them, without one query per enrollment.
        releases, unreadable = (
            reader_releases(session, actor, {row.release_id for row in page})
            if page
            else ({}, set())
        )
        items = []
        for row in page:
            if row.release_id in unreadable:
                continue
            items.append(
                enrollment_view(row)
                | (
                    _summary(session, actor, row, releases[row.release_id], last_seen.get(row.id))
                    if summary
                    else {}
                )
            )
        import base64

        next_cursor = (
            base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode()
            if len(rows) > limit
            else None
        )
    return {"items": items, "next_cursor": next_cursor}


def _lesson(session, actor, row, lesson_id):
    for lesson in _lessons(_release(session, actor, row.release_id)):
        if str(lesson["id"]) == str(lesson_id):
            return lesson
    raise PlatformError("not_found")


def _progress(session, row, lesson_id):
    return session.scalar(
        select(LessonProgress).where(
            LessonProgress.enrollment_id == row.id,
            LessonProgress.release_id == row.release_id,
            LessonProgress.lesson_id == lesson_id,
        )
    )


def _policy(release):
    policy = _json(release).get("assessment_policy", {"max_attempts": 3, "feedback": "immediate"})
    return {
        "max_attempts": policy.get("max_attempts", 3),
        "feedback": policy.get("feedback", "immediate"),
    }


def get_lesson(session, actor, enrollment_id, lesson_id):
    row = _enrollment(session, actor, enrollment_id)
    lesson = _lesson(session, actor, row, lesson_id)
    progress = _progress(session, row, lesson_id)
    from mytutoros.platform.assets.service import asset_view
    from mytutoros.platform.content.registry import asset_references

    assets = sorted({asset_id for asset_id, _, _ in asset_references(lesson["blocks"])}, key=str)
    refs = [asset_view(session, actor, asset_id) for asset_id in assets]
    return {
        "enrollment_id": str(row.id),
        "release_id": str(row.release_id),
        "lesson": lesson,
        "asset_refs": refs,
        "progress": {
            "completed_block_ids": progress.completed_block_ids if progress else [],
            "resume_block_id": str(progress.resume_block_id)
            if progress and progress.resume_block_id
            else None,
            "practice_state": progress.practice_state if progress else {},
        },
        "assessment_policy": _policy(_release(session, actor, row.release_id)),
    }


def _attempts(session, row, block_id):
    return select(Attempt).where(
        Attempt.enrollment_id == row.id,
        Attempt.release_id == row.release_id,
        Attempt.block_id == block_id,
    )


def list_attempts(session, actor, enrollment_id, lesson_id, block_id=None, limit=25, cursor=None):
    row = _enrollment(session, actor, enrollment_id)
    lesson = _lesson(session, actor, row, lesson_id)
    if block_id is not None and not any(
        str(b["id"]) == str(block_id) and b["type"].startswith("quiz.") for b in lesson["blocks"]
    ):
        raise PlatformError("not_found")
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    query = select(Attempt).where(
        Attempt.enrollment_id == row.id,
        Attempt.release_id == row.release_id,
        Attempt.lesson_id == lesson_id,
    )
    if block_id is not None:
        query = query.where(Attempt.block_id == block_id)
    query = query.order_by(Attempt.id).limit(limit + 1)
    import base64

    if cursor:
        try:
            after = UUID(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode())
        except (ValueError, UnicodeError):
            raise PlatformError("validation_error", "Invalid cursor") from None
        query = query.where(Attempt.id > after)
    attempts = list(session.scalars(query))
    items = []
    policy = _policy(_release(session, actor, row.release_id))
    for attempt in attempts[:limit]:
        feedback = attempt.feedback
        if policy["feedback"] == "after_completion" and str(lesson_id) in row.completed_lesson_ids:
            block = _courses().get_grading_block(
                session, actor, row.release_id, lesson_id, attempt.block_id
            )
            feedback = {
                "message": "Correct" if attempt.passed else "Incorrect",
                "correct": attempt.passed,
            }
            if block["data"].get("explanation"):
                feedback["explanation"] = block["data"]["explanation"]
        items.append(
            {
                key: str(getattr(attempt, key))
                for key in ("id", "enrollment_id", "release_id", "lesson_id", "block_id")
            }
            | {
                "attempt_number": attempt.attempt_number,
                "score": attempt.score,
                "max_score": attempt.max_score,
                "passed": attempt.passed,
                "feedback": feedback,
                "submitted_at": attempt.submitted_at.isoformat(),
            }
        )
    next_cursor = (
        base64.urlsafe_b64encode(str(attempts[limit - 1].id).encode()).decode().rstrip("=")
        if len(attempts) > limit
        else None
    )
    return {"items": items, "next_cursor": next_cursor}


def submit_attempt(session, actor, enrollment_id, lesson_id, block_id, response, idempotency_key):
    row = _enrollment(session, actor, enrollment_id, lock=True)
    lesson = _lesson(session, actor, row, lesson_id)
    if not any(str(b["id"]) == str(block_id) for b in lesson["blocks"]):
        raise PlatformError("not_found")

    def execute():
        policy = _policy(_release(session, actor, row.release_id))
        number = (
            session.scalar(
                select(func.count()).select_from(_attempts(session, row, block_id).subquery())
            )
            + 1
        )
        if number > policy["max_attempts"]:
            raise PlatformError("conflict", "Assessment attempt limit reached")
        block = _courses().get_grading_block(session, actor, row.release_id, lesson_id, block_id)
        score = grade_response(block, response)
        feedback = {"message": "Response recorded"}
        if policy["feedback"] == "immediate" or str(lesson_id) in row.completed_lesson_ids:
            feedback = {
                "message": "Correct" if score["passed"] else "Try again",
                "correct": score["passed"],
            }
            if block["data"].get("explanation"):
                feedback["explanation"] = block["data"]["explanation"]
        attempt = Attempt(
            enrollment_id=row.id,
            release_id=row.release_id,
            lesson_id=lesson_id,
            block_id=block_id,
            attempt_number=number,
            response=response,
            feedback=feedback,
            **score,
        )
        session.add(attempt)
        session.flush()
        record_activity(session, row, "attempt", attempt.submitted_at)
        _event(
            session,
            actor,
            row,
            "learning.attempt_submitted.v1",
            idempotency_key,
            {
                "attempt_id": str(attempt.id),
                "enrollment_id": str(row.id),
                "release_id": str(row.release_id),
                "lesson_id": str(lesson_id),
                "block_id": str(block_id),
            },
        )
        return {
            "id": str(attempt.id),
            "enrollment_id": str(row.id),
            "release_id": str(row.release_id),
            "lesson_id": str(lesson_id),
            "block_id": str(block_id),
            "attempt_number": number,
            **score,
            "feedback": feedback,
            "submitted_at": attempt.submitted_at.isoformat(),
        }

    return _command(
        session,
        actor,
        "attempt",
        idempotency_key,
        {
            "enrollment_id": enrollment_id,
            "release_id": row.release_id,
            "lesson_id": lesson_id,
            "block_id": block_id,
            "response": response,
        },
        execute,
    )


def _recompute(session, actor, row):
    lessons = _lessons(_release(session, actor, row.release_id))
    completed = []
    for lesson in lessons:
        progress = _progress(session, row, UUID(str(lesson["id"])))
        required = {
            str(b["id"])
            for b in lesson["blocks"]
            if b.get("completionPolicy", {}).get("required", True)
        }
        if progress and required <= set(progress.completed_block_ids):
            completed.append(str(lesson["id"]))
    row.completed_lesson_ids = completed
    row.progress_percent = round(100 * len(completed) / len(lessons), 2) if lessons else 0
    row.status = "completed" if lessons and len(completed) == len(lessons) else "active"


def save_progress(session, actor, enrollment_id, lesson_id, update, idempotency_key):
    row = _enrollment(session, actor, enrollment_id, lock=True)
    lesson = _lesson(session, actor, row, lesson_id)

    def execute():
        blocks = {str(b["id"]): b for b in lesson["blocks"]}
        ids = [str(item) for item in update["completed_block_ids"]]
        resume = update.get("resume_block_id")
        practice = update.get("practice_state", {})
        if not isinstance(practice, dict) or len(practice) > 1000:
            raise PlatformError("validation_error", "Invalid flashcard practice state")
        for flash_id, cards in practice.items():
            flash = blocks.get(str(flash_id))
            if flash is None or flash["type"] != "flashcards" or not isinstance(cards, dict):
                raise PlatformError(
                    "validation_error", "Flashcard does not belong to pinned lesson"
                )
            valid_cards = {str(card["id"]) for card in flash["data"]["cards"]}
            if not set(cards) <= valid_cards or any(
                rating not in {"again", "unsure", "confident"} for rating in cards.values()
            ):
                raise PlatformError(
                    "validation_error", "Invalid flashcard rating or card parentage"
                )
        if not set(ids) <= blocks.keys() or (resume and str(resume) not in blocks):
            raise PlatformError("validation_error", "Block does not belong to pinned lesson")
        progress = _progress(session, row, lesson_id)
        previously_completed = set(progress.completed_block_ids) if progress else set()
        for block_id in set(ids) - previously_completed:
            block = blocks[block_id]
            mode = block.get("completionPolicy", {}).get(
                "mode", "answer" if block["type"].startswith("quiz.") else "view"
            )
            if mode == "answer":
                passed = session.scalar(
                    _attempts(session, row, UUID(block_id)).where(Attempt.passed.is_(True)).limit(1)
                )
                if passed is None:
                    raise PlatformError(
                        "conflict", "Answer-required block has no successful attempt"
                    )
        if progress is None:
            progress = LessonProgress(
                enrollment_id=row.id, release_id=row.release_id, lesson_id=lesson_id
            )
            session.add(progress)
        progress.completed_block_ids = sorted(set(ids) | set(progress.completed_block_ids or []))
        # One activity row per block that becomes complete. Re-saves and practice changes add none.
        for _ in set(ids) - previously_completed:
            record_activity(session, row, "block")
        saved_practice = dict(progress.practice_state or {})
        for flash_id, cards in practice.items():
            saved_practice[str(flash_id)] = {**saved_practice.get(str(flash_id), {}), **cards}
        progress.practice_state = saved_practice
        progress.resume_block_id = UUID(str(resume)) if resume else None
        row.resume_lesson_id = lesson_id
        session.flush()
        _recompute(session, actor, row)
        _event(
            session,
            actor,
            row,
            "learning.progress_updated.v1",
            f"progress:{idempotency_key}",
            {
                "enrollment_id": str(row.id),
                "release_id": str(row.release_id),
                "lesson_id": str(lesson_id),
            },
        )
        return {
            "enrollment_id": str(row.id),
            "release_id": str(row.release_id),
            "lesson_id": str(lesson_id),
            "completed_block_ids": progress.completed_block_ids,
            "practice_state": progress.practice_state,
            "completed_lesson_ids": row.completed_lesson_ids,
            "progress_percent": row.progress_percent,
            "resume_lesson_id": str(row.resume_lesson_id),
        }

    return _command(
        session,
        actor,
        "progress",
        idempotency_key,
        {
            "enrollment_id": enrollment_id,
            "release_id": row.release_id,
            "lesson_id": lesson_id,
            "update": update,
        },
        execute,
    )


def _find_block(session, actor, row, block_id):
    for lesson in _lessons(_release(session, actor, row.release_id)):
        for block in lesson["blocks"]:
            if str(block["id"]) == str(block_id):
                return lesson, block
    raise PlatformError("not_found")


def note(session, actor, enrollment_id, block_id, content=None):
    row = _enrollment(session, actor, enrollment_id, lock=content is not None)
    _, block = _find_block(session, actor, row, block_id)
    record = session.scalar(
        select(PrivateNote).where(
            PrivateNote.enrollment_id == row.id,
            PrivateNote.release_id == row.release_id,
            PrivateNote.block_id == block_id,
        )
    )
    if content is not None:
        if content.get("reflection") and block["type"] != "reflection":
            raise PlatformError(
                "validation_error", "Reflection response requires a reflection block"
            )
        if record is None:
            record = PrivateNote(enrollment_id=row.id, release_id=row.release_id, block_id=block_id)
            session.add(record)
        record.content = content
        session.flush()
    return {
        "enrollment_id": str(row.id),
        "block_id": str(block_id),
        **(
            {"text": "", "reflection": "", "bookmarked": False} | (record.content if record else {})
        ),
        "updated_at": record.updated_at.isoformat() if record else None,
    }


def _protected_blocks(session, actor, release_id):
    blocks = []
    for lesson in _lessons(_release(session, actor, release_id)):
        for block in lesson["blocks"]:
            blocks.append(
                _courses().get_grading_block(
                    session, actor, release_id, UUID(str(lesson["id"])), UUID(str(block["id"]))
                )
                if block["type"].startswith("quiz.")
                else block
            )
    return blocks


def upgrade_preview(session, actor, enrollment_id, release_id, mapping):
    row = _enrollment(session, actor, enrollment_id)
    target = _json(_release(session, actor, release_id))
    current = _json(_release(session, actor, row.release_id))
    if (
        str(target["course_id"]) != str(row.course_id)
        or target["release_number"] <= current["release_number"]
    ):
        raise PlatformError(
            "validation_error", "Upgrade requires a newer release of the same course"
        )
    progress = session.scalars(
        select(LessonProgress).where(
            LessonProgress.enrollment_id == row.id, LessonProgress.release_id == row.release_id
        )
    )
    completed = [block_id for item in progress for block_id in item.completed_block_ids]
    result = upgrade_mapping(
        _protected_blocks(session, actor, row.release_id),
        _protected_blocks(session, actor, release_id),
        mapping,
        completed,
    )
    return {
        "enrollment_id": str(row.id),
        "from_release_id": str(row.release_id),
        "to_release_id": str(release_id),
        **result,
    }


def upgrade(session, actor, enrollment_id, release_id, mapping, idempotency_key):
    row = _enrollment(session, actor, enrollment_id, lock=True)
    _release(session, actor, release_id)

    def execute():
        preview = upgrade_preview(session, actor, enrollment_id, release_id, mapping)
        if session.scalar(
            select(Enrollment).where(
                Enrollment.tenant_id == actor.tenant_id,
                Enrollment.learner_id == actor.user_id,
                Enrollment.release_id == release_id,
                Enrollment.id != row.id,
            )
        ):
            raise PlatformError("conflict", "Target release already enrolled")
        row.release_id = release_id
        row.resume_lesson_id = None
        for lesson in _lessons(_release(session, actor, release_id)):
            carried = [
                str(b["id"])
                for b in lesson["blocks"]
                if str(b["id"]) in preview["carried_block_ids"]
            ]
            if carried:
                progress = _progress(session, row, UUID(str(lesson["id"])))
                if progress is None:
                    session.add(
                        LessonProgress(
                            enrollment_id=row.id,
                            release_id=release_id,
                            lesson_id=UUID(str(lesson["id"])),
                            completed_block_ids=carried,
                        )
                    )
                else:
                    progress.completed_block_ids = carried
        # Attempts and notes retain the old release; scores are never rewritten/copied.
        session.flush()
        _recompute(session, actor, row)
        _event(
            session,
            actor,
            row,
            "learning.progress_updated.v1",
            f"upgrade:{idempotency_key}",
            {"enrollment_id": str(row.id), "release_id": str(row.release_id)},
        )
        return enrollment_view(row)

    return _command(
        session,
        actor,
        "upgrade",
        idempotency_key,
        {"enrollment_id": enrollment_id, "release_id": release_id, "mapping": mapping},
        execute,
    )
