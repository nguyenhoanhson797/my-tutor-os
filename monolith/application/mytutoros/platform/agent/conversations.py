"""Builder conversations, stored on ``platform_agent_conversations``.

A conversation row records that a person has a conversation under an identifier; the
turns are still the person's agent tasks, now linked by the task's ``conversation_id``
column. The identifier stays scoped to its owner, exactly as the task-input queries
always behaved, and rows created before migration 0020 are answered through their
``inputs`` fallback.
"""

from uuid import UUID, uuid5

from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import distinct_on

from mytutoros.platform.agent.activity_rows import ACTIVITY_TYPES, activity_rows
from mytutoros.platform.agent.models import AgentConversation, AgentTask
from mytutoros.platform.agent.quiz_turns import (
    QUIZ_KEY,
    RESULTS_KEY,
    stored_from_log,
    stored_quiz,
    stored_quiz_results,
)
from mytutoros.platform.agent.surfaces import STORED_KEY, a2ui_enabled, read_surface
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

HOME_KIND = "home"
HOME_TITLE_CHARS = 80
LESSON_KIND = "lesson"
# What a lesson thread read returns, and so what a reload can show.
LESSON_THREAD_TURNS = 200
# A fixed project namespace: changing it would orphan every stored lesson thread.
_LESSON_NAMESPACE = UUID("6f1b7e0a-3c52-4d0e-9a41-5b8e2f7c91d4")


def _turns_filter(user_id, tenant_id, conversation_id):
    # The column is primary; the inputs fallback answers rows the column never met
    # (and is unreachable once migration 0020 has backfilled them).
    return and_(
        AgentTask.user_id == user_id,
        AgentTask.tenant_id == tenant_id,
        or_(
            AgentTask.conversation_id == conversation_id,
            and_(
                AgentTask.conversation_id.is_(None),
                AgentTask.inputs["conversation_id"].astext == str(conversation_id),
            ),
        ),
    )


def _turns_statement(user_id, tenant_id, conversation_id):
    return (
        select(AgentTask)
        .where(_turns_filter(user_id, tenant_id, conversation_id))
        .order_by(AgentTask.created_at)
    )


def ensure_conversation(session, actor, conversation_id, kind=None):
    """Record the conversation row when this person has no turn in it yet.

    ``kind`` names the surface that owns the conversation. A row without a kind takes
    the given one; a row already carrying a different kind is refused.

    Called from start_task inside the per-user advisory lock, so a concurrent start
    cannot race the insert for the same owner.
    """
    conversation_id = UUID(str(conversation_id))
    existing = session.scalar(
        select(AgentConversation).where(
            AgentConversation.id == conversation_id,
            AgentConversation.tenant_id == actor.tenant_id,
            AgentConversation.user_id == actor.user_id,
        )
    )
    if existing is not None:
        if kind is not None:
            if existing.kind is None:
                existing.kind = kind
            elif existing.kind != kind:
                raise PlatformError(
                    "validation_error", "This conversation belongs to another surface"
                )
        return existing
    row = AgentConversation(
        id=conversation_id,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        kind=kind,
        created_at=utcnow(),
    )
    session.add(row)
    session.flush()
    return row


def conversation_messages(session, user_id, tenant_id, conversation_id, limit=20, task_types=None):
    """The latest ``limit`` user/assistant messages of one conversation, oldest first.

    The newest answered turns are read first, so a long conversation keeps its recent
    context instead of its opening turns. ``task_types``, when given, reads only turns of
    those task types, so one surface never sees another surface's replies.
    """
    where = [_turns_filter(user_id, tenant_id, conversation_id), AgentTask.output.is_not(None)]
    if task_types is not None:
        where.append(AgentTask.task_type.in_(sorted(task_types)))
    rows = session.scalars(
        select(AgentTask).where(*where).order_by(AgentTask.created_at.desc()).limit(limit)
    ).all()
    messages = []
    for row in reversed(rows):
        text = (row.inputs or {}).get("message")
        if isinstance(text, str) and text.strip():
            messages.append({"role": "user", "content": text[:4000]})
        reply = ((row.output or {}).get("text") or "").strip()
        if reply:
            messages.append({"role": "assistant", "content": reply[:4000]})
    return messages[-limit:]


def conversation_view(session, user_id, tenant_id, conversation_id, limit=20):
    """The latest ``limit`` turns of one conversation as the chat draws them, oldest first.

    Like ``conversation_messages``, but an answer also carries what the turn staged or offered: a
    pending or accepted proposal (the card, with its outline or before and after), the facts it
    kept, the buttons it opened, the question it asked and, while A2UI is on, the validated
    surface it rendered. A reload then draws the same card, buttons, question and surface, not
    only the text. Only the newest turn's question is open; an older one comes back closed, so a
    stale card cannot send a second answer.
    ``conversation_messages`` stays the model's history and is not changed by this.
    """
    rows = session.scalars(
        select(AgentTask)
        .where(_turns_filter(user_id, tenant_id, conversation_id))
        .order_by(AgentTask.created_at.desc())
        .limit(limit)
    ).all()
    ordered = list(reversed(rows))
    surface_enabled = a2ui_enabled()
    messages = []
    for position, row in enumerate(ordered):
        output = row.output or {}
        if not output:
            # A turn that is still running (or failed) has nothing to draw, but it still closes
            # the question that came before it: the person has already moved on.
            continue
        text = (row.inputs or {}).get("message")
        if isinstance(text, str) and text.strip():
            messages.append({"role": "user", "content": text[:4000]})
        reply = (output.get("text") or "").strip()
        extras = _turn_extras(output, a2ui_enabled=surface_enabled)
        question = extras.get("ask_user")
        if isinstance(question, dict):
            # A question is open only on the conversation's newest turn. Once another turn
            # exists the person has moved on - usually by answering - so an older card comes
            # back closed and cannot send a second answer.
            question["closed"] = position != len(ordered) - 1
        if reply or extras:
            # A turn that only asked a question has no answer text; the card is its content.
            messages.append({"role": "assistant", "content": reply[:4000], **extras})
    return messages[-limit:]


def _turn_extras(output, *, a2ui_enabled=False):
    """What an answer staged or offered, only the keys it actually has."""
    extras = {}
    proposal = output.get("proposal")
    if isinstance(proposal, dict) and proposal.get("status") in {"pending", "accepted"}:
        from .proposals import event_payload

        payload = event_payload(proposal)
        if proposal.get("target"):
            payload["target"] = proposal["target"]
        if proposal.get("build_task_id"):
            # The build an accept started: the card opens its panel without asking the server.
            payload["build"] = {"task_id": str(proposal["build_task_id"])}
        extras["proposal"] = payload
    remembered = output.get("remembered")
    if isinstance(remembered, list) and remembered:
        extras["remembered"] = [
            {"category": item["category"], "text": item["text"]}
            for item in remembered
            if isinstance(item, dict) and "category" in item and "text" in item
        ]
    navigations = output.get("navigations")
    if isinstance(navigations, list) and navigations:
        extras["navigations"] = [
            {"kind": item["kind"], "id": item["id"], "title": item["title"]}
            for item in navigations
            if isinstance(item, dict) and {"kind", "id", "title"} <= set(item)
        ]
    question = output.get("ask_user")
    if (
        isinstance(question, dict)
        and isinstance(question.get("question"), str)
        and question["question"].strip()
    ):
        # The card the turn showed. ``closed`` is set by the caller, which alone knows whether a
        # later turn exists.
        extras["ask_user"] = {
            "question": question["question"],
            "options": [item for item in (question.get("options") or []) if isinstance(item, str)],
        }
    if a2ui_enabled and STORED_KEY in output:
        # The surface the turn rendered, re-validated against the catalog on disk now. A row
        # that no longer validates, or was built under another catalog id, keeps its prose and
        # comes back without the key; the flag off never reaches here, so the shape is unchanged.
        surface = read_surface(output.get(STORED_KEY))
        if surface is not None:
            extras[STORED_KEY] = surface
    # The quiz card the turn presented and the verdicts it gave, read back in their stored shape. A
    # row that does not hold that shape keeps its prose and comes back without the key.
    card = stored_quiz(output.get(QUIZ_KEY))
    if card is not None:
        extras[QUIZ_KEY] = card
    verdicts = stored_quiz_results(output.get(RESULTS_KEY))
    if verdicts:
        extras[RESULTS_KEY] = verdicts
    return extras


def get_conversation(session, actor, conversation_id):
    conversation = session.scalar(
        select(AgentConversation).where(
            AgentConversation.id == conversation_id,
            AgentConversation.tenant_id == actor.tenant_id,
            AgentConversation.user_id == actor.user_id,
        )
    )
    first = session.scalars(
        _turns_statement(actor.user_id, actor.tenant_id, conversation_id).limit(1)
    ).first()
    if conversation is None and first is None:
        raise PlatformError("not_found")
    messages = conversation_view(session, actor.user_id, actor.tenant_id, conversation_id)
    newest = session.scalars(
        select(AgentTask)
        .where(_turns_filter(actor.user_id, actor.tenant_id, conversation_id))
        .order_by(AgentTask.created_at.desc())
        .limit(1)
    ).first()
    return {
        "id": str(conversation_id),
        "course_id": (first.inputs or {}).get("course_id") if first is not None else None,
        "conversation_model": _conversation_model_view(newest),
        "messages": messages,
    }


def _conversation_model_view(row) -> dict | None:
    """The model choice the newest turn ran with: ids and effort only, never a key, or ``None``."""
    choice = (row.inputs or {}).get("conversation_model") if row is not None else None
    if not isinstance(choice, dict) or not choice.get("profile_id") or not choice.get("model_id"):
        return None
    return {
        "profile_id": str(choice["profile_id"]),
        "model_id": str(choice["model_id"]),
        "reasoning_effort": choice.get("reasoning_effort") or None,
    }


def list_home_conversations(session, actor, limit=20):
    """This person's home conversations, most recent activity first.

    Only rows of kind ``home`` owned by the actor are listed. Activity is the newest
    turn; a conversation with no turn sorts by its creation time. ``title`` is the first
    user message, cut to 80 characters, and ``turns`` counts the agent tasks.
    """
    last_turn = func.max(AgentTask.created_at)
    rows = session.execute(
        select(
            AgentConversation.id,
            AgentConversation.created_at,
            last_turn.label("last_message_at"),
            func.count(AgentTask.id).label("turns"),
        )
        .outerjoin(
            AgentTask,
            and_(
                AgentTask.conversation_id == AgentConversation.id,
                AgentTask.tenant_id == AgentConversation.tenant_id,
                AgentTask.user_id == AgentConversation.user_id,
            ),
        )
        .where(
            AgentConversation.tenant_id == actor.tenant_id,
            AgentConversation.user_id == actor.user_id,
            AgentConversation.kind == HOME_KIND,
        )
        .group_by(AgentConversation.id, AgentConversation.created_at)
        .order_by(
            func.coalesce(last_turn, AgentConversation.created_at).desc(),
            AgentConversation.id,
        )
        .limit(limit)
    ).all()
    titles = {}
    if rows:
        first_messages = session.execute(
            select(AgentTask.conversation_id, AgentTask.inputs["message"].astext)
            .where(
                AgentTask.conversation_id.in_([row.id for row in rows]),
                AgentTask.tenant_id == actor.tenant_id,
                AgentTask.user_id == actor.user_id,
                AgentTask.inputs["message"].astext.is_not(None),
            )
            .ext(distinct_on(AgentTask.conversation_id))
            .order_by(AgentTask.conversation_id, AgentTask.created_at)
        ).all()
        titles = {
            conversation_id: text[:HOME_TITLE_CHARS] for conversation_id, text in first_messages
        }
    return {
        "items": [
            {
                "id": str(row.id),
                "created_at": row.created_at.isoformat(),
                "last_message_at": (
                    row.last_message_at.isoformat() if row.last_message_at is not None else None
                ),
                "title": titles.get(row.id, ""),
                "turns": row.turns,
            }
            for row in rows
        ]
    }


def lesson_conversation_id(actor, enrollment_id, lesson_id):
    """The id of this learner's one thread for a lesson. Derived on the server, never sent."""
    name = f"lesson-thread:{actor.tenant_id}:{actor.user_id}:{enrollment_id}:{lesson_id}"
    return uuid5(_LESSON_NAMESPACE, name)


def bind_lesson_thread(actor, inputs):
    """A copy of a lesson chat's inputs filed under the lesson's own thread.

    With an enrollment and a lesson the thread id is derived, and a different id from the
    client is refused. Without both, there is no thread to join, so any client id is
    refused. A ``null`` id counts as absent: the router dumps every input field.
    """
    bound = dict(inputs)
    sent = bound.get("conversation_id")
    enrollment_id, lesson_id = bound.get("enrollment_id"), bound.get("lesson_id")
    if not (enrollment_id and lesson_id):
        if sent:
            raise PlatformError("validation_error", "This conversation belongs to another surface")
        return bound
    derived = lesson_conversation_id(actor, enrollment_id, lesson_id)
    if sent and str(sent) != str(derived):
        raise PlatformError("validation_error", "This conversation belongs to another surface")
    bound["conversation_id"] = str(derived)
    return bound


#: The event types a lesson thread read takes from a turn's log: the card and grades a turn stored
#: before it kept them, and the rows its timeline is drawn from.
_THREAD_LOG_TYPES = ("quiz", "quiz_result", *ACTIVITY_TYPES)
_QUIZ_LOG_TYPES = ("quiz", "quiz_result")


def _logged(session, task_ids):
    """Each of these turns' logged rows of the types a thread read draws, by task id, in seq order.

    One read for the whole thread, on the event table's ``(task_id, seq)`` key, however many turns
    the thread holds. The events module imports the task module, which imports this one, so the
    import is local.
    """
    if not task_ids:
        return {}
    from mytutoros.platform.agent.events import AgentEvent

    rows = session.execute(
        select(AgentEvent.task_id, AgentEvent.seq, AgentEvent.type, AgentEvent.payload)
        .where(AgentEvent.task_id.in_(task_ids), AgentEvent.type.in_(_THREAD_LOG_TYPES))
        .order_by(AgentEvent.task_id, AgentEvent.seq)
    ).all()
    logs: dict = {}
    for task_id, seq, event_type, payload in rows:
        logs.setdefault(task_id, []).append((seq, event_type, payload))
    return logs


def lesson_thread(session, actor, enrollment_id, lesson_id):
    """The stored tutor turns of one lesson thread, oldest first.

    Only answered lesson chat turns are returned, the newest ``LESSON_THREAD_TURNS`` of them.
    ``anchor_block_id`` is the block the learner was on, from the stored ``block_ids``. A turn that
    presented a quiz card carries it as ``quiz``; a turn that graded one carries the verdicts as
    ``quiz_results``. Either key is absent when the turn had none. A turn stored before it kept its
    card on its own output gets the card and verdicts from its event log. A turn's timeline rows are
    reduced from its log into ``activity``, absent when it has none. The whole thread's log is read
    in one query, so the read costs the same number of event reads however many turns it holds.
    """
    from mytutoros.platform.learning.service import _enrollment, _lesson

    row = _enrollment(session, actor, UUID(str(enrollment_id)))
    _lesson(session, actor, row, lesson_id)
    conversation_id = lesson_conversation_id(actor, enrollment_id, lesson_id)
    rows = session.scalars(
        select(AgentTask)
        .where(
            _turns_filter(actor.user_id, actor.tenant_id, conversation_id),
            AgentTask.task_type == "learner_chat",
            AgentTask.output.is_not(None),
        )
        .order_by(AgentTask.created_at.desc(), AgentTask.id)
        .limit(LESSON_THREAD_TURNS)
    ).all()
    turns = []
    ordered = list(reversed(rows))
    logged = _logged(session, [task.id for task in ordered])
    surface_enabled = a2ui_enabled()
    for position, task in enumerate(ordered):
        inputs, output = task.inputs or {}, task.output or {}
        block_ids = inputs.get("block_ids") or []
        turn = {
            "task_id": str(task.id),
            "anchor_block_id": str(block_ids[0]) if block_ids else None,
            "message": inputs.get("message") or "",
            "reply": output.get("text") or "",
            "remembered": output.get("remembered") or [],
            "turn": inputs.get("turn") if inputs.get("turn") in ("adapt", "start") else "chat",
            "created_at": task.created_at.isoformat(),
        }
        extras = _turn_extras(output, a2ui_enabled=surface_enabled)
        events = logged.get(task.id, [])
        # A turn stored before it kept its card or grades on its output has them only in its log.
        # What the output stored wins; the log fills in the rest.
        for key, value in stored_from_log(
            [(kind, payload) for _, kind, payload in events if kind in _QUIZ_LOG_TYPES]
        ).items():
            extras.setdefault(key, value)
        rows = activity_rows(events)
        if rows:
            turn["activity"] = rows
        # The question the turn asked, if any, so a reload of the lesson thread still shows the
        # card. Only the newest turn's question is open; see ``conversation_view``.
        question = extras.get("ask_user")
        if isinstance(question, dict):
            question["closed"] = position != len(ordered) - 1
            turn["ask_user"] = question
        # The validated surface the turn rendered, while A2UI is on; see ``conversation_view``.
        if STORED_KEY in extras:
            turn[STORED_KEY] = extras[STORED_KEY]
        # The card and the verdicts ride on their own turns, as the stored log had them.
        for key in (QUIZ_KEY, RESULTS_KEY):
            if key in extras:
                turn[key] = extras[key]
        turns.append(turn)
    return {"conversation_id": str(conversation_id), "turns": turns}


__all__ = [
    "LESSON_KIND",
    "LESSON_THREAD_TURNS",
    "bind_lesson_thread",
    "conversation_messages",
    "conversation_view",
    "ensure_conversation",
    "get_conversation",
    "lesson_conversation_id",
    "lesson_thread",
    "list_home_conversations",
]
