from dataclasses import dataclass
import json
from pathlib import Path
from uuid import UUID

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, actor_resolution_cache

from .conversations import conversation_messages, lesson_conversation_id
from .policy import TaskInputs


@dataclass(frozen=True)
class UpstreamScope:
    key: str
    root: Path


def scoped_workspace_id(tenant_id, user_id):
    return f"{UUID(str(tenant_id)).hex}_{UUID(str(user_id)).hex}"


def subject_roots(root, user_id):
    root = Path(root).resolve()
    return [
        path
        for path in root.glob(f"*/{UUID(str(user_id)).hex}")
        if path.is_dir() and not path.is_symlink()
    ]


class StorageAdapter:
    def __init__(self, root):
        self.root = Path(root).resolve()

    def resolve_scope(self, actor):
        # Neither prompt nor client-supplied paths participates in scope resolution.
        key = scoped_workspace_id(actor.tenant_id, actor.user_id)
        path = self.root / actor.tenant_id.hex / actor.user_id.hex
        if any(
            candidate.is_symlink() for candidate in (self.root, path.parent, path)
        ) or not path.resolve().is_relative_to(self.root):
            raise PlatformError("service_unavailable", "Unsafe private agent scope")
        return UpstreamScope(key, path)


class CourseContentAdapter:
    def project(self, session, actor, release_id, lesson_id):
        from mytutoros.platform.courses.service import get_reader_lesson

        return get_reader_lesson(session, actor, release_id, lesson_id)


class LearningProgressAdapter:
    def record(self, session, actor, event):
        # Assistance cannot mark learning complete; callers use learning commands.
        raise PlatformError("forbidden", "Assistant output cannot change learning progress")


def _require(value, message="Invalid task inputs"):
    if not value:
        raise PlatformError("validation_error", message)


def _find_lesson(draft, lesson_id):
    for module in draft.get("modules") or []:
        for lesson in module.get("lessons") or []:
            if str(lesson.get("id")) == str(lesson_id):
                return module, lesson
    return None, None


def _find_block(draft, block_id):
    for module in draft.get("modules") or []:
        for lesson in module.get("lessons") or []:
            for block in lesson.get("blocks") or []:
                if str(block.get("id")) == str(block_id):
                    return module, lesson, block
    return None, None, None


def _reader_lessons(release):
    return [lesson for module in release["modules"] for lesson in module["lessons"]]


def _learner_context(session, actor, inputs):
    from mytutoros.platform.learning.service import _enrollment, _release

    row = _enrollment(session, actor, inputs.enrollment_id)
    release = _release(session, actor, row.release_id)
    lessons = _reader_lessons(release)
    target = inputs.lesson_id or row.resume_lesson_id
    lesson = None
    if target:
        lesson = next((item for item in lessons if str(item["id"]) == str(target)), None)
    if lesson is None and lessons:
        lesson = lessons[0]
    _require(lesson, "Choose an enrolled lesson")
    return row, release, lesson


def _recommendation_context(session, actor, inputs):
    from sqlalchemy import select

    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.learning.service import _enrollment, _release
    from mytutoros.platform.planner.models import Goal

    if inputs.enrollment_id:
        rows = [_enrollment(session, actor, inputs.enrollment_id)]
    else:
        rows = session.scalars(
            select(Enrollment)
            .where(
                Enrollment.tenant_id == actor.tenant_id,
                Enrollment.learner_id == actor.user_id,
            )
            .order_by(Enrollment.created_at.desc())
            .limit(20)
        ).all()
    enrollments = []
    for row in rows:
        try:
            release = _release(session, actor, row.release_id)
        except PlatformError:
            # A withdrawn release must not block recommendations for the rest.
            continue
        enrollments.append(
            {
                "enrollment_id": str(row.id),
                "course_id": str(row.course_id),
                "title": release.get("title"),
                "lessons": [
                    {"id": lesson["id"], "title": lesson["title"]}
                    for lesson in _reader_lessons(release)
                ],
                "progress_percent": row.progress_percent,
                "resume_lesson_id": (str(row.resume_lesson_id) if row.resume_lesson_id else None),
            }
        )
    goals = session.scalars(
        select(Goal)
        .where(Goal.tenant_id == actor.tenant_id, Goal.user_id == actor.user_id)
        .order_by(Goal.created_at.desc())
        .limit(20)
    ).all()
    return {
        "enrollments": enrollments,
        "goals": [
            {
                "id": str(goal.id),
                "title": goal.title,
                "target_date": goal.target_date.isoformat(),
            }
            for goal in goals
        ],
        "message": inputs.message or "",
    }


# The home context reaches the model as JSON. The cap is measured as the loop sends it
# (json.dumps with ensure_ascii=False), so a context within the cap is never cut by the
# loop's own 12000-character truncation.
HOME_CONTEXT_MAX_CHARS = 11000
# Preferences with their own owner: a stored model answer is never shown back as a
# preference, and the content style is rendered as its own labelled block
# (``content_style.py``) instead of a loose key in the course data.
_HIDDEN_PREFERENCE_KEYS = frozenset(
    {"answer", "explanation", "content_style", "content_style_note"}
)
_HOME_SCAN_LIMIT = 20
_HOME_LIST_LIMIT = 10
_HOME_GOAL_LIMIT = 10
_HOME_HISTORY_LIMIT = 10
_HOME_HISTORY_CHARS = 1000
# Titles and profile text are clipped up front, because trimming whole entries cannot shrink them.
_HOME_TITLE_CHARS = 200
_HOME_PREFERENCE_KEY_CHARS = 100
_HOME_PREFERENCE_VALUE_CHARS = 300


def _home_current_lesson(row, lessons):
    """The lesson the learner's dashboard shows, by the rule of learning.service._summary.

    That is the resume lesson while it is still in the release, else the first lesson not
    yet completed, else the last lesson.
    """
    by_id = {str(item["id"]): item for item in lessons}
    current = str(row.resume_lesson_id) if row.resume_lesson_id else None
    if current not in by_id:
        completed = set(row.completed_lesson_ids or [])
        current = next(
            (str(item["id"]) for item in lessons if str(item["id"]) not in completed),
            str(lessons[-1]["id"]) if lessons else None,
        )
    return by_id.get(current)


def _clip(text, limit):
    """The first ``limit`` characters of a text value. Other values pass through unchanged."""
    return text[:limit] if isinstance(text, str) else text


def _fit_home_context(context, limit=None):
    """Return a copy within the home context budget, unless the message alone is longer.

    Lessons go from the end, then the oldest history, then memory facts (oldest last), then
    profile entries, goals and enrollments, each from the end. The message and the
    personalization flag are never trimmed, and the input is unchanged.
    """
    budget = int(limit or HOME_CONTEXT_MAX_CHARS)
    fitted = {
        "profile": dict(context["profile"]),
        "goals": list(context["goals"]),
        "enrollments": list(context["enrollments"]),
        "lessons": list(context["lessons"]),
        "history": list(context["history"]),
        "memory": list(context.get("memory", [])),
        "personalization": context.get("personalization", True),
        "message": context["message"],
    }

    def too_long():
        return len(json.dumps(fitted, ensure_ascii=False)) > budget

    while too_long() and fitted["lessons"]:
        fitted["lessons"].pop()
    while too_long() and fitted["history"]:
        fitted["history"].pop(0)
    while too_long() and fitted["memory"]:
        fitted["memory"].pop()
    while too_long() and fitted["profile"]:
        fitted["profile"].popitem()
    while too_long() and fitted["goals"]:
        fitted["goals"].pop()
    while too_long() and fitted["enrollments"]:
        fitted["enrollments"].pop()
    return fitted


def _home_context(session, actor, inputs, limits=None):
    """The landing chat's context, built only from the actor's own rows and read-only.

    Every query is scoped to the actor's tenant and user. Lessons come from the reader
    release the learner already sees, which strips answer and explanation keys at every
    depth. Profile preferences are read directly, because planner.service.profile writes.
    """
    from sqlalchemy import select

    from mytutoros.platform.courses.service import reader_releases
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.memory.service import personalization_on, recall_facts
    from mytutoros.platform.planner.models import Goal, LearningProfile

    profile = session.scalar(
        select(LearningProfile).where(
            LearningProfile.tenant_id == actor.tenant_id,
            LearningProfile.user_id == actor.user_id,
        )
    )
    rows = session.scalars(
        select(Enrollment)
        .where(Enrollment.tenant_id == actor.tenant_id, Enrollment.learner_id == actor.user_id)
        .order_by(Enrollment.created_at.desc())
        .limit(_HOME_SCAN_LIMIT)
    ).all()
    # One release fetch and one authorization pass for the batch. A withdrawn release is in
    # ``unreadable`` and is skipped, so it never blocks the home context or an old home task.
    releases, _unreadable = reader_releases(session, actor, [row.release_id for row in rows])
    enrollments, lessons = [], []
    for row in rows:
        if len(enrollments) == _HOME_LIST_LIMIT:
            break
        release = releases.get(row.release_id)
        if release is None:
            continue
        current = _home_current_lesson(row, _reader_lessons(release))
        title = _clip(current["title"], _HOME_TITLE_CHARS) if current else None
        enrollments.append(
            {
                "enrollment_id": str(row.id),
                "course_id": str(row.course_id),
                "course_title": _clip(release.get("title"), _HOME_TITLE_CHARS),
                "percent": row.progress_percent,
                "current_lesson_id": str(current["id"]) if current else None,
                "current_lesson_title": title,
            }
        )
        if current is not None:
            lessons.append({**current, "title": title})
    goals = session.scalars(
        select(Goal)
        .where(Goal.tenant_id == actor.tenant_id, Goal.user_id == actor.user_id)
        .order_by(Goal.created_at.desc())
        .limit(_HOME_GOAL_LIMIT)
    ).all()
    history = [
        {"role": item["role"], "content": item["content"][:_HOME_HISTORY_CHARS]}
        # Home turns only: a builder reply can quote the draft's answers.
        for item in conversation_messages(
            session,
            actor.user_id,
            actor.tenant_id,
            inputs.conversation_id,
            limit=_HOME_HISTORY_LIMIT,
            task_types=frozenset({"home_chat"}),
        )
    ]
    preferences = (profile.preferences or {}) if profile is not None else {}
    personalization = personalization_on(session, actor)
    context = {
        # Preference keys are free text the learner chose, so the keys with their own
        # owner are dropped.
        "profile": {
            _clip(key, _HOME_PREFERENCE_KEY_CHARS): _clip(value, _HOME_PREFERENCE_VALUE_CHARS)
            for key, value in preferences.items()
            if key not in _HIDDEN_PREFERENCE_KEYS
        },
        "goals": [
            {
                "title": _clip(goal.title, _HOME_TITLE_CHARS),
                "target_date": goal.target_date.isoformat(),
            }
            for goal in goals
        ],
        "enrollments": enrollments,
        "lessons": lessons,
        "history": history,
        "memory": recall_facts(session, actor, inputs.message, personalized=personalization),
        "personalization": personalization,
        "message": inputs.message,
    }
    return _fit_home_context(context, limits.home_context_max_chars if limits else None)


# The newest lesson thread turns the model sees; each is a message and a reply.
_LESSON_HISTORY_TURNS = 20
_LESSON_RESPONSE_CHARS = 500


def _adapt_focus(session, row, lesson, inputs):
    """The learner's latest answer to the question they missed, for an "adapt" turn.

    Reads ``response`` and ``passed`` only. ``Attempt.feedback`` holds the explanation, so
    it is never selected.
    """
    from sqlalchemy import select

    from mytutoros.platform.learning.models import Attempt

    if len(inputs.block_ids) != 1:
        raise PlatformError("validation_error", "Choose the question to review")
    block_id = str(inputs.block_ids[0])
    block = next((item for item in lesson["blocks"] if str(item["id"]) == block_id), None)
    if block is None:
        raise PlatformError("not_found")
    if not str(block.get("type", "")).startswith("quiz."):
        raise PlatformError("validation_error", "Choose a quiz question")
    latest = session.execute(
        select(Attempt.response, Attempt.passed)
        .where(
            Attempt.enrollment_id == row.id,
            Attempt.lesson_id == UUID(str(lesson["id"])),
            Attempt.block_id == inputs.block_ids[0],
        )
        .order_by(Attempt.attempt_number.desc())
        .limit(1)
    ).first()
    if latest is None:
        raise PlatformError("validation_error", "Answer the question first")
    return {
        "block_id": block_id,
        "response": _clip_response(latest.response),
        "passed": latest.passed,
    }


def _clip_response(value):
    """A free-text answer is cut to a fixed length. Other response shapes pass through."""
    if isinstance(value, str):
        return value[:_LESSON_RESPONSE_CHARS]
    if isinstance(value, dict):
        return {key: _clip_response(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_clip_response(item) for item in value]
    return value


def _lesson_chat_context(session, actor, row, release, lesson, inputs):
    """A lesson chat turn's context: the lesson, this thread's history, memory and settings.

    Read-only, so a worker's heartbeat can build it. The history is this learner's own
    answered lesson chat turns of this one lesson, so no other surface's reply reaches it.
    """
    from mytutoros.platform.learning.service import enrollment_view
    from mytutoros.platform.memory.lesson_settings import settings_view
    from mytutoros.platform.memory.notes import note_text
    from mytutoros.platform.memory.service import personalization_on, recall_facts

    history = []
    if inputs.lesson_id is not None:
        thread = lesson_conversation_id(actor, row.id, lesson["id"])
        history = [
            {"role": item["role"], "content": item["content"][:_HOME_HISTORY_CHARS]}
            for item in conversation_messages(
                session,
                actor.user_id,
                actor.tenant_id,
                thread,
                limit=2 * _LESSON_HISTORY_TURNS,
                task_types=frozenset({"learner_chat"}),
            )
        ]
    context = {
        "course_id": str(row.course_id),
        "course_title": release.get("title"),
        "lesson": lesson,
        "progress": enrollment_view(row),
        "message": inputs.message,
        "history": history,
        "memory": recall_facts(session, actor, inputs.message),
        "personalization": personalization_on(session, actor),
        "note": note_text(session, actor, row.id),
        "settings": {"lead": settings_view(session, actor)["lead"]},
    }
    if inputs.turn == "adapt":
        context["focus"] = _adapt_focus(session, row, lesson, inputs)
    return context


def _fit_lesson_context(context, limit=None):
    """Return a copy within the home context budget, unless what must stay is longer.

    The oldest history goes first, then memory facts (oldest last), then the note, then the
    lesson's blocks from the end, never the block a missed question is about. The message,
    the focus, the settings, the progress and the personalization flag are never trimmed.
    """
    budget = int(limit or HOME_CONTEXT_MAX_CHARS)
    fitted = {
        **context,
        "history": list(context["history"]),
        "memory": list(context["memory"]),
        "lesson": {**context["lesson"], "blocks": list(context["lesson"]["blocks"])},
    }

    def too_long():
        return len(json.dumps(fitted, ensure_ascii=False)) > budget

    while too_long() and fitted["history"]:
        fitted["history"].pop(0)
    while too_long() and fitted["memory"]:
        fitted["memory"].pop()
    if too_long():
        fitted["note"] = None
    blocks = fitted["lesson"]["blocks"]
    focus_id = (fitted.get("focus") or {}).get("block_id")
    while too_long():
        last = next(
            (i for i in range(len(blocks) - 1, -1, -1) if str(blocks[i].get("id")) != focus_id),
            None,
        )
        if last is None:
            break
        del blocks[last]
    return fitted


class AgentContextAdapter:
    def check_access(self, session, actor, task_type, inputs, limits=None):
        """Validate and authorize one task's inputs and resources without building context.

        Used by ``start_task`` and the read paths behind ``owned()``. The worker's ``load`` path
        still calls :meth:`build`, so a run is gated by the full build before it starts.
        """
        with actor_resolution_cache(session):
            actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
            inputs = TaskInputs.model_validate(inputs)
            if inputs.turn and task_type != "learner_chat":
                raise PlatformError("validation_error", "Only a lesson chat has a turn kind")
            self._check_branch(session, actor, task_type, inputs)
            return inputs

    def _check_branch(self, session, actor, task_type, inputs):
        lesson = None
        lesson_list = None
        if task_type == "tutor":
            _require(inputs.prompt, "A prompt is required")
            if not inputs.enrollment_id or not inputs.lesson_id or inputs.course_id:
                raise PlatformError("validation_error", "Choose an enrolled lesson")
            from mytutoros.platform.learning.service import _enrollment, _lesson

            row = _enrollment(session, actor, inputs.enrollment_id)
            lesson = _lesson(session, actor, row, inputs.lesson_id)
        elif task_type in {"outline", "draft_blocks"}:
            _require(inputs.prompt, "A prompt is required")
            if not inputs.course_id or inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.content.registry import learner_projection
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            lessons = [
                {
                    "id": x["id"],
                    "title": x["title"],
                    "blocks": learner_projection(x["blocks"]),
                }
                for module in draft["modules"]
                for x in module["lessons"]
            ]
            if inputs.lesson_id:
                lessons = [x for x in lessons if UUID(x["id"]) == inputs.lesson_id]
                if not lessons:
                    raise PlatformError("not_found")
            lesson_list = lessons
        elif task_type == "builder_chat":
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.message, "A message is required")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.courses.service import get_draft

            get_draft(session, actor, inputs.course_id)
        elif task_type in {"assist_block", "assist_explain"}:
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.block_id, "Choose a block")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            if task_type == "assist_block" and not inputs.action:
                raise PlatformError("validation_error", "Choose an action")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            _module, _lesson_row, block = _find_block(draft, inputs.block_id)
            if block is None:
                raise PlatformError("not_found")
        elif task_type == "assist_quiz":
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.lesson_id, "Choose a lesson")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            _module, lesson_row = _find_lesson(draft, inputs.lesson_id)
            if lesson_row is None:
                raise PlatformError("not_found")
        elif task_type == "learner_chat":
            _require(inputs.enrollment_id, "Choose an enrollment")
            _require(inputs.message, "A message is required")
            row, release, lesson = _learner_context(session, actor, inputs)
            if inputs.turn == "adapt":
                _adapt_focus(session, row, lesson, inputs)
        elif task_type == "recommend":
            if inputs.enrollment_id:
                from mytutoros.platform.learning.service import _enrollment

                _enrollment(session, actor, inputs.enrollment_id)
        elif task_type == "home_chat":
            _require(inputs.message, "A message is required")
            _require(inputs.conversation_id, "A conversation is required")
            if inputs.course_id:
                raise PlatformError("validation_error", "Home chat takes no course")
        elif task_type == "course_build":
            _require(inputs.course_id, "Choose a course")
            from mytutoros.platform.courses.service import authorize_course_action

            authorize_course_action(session, actor, inputs.course_id, "course.edit")
        else:
            raise PlatformError("validation_error")
        if inputs.block_ids:
            found = set()
            if task_type in {"tutor", "learner_chat"} and lesson is not None:
                found = {UUID(str(block["id"])) for block in lesson["blocks"]}
            elif task_type in {"outline", "draft_blocks"}:
                found = {
                    UUID(str(block["id"])) for item in lesson_list or [] for block in item["blocks"]
                }
            if task_type in {"tutor", "learner_chat", "outline", "draft_blocks"} and not (
                set(inputs.block_ids) <= found
            ):
                raise PlatformError("not_found")

    def build(self, session, actor, task_type, inputs, limits=None):
        with actor_resolution_cache(session):
            return self._build(session, actor, task_type, inputs, limits)

    def _build(self, session, actor, task_type, inputs, limits=None):
        actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
        inputs = TaskInputs.model_validate(inputs)
        if inputs.turn and task_type != "learner_chat":
            raise PlatformError("validation_error", "Only a lesson chat has a turn kind")
        if task_type == "tutor":
            _require(inputs.prompt, "A prompt is required")
            if not inputs.enrollment_id or not inputs.lesson_id or inputs.course_id:
                raise PlatformError("validation_error", "Choose an enrolled lesson")
            from mytutoros.platform.learning.service import _enrollment, _lesson, enrollment_view

            row = _enrollment(session, actor, inputs.enrollment_id)
            lesson = _lesson(session, actor, row, inputs.lesson_id)
            context = {"lesson": lesson, "progress": enrollment_view(row)}
            resource = ("enrollment", row.id)
            # Context construction is read-only, including first-use preferences:
            # recall_facts never takes the advisory lock that a separate heartbeat
            # reauthorization would deadlock on.
            from sqlalchemy import select

            from mytutoros.platform.memory.service import recall_facts

            context["memory"] = recall_facts(session, actor, inputs.prompt)
            from mytutoros.platform.planner.models import Goal, LearningPlan

            context["plans"] = [
                plan.schedule
                for plan in session.scalars(
                    select(LearningPlan)
                    .join(Goal, Goal.id == LearningPlan.goal_id)
                    .where(
                        LearningPlan.tenant_id == actor.tenant_id,
                        LearningPlan.user_id == actor.user_id,
                        Goal.tenant_id == actor.tenant_id,
                        Goal.user_id == actor.user_id,
                        Goal.enrollment_id == row.id,
                        LearningPlan.state == "accepted",
                    )
                    .limit(10)
                )
                if plan.schedule.get("release_id") == str(row.release_id)
            ]
        elif task_type in {"outline", "draft_blocks"}:
            _require(inputs.prompt, "A prompt is required")
            if not inputs.course_id or inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            # Creator-owned answers need not be disclosed to the model either.
            from mytutoros.platform.content.registry import learner_projection

            context = {
                "title": draft["title"],
                "revision": draft["revision"],
                "lessons": [
                    {"id": x["id"], "title": x["title"], "blocks": learner_projection(x["blocks"])}
                    for m in draft["modules"]
                    for x in m["lessons"]
                ],
            }
            resource = ("course", inputs.course_id)
            if inputs.lesson_id:
                context["lessons"] = [
                    x for x in context["lessons"] if UUID(x["id"]) == inputs.lesson_id
                ]
                if not context["lessons"]:
                    raise PlatformError("not_found")
        elif task_type == "builder_chat":
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.message, "A message is required")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            context = {
                "course": draft,
                "revision": draft["revision"],
                "message": inputs.message,
                "conversation": (
                    conversation_messages(
                        session,
                        actor.user_id,
                        actor.tenant_id,
                        inputs.conversation_id,
                    )
                    if inputs.conversation_id
                    else []
                ),
            }
            resource = ("course", inputs.course_id)
        elif task_type in {"assist_block", "assist_explain"}:
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.block_id, "Choose a block")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            if task_type == "assist_block" and not inputs.action:
                raise PlatformError("validation_error", "Choose an action")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            module, lesson, block = _find_block(draft, inputs.block_id)
            if block is None:
                raise PlatformError("not_found")
            context = {
                "course": draft,
                "revision": draft["revision"],
                "focus": {
                    "module_id": str(module["id"]) if module else None,
                    "lesson_id": str(lesson["id"]),
                    "block": block,
                },
                "action": inputs.action,
                "message": inputs.message or "",
                "conversation": (
                    conversation_messages(
                        session,
                        actor.user_id,
                        actor.tenant_id,
                        inputs.conversation_id,
                    )
                    if inputs.conversation_id
                    else []
                ),
            }
            resource = ("course", inputs.course_id)
        elif task_type == "assist_quiz":
            _require(inputs.course_id, "Choose an editable course")
            _require(inputs.lesson_id, "Choose a lesson")
            if inputs.enrollment_id:
                raise PlatformError("validation_error", "Choose an editable course")
            from mytutoros.platform.courses.service import get_draft

            draft = get_draft(session, actor, inputs.course_id)
            module, lesson = _find_lesson(draft, inputs.lesson_id)
            if lesson is None:
                raise PlatformError("not_found")
            context = {
                "course": draft,
                "revision": draft["revision"],
                "focus": {
                    "module_id": str(module["id"]),
                    "lesson_id": str(lesson["id"]),
                    "lesson": lesson,
                },
                "count": inputs.count or 5,
                "message": inputs.message or "",
                "conversation": (
                    conversation_messages(
                        session, actor.user_id, actor.tenant_id, inputs.conversation_id
                    )
                    if inputs.conversation_id
                    else []
                ),
            }
            resource = ("course", inputs.course_id)
        elif task_type == "learner_chat":
            _require(inputs.enrollment_id, "Choose an enrollment")
            _require(inputs.message, "A message is required")
            row, release, lesson = _learner_context(session, actor, inputs)
            context = _lesson_chat_context(session, actor, row, release, lesson, inputs)
            resource = ("enrollment", row.id)
        elif task_type == "recommend":
            context = _recommendation_context(session, actor, inputs)
            resource = ("enrollment", inputs.enrollment_id) if inputs.enrollment_id else None
        elif task_type == "home_chat":
            # The home chat takes no enrollment: its context is the learner's own rows.
            _require(inputs.message, "A message is required")
            _require(inputs.conversation_id, "A conversation is required")
            if inputs.course_id:
                raise PlatformError("validation_error", "Home chat takes no course")
            context = _home_context(session, actor, inputs, limits)
            resource = None
        elif task_type == "course_build":
            # A build row names only its course. Serving it (and its events) is limited to the
            # course's editors, the same gate every write uses; the build job re-checks its creator.
            _require(inputs.course_id, "Choose a course")
            from mytutoros.platform.courses.service import authorize_course_action

            authorize_course_action(session, actor, inputs.course_id, "course.edit")
            context = {"course_id": str(inputs.course_id)}
            resource = None
        else:
            raise PlatformError("validation_error")
        if inputs.block_ids and ("lesson" in context or "lessons" in context):
            lessons = [context["lesson"]] if "lesson" in context else context["lessons"]
            found = {UUID(b["id"]) for lesson in lessons for b in lesson["blocks"]}
            if not set(inputs.block_ids) <= found:
                raise PlatformError("not_found")
            # A missed question and a lesson opener are taught against the whole lesson, so they
            # are not narrowed; the block id only says where the turn sits in the thread.
            if inputs.turn is None:
                for lesson in lessons:
                    lesson["blocks"] = [
                        b for b in lesson["blocks"] if UUID(b["id"]) in inputs.block_ids
                    ]
        if task_type == "learner_chat":
            context = _fit_lesson_context(
                context, limits.home_context_max_chars if limits else None
            )
        return context, resource


__all__ = [
    "AgentContextAdapter",
    "CourseContentAdapter",
    "LearningProgressAdapter",
    "StorageAdapter",
]
