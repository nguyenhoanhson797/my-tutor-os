"""Staging and accepting a new course from chat.

``propose.create_course`` is the one build operation that has no course to bind to yet, so its
proposal cannot live on ``platform_draft_proposals`` (``course_id`` there is a foreign key to a
course that does not exist). It is kept on the producing task's ``output["proposal"]`` instead,
tagged ``kind: "create_course"``, and the task row stays the proposal's identity (id = task id), the
same id accept and discard resolve.

Where the course id comes from, and who decides it:

* While staging there is no course id at all. The model supplies content only (title, summary,
  audience, level, outline). The tool never reads a ``course_id`` from the model.
* On accept, ``courses.service.create_course`` allocates the id, in the accepting person's own
  tenant, owned by them. The id is written back to the proposal as ``created_course_id``.
* A later turn in the same conversation is bound to that course by the server:
  :func:`conversation_course` reads the accepted proposal off this person's own task rows and
  re-checks ``course.edit`` on it. A model-supplied or client-supplied id is never consulted.
"""

from copy import deepcopy
from dataclasses import dataclass, field
from uuid import UUID, uuid4

from sqlalchemy import select

from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from .navigation import target_of

CREATE_COURSE = "create_course"
PATH = "path"

#: Proposal kinds with no ``DraftProposal`` row: the task's output snapshot is their record.
ROWLESS_KINDS = frozenset({CREATE_COURSE, PATH})

#: The roles that may create a course (the same set ``courses.service.create_course`` enforces).
CREATOR_ROLES = frozenset({"creator", "owner", "admin"})

MAX_MODULES = 20
MAX_LESSONS_PER_MODULE = 20
MAX_TITLE_CHARS = 200
MAX_SUMMARY_CHARS = 2000
MAX_AUDIENCE_CHARS = 300
LEVELS = ("beginner", "intermediate", "advanced")

NOT_A_CREATOR = (
    "You do not have permission to create courses in this workspace. Say so plainly and offer "
    "to help with the courses the person can already read; do not retry."
)


def can_create_course(actor) -> bool:
    """Whether this actor may create a course. Fails closed on a missing or odd actor."""
    roles = getattr(actor, "roles", None)
    try:
        return bool(set(roles or ()) & CREATOR_ROLES)
    except TypeError:
        return False


def _title(value, label):
    text = " ".join(str(value or "").split())
    if not text:
        raise ValueError(f"{label} is required")
    return text[:MAX_TITLE_CHARS]


def _outline_modules(outline):
    if outline is None:
        return []
    if not isinstance(outline, list) or len(outline) > MAX_MODULES:
        raise ValueError(f"outline must be a list of at most {MAX_MODULES} modules")
    modules = []
    for position, item in enumerate(outline):
        if not isinstance(item, dict):
            raise ValueError("each outline module must be an object with a title")
        lessons_in = item.get("lessons") or []
        if not isinstance(lessons_in, list) or len(lessons_in) > MAX_LESSONS_PER_MODULE:
            raise ValueError(f"a module takes at most {MAX_LESSONS_PER_MODULE} lessons")
        lessons = []
        for index, lesson in enumerate(lessons_in):
            lesson_title = lesson.get("title") if isinstance(lesson, dict) else lesson
            lessons.append(
                {
                    "id": str(uuid4()),
                    "title": _title(lesson_title, "lesson title"),
                    "position": index,
                    "blocks": [],
                }
            )
        modules.append(
            {
                "id": str(uuid4()),
                "title": _title(item.get("title"), "module title"),
                "position": position,
                "lessons": lessons,
            }
        )
    return modules


def build_course_payload(args: dict) -> dict:
    """The course content to create, from the model's arguments. Raises ``ValueError``.

    Validated with the same ``CourseInput`` the product uses, so an accept cannot fail on shape.
    """
    from pydantic import ValidationError

    from mytutoros.platform.courses.schemas import CourseInput

    title = _title(args.get("title"), "title")
    summary = str(args.get("summary") or "").strip()[:MAX_SUMMARY_CHARS]
    audience = " ".join(str(args.get("audience") or "").split())[:MAX_AUDIENCE_CHARS]
    level = args.get("level") or "beginner"
    if level not in LEVELS:
        raise ValueError(f"level must be one of {', '.join(LEVELS)}")
    description = summary
    if audience:
        description = f"{summary}\n\nAudience: {audience}".strip()
    payload = {
        "title": title,
        "description": description,
        "level": level,
        "modules": _outline_modules(args.get("outline")),
    }
    try:
        CourseInput.model_validate(payload)
    except ValidationError as error:
        raise ValueError("the course outline is not valid") from error
    return payload


@dataclass
class CourseCreationRecorder:
    """Stage at most one create-course proposal for one task. Never writes product data."""

    course: dict | None = None
    audience: str = ""
    slot: object = None
    _created_at: str = field(default="", repr=False)

    def stage(self, args: dict) -> int:
        if self.slot is not None and not self.slot.allows(CREATE_COURSE):
            raise ValueError(
                "Another proposal is already open in this turn. Wait for the person to accept it."
            )
        if self.course is not None:
            raise ValueError(
                "A course is already proposed in this turn. Wait for the person to accept it."
            )
        course = build_course_payload(args)
        # Claim only once the payload is valid, so one bad call does not block the turn.
        if self.slot is not None:
            self.slot.claim(CREATE_COURSE)
        self.course = course
        self.audience = " ".join(str(args.get("audience") or "").split())[:MAX_AUDIENCE_CHARS]
        self._created_at = utcnow().isoformat()
        return 0

    @property
    def ops(self):
        return [] if self.course is None else [{"op": CREATE_COURSE, "course": self.course}]

    def summary(self) -> str:
        if self.course is None:
            return ""
        modules = self.course["modules"]
        lessons = sum(len(module["lessons"]) for module in modules)
        return (
            f"Create course {self.course['title']} ({len(modules)} modules, {lessons} lessons)"
        )[:2000]

    def snapshot(self, status="pending", proposal_id=None) -> dict | None:
        if self.course is None:
            return None
        return {
            "id": str(proposal_id) if proposal_id is not None else str(uuid4()),
            "kind": CREATE_COURSE,
            "course_id": None,
            "base_revision": 0,
            "ops": self.ops,
            "course": deepcopy(self.course),
            "audience": self.audience,
            "summary": self.summary(),
            "status": status,
            "created_at": self._created_at or utcnow().isoformat(),
        }


def is_create_proposal(proposal) -> bool:
    return isinstance(proposal, dict) and proposal.get("kind") == CREATE_COURSE


def is_rowless_proposal(proposal) -> bool:
    return isinstance(proposal, dict) and proposal.get("kind") in ROWLESS_KINDS


class ProposalSlot:
    """One proposal per turn: the first recorder to stage claims it, the others are refused.

    A task's output carries a single proposal and its id is the task's id, so a turn that stages
    course edits cannot also stage a path (or the reverse).
    """

    def __init__(self):
        self.kind = None

    def allows(self, kind: str) -> bool:
        """Whether ``kind`` could claim the slot, without claiming it."""
        return self.kind is None or self.kind == kind

    def claim(self, kind: str) -> bool:
        if self.kind is None:
            self.kind = kind
        return self.kind == kind


_CREATE_KEYS = {
    "id",
    "kind",
    "course_id",
    "base_revision",
    "ops",
    "course",
    "audience",
    "summary",
    "status",
    "created_at",
    "created_course_id",
    # Set on an accepted proposal: the target it made, and the build an accept started for it.
    "target",
    "build_task_id",
}
_PATH_KEYS = {
    "id",
    "kind",
    "course_id",
    "path_id",
    "base_revision",
    "ops",
    "path",
    "preview",
    "summary",
    "status",
    "created_at",
    "created_path_id",
    "target",
}


def valid_rowless_proposal(proposal, statuses) -> bool:
    """Shape check for a create-course or path proposal in the output contract."""
    if proposal.get("kind") == PATH:
        from .path_proposals import valid_path_proposal

        return (
            set(proposal) <= _PATH_KEYS
            and proposal.get("status") in statuses
            and isinstance(proposal.get("summary", ""), str)
            and len(proposal.get("summary", "")) <= 2000
            and valid_path_proposal(proposal)
        )
    return set(proposal) <= _CREATE_KEYS and valid_create_proposal(proposal, statuses)


def valid_create_proposal(proposal, statuses) -> bool:
    """Shape check for the output contract. The course itself was validated when staged."""
    try:
        from mytutoros.platform.courses.schemas import CourseInput

        CourseInput.model_validate(proposal["course"])
        if proposal.get("id") is not None:
            UUID(str(proposal["id"]))
        if proposal.get("created_course_id") is not None:
            UUID(str(proposal["created_course_id"]))
    except Exception:
        return False
    return (
        proposal.get("course_id") is None
        and proposal.get("base_revision") == 0
        and proposal.get("status") in statuses
        and isinstance(proposal.get("ops"), list)
        and len(proposal["ops"]) == 1
        and isinstance(proposal.get("summary", ""), str)
        and len(proposal.get("summary", "")) <= 2000
    )


def accept_create_course(session, actor, task, proposal, sync_output):
    """Create the course from an accepted proposal, once, as the accepting person.

    ``task`` is already locked by the caller, so two accepts serialize here: the second one sees
    ``accepted`` and returns the first one's course instead of creating another.
    """
    from mytutoros.platform.courses.service import create_course, get_draft

    status = proposal.get("status")
    if status == "accepted":
        course_id = UUID(str(proposal["created_course_id"]))
        draft = get_draft(session, actor, course_id)
        # The build an earlier accept started, so a retried accept answers the same way.
        build_id = proposal.get("build_task_id")
        return _accept_result(
            proposal, draft, build={"task_id": str(build_id)} if build_id else None
        )
    if status != "pending":
        raise PlatformError(
            "conflict", "This proposal is no longer pending", details={"status": status}
        )
    # Tenant and owner come from the accepting actor, never from the stored proposal.
    # ``create_course`` re-reads the person's role from the database and refuses a non-creator
    # with ``forbidden``, so a role withdrawn after staging cannot be used to create a course.
    draft = create_course(session, actor, deepcopy(proposal["course"]))
    created = {
        "created_course_id": draft["id"],
        "status": "accepted",
        "target": target_of("course", draft["id"], draft["title"], "created"),
    }
    updated = sync_output(created)
    # The course is the accept's; the build it asks for starts with it, in the same transaction, or
    # not at all. A build that cannot start is reported, and the accept still stands.
    from .course_build import start_build_for_accept

    build = start_build_for_accept(session, actor, UUID(str(draft["id"])), task.id)
    if build.get("task_id"):
        # Kept on the accepted proposal, so a reloaded chat card can still open the build.
        sync_output({"build_task_id": build["task_id"]})
    return _accept_result({**proposal, **updated, **created}, draft, build=build)


def _accept_result(proposal, draft, build=None):
    result = {
        "proposal": {**proposal, "task_id": proposal.get("id")},
        "course": {
            "id": draft["id"],
            "title": draft["title"],
            "revision": draft["revision"],
        },
        "target": target_of("course", draft["id"], draft["title"], "created"),
        "revision": draft["revision"],
        "content": {key: value for key, value in draft.items() if key != "tenant_id"},
    }
    if build is not None:
        result["build"] = build
    return result


def conversation_results(session, actor, conversation_id, limit=5):
    """What this person's turns in a conversation have already accepted, newest first.

    Read off their own task rows, and only the ``target`` the accept recorded: a course or path id
    and title. The next turn gets these in its context, so "open it" or "add a module" does not
    need the person to say which course again. The model is shown them; it is never trusted with
    them, because ``app.open`` checks every id again before it opens anything.
    """
    if not conversation_id:
        return []
    try:
        conversation = UUID(str(conversation_id))
    except (TypeError, ValueError):
        return []
    rows = session.scalars(
        select(AgentTask)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.conversation_id == conversation,
            AgentTask.output["proposal"]["status"].astext == "accepted",
        )
        .order_by(AgentTask.created_at.desc())
        .limit(limit)
    ).all()
    results = []
    for row in rows:
        target = ((row.output or {}).get("proposal") or {}).get("target")
        if isinstance(target, dict) and target.get("kind") in {"course", "path"}:
            results.append({key: target[key] for key in ("kind", "id", "title") if key in target})
    return results


def conversation_course(session, actor, conversation_id):
    """The course a conversation of this person's own created, if they can still edit it.

    Read off the person's own accepted create-course proposals on tasks of that conversation. The
    answer is ``None`` when there is none, when the id is malformed, or when ``course.edit`` is
    refused (deleted, transferred, or the role withdrawn): the turn then simply runs without a
    course rather than failing.
    """
    if not conversation_id:
        return None
    try:
        conversation = UUID(str(conversation_id))
    except (TypeError, ValueError):
        return None
    rows = session.scalars(
        select(AgentTask)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.conversation_id == conversation,
            AgentTask.output["proposal"]["kind"].astext == CREATE_COURSE,
            AgentTask.output["proposal"]["status"].astext == "accepted",
        )
        .order_by(AgentTask.created_at.desc())
        .limit(1)
    ).all()
    for row in rows:
        try:
            course_id = UUID(str(row.output["proposal"]["created_course_id"]))
            from mytutoros.platform.courses.service import authorize_course_action

            authorize_course_action(session, actor, course_id, "course.edit")
        except Exception:
            return None
        return course_id
    return None


def model_view(draft: dict) -> dict:
    """A draft as the model may see it: blocks reduced to their learner projection (no keys)."""
    from mytutoros.platform.content.registry import learner_projection

    view = deepcopy(draft)
    for module in view.get("modules") or []:
        for lesson in module.get("lessons") or []:
            lesson["blocks"] = learner_projection(lesson.get("blocks") or [])
    return view
