"""AI draft proposals: staged on ``platform_draft_proposals``, applied only on accept.

The proposal's durable row is written by the worker in the same transaction as the task's
output, and its primary key is the producing task's id, which is the id the API lists and
resolves. Status moves (accept, partial accept, stale, discard) happen on the row; the
task's ``output["proposal"]`` snapshot is kept in step so the task view stays truthful.

Tasks that staged a proposal into their output before migration 0020 keep working: the
backfill moved pending ones into the table, and resolution falls back to the output
snapshot for anything the backfill did not cover (older non-pending rows, snapshots
written directly by pre-migration workers). In production that fallback no longer finds
anything; it is kept harmless on purpose.
"""

from copy import deepcopy
from dataclasses import dataclass, field
from uuid import UUID, uuid4

from sqlalchemy import select

from mytutoros.platform.agent.models import AgentTask, DraftProposal
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.courses.ops import OpError, apply_ops
from mytutoros.platform.courses.service import (
    apply_draft_ops,
    authorize_course_action,
    check_revision,
)
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from . import creation
from .navigation import target_of
from .policy import PROPOSAL_STATUSES, WRITE_TASK_TYPES
from .preview import blocks_preview, fields_preview, for_proposal

# Task types whose run may have staged a proposal. The home and recommend chats stage one when
# the person asks them to build: a new course, or a change to the course their conversation made.
PROPOSING_TASK_TYPES = WRITE_TASK_TYPES | {"home_chat", "recommend"}


CHANGE_LINES = 10
CHANGE_CHARS = 200


def event_payload(proposal):
    """What the chat needs to draw a proposal card, from a staged snapshot.

    The task row stays the durable record; this is the display copy the ``proposal`` event
    carries so the card can name what will change and call accept or discard by id. It holds
    the summary lines, never the operations themselves.
    """
    summary = str(proposal.get("summary") or "")
    changes = [line.strip()[:CHANGE_CHARS] for line in summary.split("; ") if line.strip()][
        :CHANGE_LINES
    ]
    payload = {
        "id": str(proposal["id"]),
        "kind": str(proposal.get("kind") or "course_ops"),
        "status": str(proposal.get("status") or "pending"),
        "base_revision": proposal["base_revision"],
        "summary": summary,
        "ops": len(proposal["ops"]),
        "changes": changes,
    }
    if proposal.get("course_id"):
        payload["course_id"] = str(proposal["course_id"])
    if proposal.get("path_id"):
        payload["path_id"] = str(proposal["path_id"])
    preview = for_proposal(proposal)
    if preview is not None:
        payload["preview"] = preview
    return payload


class ProposalRejected(Exception):
    """One proposed operation failed validation against the base plus earlier ops."""

    def __init__(self, code):
        self.code = code
        super().__init__(code)


def _describe(op):
    kind = op.get("op", "change")
    if kind == "add_module":
        return f"Add module {op.get('module', {}).get('title', '')}".strip()
    if kind == "add_lesson":
        return f"Add lesson {op.get('lesson', {}).get('title', '')}".strip()
    if kind in {"add_block", "update_block"}:
        # Name the block's type, so a quiz question reads as one in the proposal card.
        block = op.get("block")
        block_type = block.get("type") if isinstance(block, dict) else None
        verb = "Add" if kind == "add_block" else "Update"
        return (
            f"{verb} {block_type} block"
            if isinstance(block_type, str) and block_type
            else f"{verb} block"
        )
    if kind in {"move_module", "move_lesson", "move_block"}:
        return f"Move {kind.split('_')[1]}"
    if kind in {"remove_module", "remove_lesson", "remove_block"}:
        return f"Remove {kind.split('_')[1]}"
    if kind.startswith("update_"):
        return f"Update {kind.split('_')[1]}"
    return kind.replace("_", " ").capitalize()


def _title_key(value):
    return " ".join(str(value or "").split()).casefold()


def _duplicate_lesson(content, op):
    """Whether ``op`` adds a lesson its module already has, by title.

    ``content`` is the base plus every earlier op of this proposal, so a lesson staged a moment
    ago counts the same as one the course already holds. Staging it again would add it twice
    when the person accepts.
    """
    if op.get("op") != "add_lesson":
        return False
    wanted = _title_key((op.get("lesson") or {}).get("title"))
    if not wanted:
        return False
    for module in content.get("modules") or []:
        if str(module.get("id")) == str(op.get("module_id")):
            return any(
                _title_key(lesson.get("title")) == wanted for lesson in module.get("lessons") or []
            )
    return False


_UPDATE_SCOPE = {"update_course": "course", "update_module": "module", "update_lesson": "lesson"}


def _find_item(content, op):
    """The course, module or lesson an update op names, as it is in ``content`` now."""
    if op.get("op") == "update_course":
        return content
    wanted = str(op.get("id"))
    for module in content.get("modules") or []:
        if op.get("op") == "update_module" and str(module.get("id")) == wanted:
            return module
        for lesson in module.get("lessons") or []:
            if op.get("op") == "update_lesson" and str(lesson.get("id")) == wanted:
                return lesson
    return None


def _field_changes(content, op):
    """One before/after row per field an update op sets. Other ops change no field."""
    scope = _UPDATE_SCOPE.get(op.get("op"))
    patch = op.get("patch")
    if scope is None or not isinstance(patch, dict):
        return []
    item = _find_item(content, op) or {}
    return [
        {
            "scope": scope,
            "field": key,
            "before": item.get(key),
            "after": value,
        }
        for key, value in patch.items()
    ]


@dataclass
class ProposalRecorder:
    """Stage validated draft ops for one task. Never writes product data."""

    course_id: str
    base_revision: int
    base_content: dict
    ops: list[dict] = field(default_factory=list)
    descriptions: list[str] = field(default_factory=list)
    #: The before and after of each field an update op changes, for the card.
    changed: list[dict] = field(default_factory=list)
    #: Shared with the other recorders of one turn: one proposal per turn (see ``creation``).
    slot: object = field(default=None, repr=False)
    _working: dict = field(init=False, repr=False)

    def __post_init__(self):
        # A draft view carries server-only keys (id, tenant_id, revision, imported).
        # ``apply_ops`` validates a strict CourseInput, so keep only its fields.
        from mytutoros.platform.courses.schemas import CourseInput

        self.base_content = {
            key: deepcopy(value)
            for key, value in self.base_content.items()
            if key in CourseInput.model_fields
        }
        self._working = deepcopy(self.base_content)

    def propose(self, op: dict, description: str = "") -> int:
        """Validate ``op`` against the base plus earlier ops, then append it.

        Raises :class:`ProposalRejected` with the operations module's reason code.
        """
        if self.slot is not None and not self.slot.allows("ops"):
            raise ProposalRejected("another_proposal_open")
        if _duplicate_lesson(self._working, op):
            # The reason code is what the model reads back, so it names the cause.
            raise ProposalRejected("duplicate_lesson")
        # Read the values an update replaces before the op changes them.
        change = _field_changes(self._working, op)
        try:
            self._working = apply_ops(self._working, [op])
        except OpError as error:
            raise ProposalRejected(error.code) from None
        # Claim only once the op is valid, so one bad call does not block the turn.
        if self.slot is not None:
            self.slot.claim("ops")
        self.ops.append(op)
        self.descriptions.append(description or _describe(op))
        self.changed.extend(change)
        return len(self.ops) - 1

    @property
    def content(self) -> dict:
        return self._working

    def summary(self) -> str:
        if not self.descriptions:
            return ""
        shown = self.descriptions[:10]
        if len(self.descriptions) > len(shown):
            shown.append(f"and {len(self.descriptions) - len(shown)} more")
        return "; ".join(shown)[:2000]

    def snapshot(self, status="pending", proposal_id=None) -> dict | None:
        if not self.ops:
            return None
        if status not in PROPOSAL_STATUSES:
            raise ValueError(status)
        snapshot = {
            # The task row is the proposal's durable identity, so the id returned by
            # the API is exactly the id accept and discard resolve.
            "id": str(proposal_id) if proposal_id is not None else str(uuid4()),
            "course_id": str(self.course_id),
            "base_revision": int(self.base_revision),
            "ops": list(self.ops),
            "summary": self.summary(),
            "status": status,
            "created_at": utcnow().isoformat(),
        }
        # A metadata edit draws the fields it replaces; a block edit draws the blocks it adds,
        # updates and removes, in op order. The blocks summary names what changed and where; the
        # block content stays in ``ops`` and the studio renders it from there, because a full
        # block is far too large for the event payload this snapshot travels in.
        blocks = blocks_preview(self.ops, self.base_content)
        if blocks is not None:
            snapshot["preview"] = blocks
        elif self.changed:
            snapshot["preview"] = fields_preview(self.changed)
        return snapshot


def _snapshot(row):
    value = (row.output or {}).get("proposal")
    if not isinstance(value, dict) or not isinstance(value.get("ops"), list):
        return None
    return value


def _view_from_row(row, stale_index=None):
    view = {
        "id": str(row.id),
        "course_id": str(row.course_id),
        "base_revision": int(row.base_revision),
        "ops": list(row.ops or []),
        "summary": row.summary or "",
        "status": row.status,
        "created_at": row.created_at.isoformat(),
        "task_id": str(row.task_id),
    }
    if row.accepted_op_indexes is not None:
        view["accepted_indexes"] = list(row.accepted_op_indexes)
    if stale_index is not None:
        view["stale_index"] = stale_index
    return view


def _view_from_output(task, proposal):
    return {
        **proposal,
        "id": str(proposal.get("id") or task.id),
        "task_id": str(task.id),
    }


def record_task_proposal(session, task):
    """Persist the durable row for a proposal the worker staged into ``task.output``.

    Called from the job's write phase, so the row and the output snapshot commit or
    roll back together.
    """
    proposal = _snapshot(task)
    if proposal is None or creation.is_rowless_proposal(proposal):
        # A create-course or path proposal has no course to hang a row on: the task's output
        # snapshot is its record until an accept creates the course or edits the path.
        return
    session.add(
        DraftProposal(
            id=task.id,
            task_id=task.id,
            tenant_id=task.tenant_id,
            course_id=UUID(str(proposal["course_id"])),
            author_id=task.user_id,
            base_revision=int(proposal["base_revision"]),
            ops=list(proposal["ops"]),
            summary=str(proposal.get("summary") or ""),
            status=str(proposal.get("status") or "pending"),
            accepted_op_indexes=proposal.get("accepted_indexes"),
        )
    )
    session.flush()


def _materialize(session, task, proposal):
    """Move an output-staged proposal into its durable row (id = the task's id)."""
    row = DraftProposal(
        id=task.id,
        task_id=task.id,
        tenant_id=task.tenant_id,
        course_id=UUID(str(proposal["course_id"])),
        author_id=task.user_id,
        base_revision=int(proposal["base_revision"]),
        ops=list(proposal["ops"]),
        summary=str(proposal.get("summary") or ""),
        status=str(proposal.get("status") or "pending"),
        accepted_op_indexes=proposal.get("accepted_indexes"),
    )
    session.add(row)
    session.flush()
    return row


def _sync_output(session, task, row, extra=None):
    """Keep the task's output snapshot in step with the durable row."""
    output = task.output if isinstance(task.output, dict) else None
    if output is None or not isinstance(output.get("proposal"), dict):
        return
    snapshot = {
        **output["proposal"],
        "id": str(row.id),
        "status": row.status,
    }
    if row.accepted_op_indexes is not None:
        snapshot["accepted_indexes"] = list(row.accepted_op_indexes)
    else:
        snapshot.pop("accepted_indexes", None)
    if extra:
        snapshot.update(extra)
    task.output = {**output, "proposal": snapshot}
    session.flush()


def _sync_create(session, task, extra):
    """Write fields onto a create-course proposal's snapshot and return it."""
    output = task.output if isinstance(task.output, dict) else {}
    snapshot = {**output["proposal"], **extra}
    task.output = {**output, "proposal": snapshot}
    session.flush()
    return snapshot


def _discard_create(session, task, proposal):
    status = proposal.get("status")
    if status not in {"pending", "stale"}:
        raise PlatformError(
            "conflict", "This proposal is no longer pending", details={"status": status}
        )
    snapshot = _sync_create(session, task, {"status": "discarded"})
    return {**snapshot, "task_id": str(task.id)}


def _resolve(session, actor, proposal_id):
    """Resolve a proposal id to its durable row or its output snapshot, locked.

    The task row is locked first (the same order account deletion uses: task, then its
    children), then the proposal row. Because the row's id is the task's id, the task-id
    lookup covers every proposal written since 0020; the output-id lookup keeps
    pre-migration snapshots resolvable, including ones whose stored id predates the
    id-equals-task-id fix. Returns ``(row, task)``; a row, when present, is the live
    state and the output snapshot only mirrors it.
    """
    task = session.scalar(
        select(AgentTask)
        .where(
            AgentTask.id == proposal_id,
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if task is None:
        task = session.scalar(
            select(AgentTask)
            .where(
                AgentTask.tenant_id == actor.tenant_id,
                AgentTask.user_id == actor.user_id,
                AgentTask.output["proposal"]["id"].astext == str(proposal_id),
            )
            .order_by(AgentTask.created_at.desc())
            .limit(1)
            .with_for_update()
        )
    if task is None:
        return None, None
    row = session.scalar(
        select(DraftProposal)
        .where(
            DraftProposal.id == task.id,
            DraftProposal.tenant_id == actor.tenant_id,
            DraftProposal.author_id == actor.user_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is not None:
        return row, task
    if _snapshot(task) is not None:
        return None, task
    return None, None


def _selected_ops(ops, op_indexes):
    if op_indexes is None:
        return list(ops), list(range(len(ops)))
    if not op_indexes or len(set(op_indexes)) != len(op_indexes):
        raise PlatformError("validation_error", "Invalid operation selection")
    for index in op_indexes:
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(ops):
            raise PlatformError("validation_error", "Invalid operation selection")
    return [ops[index] for index in op_indexes], list(op_indexes)


def list_proposals(session, actor, course_id, status="pending"):
    if status is not None and status not in PROPOSAL_STATUSES:
        raise PlatformError("validation_error", "Unknown proposal status")
    # Only course editors may see staged draft operations.
    authorize_course_action(session, actor, course_id, "course.edit")
    filters = [
        DraftProposal.tenant_id == actor.tenant_id,
        DraftProposal.author_id == actor.user_id,
        DraftProposal.course_id == course_id,
    ]
    if status is not None:
        filters.append(DraftProposal.status == status)
    rows = session.scalars(
        select(DraftProposal).where(*filters).order_by(DraftProposal.created_at.desc()).limit(100)
    ).all()
    # Output-staged proposals the table does not know (pre-migration rows the backfill
    # skipped because they were no longer pending). Never duplicate a proposal that
    # already has its durable row.
    known = {row.id for row in rows}
    tasks = session.scalars(
        select(AgentTask)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.inputs["course_id"].astext == str(course_id),
        )
        .order_by(AgentTask.created_at.desc())
        .limit(100)
    ).all()
    staged = [(row.created_at, _view_from_row(row)) for row in rows]
    for task in tasks:
        if task.id in known:
            continue
        proposal = _snapshot(task)
        if proposal is None:
            continue
        if status is not None and proposal.get("status") != status:
            continue
        staged.append((task.created_at, _view_from_output(task, proposal)))
    staged.sort(key=lambda pair: pair[0], reverse=True)
    return {"items": [view for _, view in staged[:100]]}


def accept_proposal(session, actor, proposal_id, op_indexes, expected_revision):
    row, task = _resolve(session, actor, proposal_id)
    if row is None and task is None:
        raise PlatformError("not_found")
    if task.task_type not in PROPOSING_TASK_TYPES:
        raise PlatformError("not_found")
    proposal = _snapshot(task)
    if row is None and creation.is_rowless_proposal(proposal):
        sync = lambda extra: _sync_create(session, task, extra)  # noqa: E731
        if proposal["kind"] == creation.PATH:
            from .path_proposals import accept_path

            return accept_path(session, actor, task, proposal, sync)
        return creation.accept_create_course(session, actor, task, proposal, sync)
    if row is None:
        if proposal is None:
            raise PlatformError("not_found")
        row = _materialize(session, task, proposal)
    course_id = row.course_id
    base_revision = int(row.base_revision)
    # The real gate: a course editor. Raises not_found/forbidden otherwise.
    authorize_course_action(session, actor, course_id, "course.edit")
    draft = session.scalar(
        select(CourseDraft)
        .where(CourseDraft.id == course_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if draft is None:
        raise PlatformError("not_found")
    selected, indexes = _selected_ops(list(row.ops or []), op_indexes)
    current_revision = draft.revision
    status = row.status
    if status in {"accepted", "partially_accepted"}:
        # A repeated accept with the same selection is a retry, not a conflict.
        if indexes != list(row.accepted_op_indexes or []):
            raise PlatformError(
                "conflict",
                "This proposal was already accepted",
                details={"status": status},
            )
        target = target_of("course", course_id, (draft.content or {}).get("title"), "updated")
        lesson = lesson_of_update(selected)
        if lesson is not None:
            target["lesson_id"] = lesson
        return {
            "proposal": _view_from_row(row),
            "revision": current_revision,
            "content": dict(draft.content),
            "target": target,
        }
    if status != "pending":
        raise PlatformError(
            "conflict",
            "This proposal is no longer pending",
            details={"status": status},
        )
    # If-Match is only the strict guard: it must name the revision being replaced.
    if expected_revision != current_revision:
        check_revision(current_revision, expected_revision)
    if base_revision != current_revision:
        # The proposal was staged on an older revision. Replay the selected ops on
        # the current content, or report a stale proposal with the failing index
        # instead of silently overwriting another edit.
        try:
            apply_ops(draft.content, selected)
        except OpError as error:
            row.status = "stale"
            row.updated_at = utcnow()
            session.flush()
            _sync_output(session, task, row, extra={"stale_index": error.index})
            # Returned rather than raised: the router sends the 409, and the stale
            # status survives because this transaction is not rolled back.
            return {
                "stale": True,
                "code": "proposal_stale",
                "message": "This proposal is out of date",
                "details": {"index": error.index, "reason": error.code},
                "proposal": _view_from_row(row, stale_index=error.index),
                "revision": current_revision,
            }
    result = apply_draft_ops(session, actor, course_id, selected, current_revision)
    row.status = "accepted" if len(selected) == len(row.ops or []) else "partially_accepted"
    row.accepted_op_indexes = indexes
    row.updated_at = utcnow()
    session.flush()
    target = target_of("course", course_id, (result["content"] or {}).get("title"), "updated")
    lesson = lesson_of_update(selected)
    if lesson is not None:
        target["lesson_id"] = lesson
    _sync_output(session, task, row, extra={"target": target})
    return {
        "proposal": _view_from_row(row),
        "revision": result["revision"],
        "content": result["content"],
        "target": target,
    }


def lesson_of_update(ops):
    """The one lesson the accepted ops edit, when they edit exactly one; ``None`` otherwise.

    The result card offers "Open lesson" only then. A proposal that edits several lessons opens the
    course, where all of them can be seen.
    """
    lessons = {str(op.get("id")) for op in ops if op.get("op") == "update_lesson"}
    return lessons.pop() if len(lessons) == 1 else None


def discard_proposal(session, actor, proposal_id):
    row, task = _resolve(session, actor, proposal_id)
    if row is None and task is None:
        raise PlatformError("not_found")
    if task.task_type not in PROPOSING_TASK_TYPES:
        raise PlatformError("not_found")
    if row is None:
        proposal = _snapshot(task)
        if proposal is None:
            raise PlatformError("not_found")
        if creation.is_rowless_proposal(proposal):
            return _discard_create(session, task, proposal)
        row = _materialize(session, task, proposal)
    if row.status not in {"pending", "stale"}:
        raise PlatformError(
            "conflict",
            "This proposal is no longer pending",
            details={"status": row.status},
        )
    row.status = "discarded"
    row.updated_at = utcnow()
    session.flush()
    _sync_output(session, task, row)
    return _view_from_row(row)


__all__ = [
    "ProposalRecorder",
    "ProposalRejected",
    "accept_proposal",
    "discard_proposal",
    "list_proposals",
    "record_task_proposal",
]
