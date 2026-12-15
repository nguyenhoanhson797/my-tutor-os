import re
from uuid import UUID

from sqlalchemy import case, delete, func, select, text
from sqlalchemy.dialects.postgresql import insert

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.planner.service import current, list_owned, owned, revision, view

from .guards import has_banned
from .models import CATEGORIES, MemoryConsolidation, MemoryFact, MemoryNote, MemoryPreference

# Noticed facts are saved without confirmation, so their number is bounded.
MAX_NOTICED = 100
NOTICED_RULE_VERSION = "consolidator-v1"
STATED_RULE_VERSION = "stated-v1"
EVIDENCE_KINDS = frozenset({"attempt", "evidence", "activity", "chat"})
MAX_EVIDENCE = 10
MAX_TEXT = 2000


def preferences(session, actor, value=None):
    current(session, actor)
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"planner:{actor.tenant_id}:{actor.user_id}"},
    )
    row = session.scalar(
        select(MemoryPreference).where(
            MemoryPreference.tenant_id == actor.tenant_id, MemoryPreference.user_id == actor.user_id
        )
    )
    if row is None:
        row = MemoryPreference(tenant_id=actor.tenant_id, user_id=actor.user_id)
        session.add(row)
        session.flush()
    if value is not None:
        was_on = row.personalization
        row.personalization = value
        session.flush()
        if value and not was_on:
            # What the learner did while the switch was off is not read afterwards.
            close_ledger(session, actor, "personalization_on")
    return {"personalization": row.personalization}


def close_ledger(session, actor, reason):
    """Mark everything the learner did so far as already read by the consolidation job.

    Today's ledger row is created if it is missing. A run still queued for today is skipped
    with ``reason``. The job reads only evidence newer than ``evidence_through``, so it never
    returns to what was deleted, or done while personalization was off.
    """
    now = utcnow()
    stmt = insert(MemoryConsolidation).values(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        day=now.date(),
        state="skipped",
        reason=reason,
        evidence_through=now,
        usage={},
        created_at=now,
    )
    queued = MemoryConsolidation.state == "queued"
    session.execute(
        stmt.on_conflict_do_update(
            index_elements=["tenant_id", "user_id", "day"],
            set_={
                "evidence_through": now,
                "state": case((queued, "skipped"), else_=MemoryConsolidation.state),
                "reason": case((queued, reason), else_=MemoryConsolidation.reason),
            },
        )
    )


def personalization_enabled(session, actor):
    return preferences(session, actor)["personalization"]


def create_memory(session, actor, data):
    current(session, actor)
    if data.get("user_confirmed") is not True:
        raise PlatformError("validation_error", "Explicit confirmation is required")
    row = MemoryFact(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        **data,
        source="user",
        confidence=1.0,
        provenance={
            "source": "user",
            "created_by": str(actor.user_id),
            "rule_version": "confirmed-v1",
        },
    )
    session.add(row)
    session.flush()
    return view(row)


def correct_memory(session, actor, memory_id, expected, data):
    row = owned(session, actor, MemoryFact, memory_id, True)
    revision(row, expected)
    if data.get("user_confirmed") is not True:
        raise PlatformError("validation_error")
    row.text = data["text"]
    row.category = data["category"]
    row.user_confirmed = True
    # Editing a noticed fact makes it something the learner said.
    row.source = "user"
    row.provenance = row.provenance | {
        "corrected_by": str(actor.user_id),
        "correction_revision": row.revision + 1,
    }
    row.revision += 1
    session.flush()
    return view(row)


def delete_memory(session, actor, memory_id):
    row = owned(session, actor, MemoryFact, memory_id, True)
    session.delete(row)
    session.flush()


def export_memory(session, actor):
    current(session, actor)
    rows = session.scalars(
        select(MemoryFact)
        .where(MemoryFact.tenant_id == actor.tenant_id, MemoryFact.user_id == actor.user_id)
        .order_by(MemoryFact.id)
    )
    notes = session.scalars(
        select(MemoryNote)
        .where(MemoryNote.tenant_id == actor.tenant_id, MemoryNote.user_id == actor.user_id)
        .order_by(MemoryNote.id)
    )
    return {
        "schema_version": 1,
        "preferences": preferences(session, actor),
        "items": [view(x) for x in rows],
        "notes": [view(x) for x in notes],
    }


def delete_all_memory(session, actor):
    """Delete every fact and note the learner has. The switch and the ledger stay.

    The ledger is closed through now, so a run already queued is skipped and the job never
    rebuilds the deleted memory from the same evidence.
    """
    # The same lock the consolidation write takes through ``preferences``.
    preferences(session, actor)
    close_ledger(session, actor, "memory_deleted")
    counts = {}
    for key, model in (("facts", MemoryFact), ("notes", MemoryNote)):
        result = session.execute(
            delete(model).where(model.tenant_id == actor.tenant_id, model.user_id == actor.user_id)
        )
        counts[key] = result.rowcount
    session.flush()
    return counts


def personalization_context(session, actor):
    if not personalization_enabled(session, actor):
        return []
    return list_owned(session, actor, MemoryFact)["items"]


def _normalized(value):
    return " ".join(value.casefold().split())


def clean_text(value):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > MAX_TEXT:
        raise PlatformError("validation_error", "Memory text must be 1 to 2000 characters")
    return value.strip()


def _check_category(category):
    if category not in CATEGORIES:
        raise PlatformError("validation_error", "Unknown memory category")


def clean_evidence(evidence, limit=MAX_EVIDENCE):
    """Validate a list of ``{"kind", "id"}`` evidence references and return a clean copy."""
    if not isinstance(evidence, list) or not 1 <= len(evidence) <= limit:
        raise PlatformError("validation_error", f"Cite 1 to {limit} evidence items")
    cleaned = []
    for item in evidence:
        if not isinstance(item, dict) or item.get("kind") not in EVIDENCE_KINDS:
            raise PlatformError("validation_error", "Unknown evidence kind")
        try:
            cleaned.append({"kind": item["kind"], "id": str(UUID(str(item.get("id"))))})
        except ValueError:
            raise PlatformError("validation_error", "Evidence needs a valid id") from None
    return cleaned


def _text_exists(session, actor, value):
    wanted = _normalized(value)
    stored = session.scalars(
        select(MemoryFact.text).where(
            MemoryFact.tenant_id == actor.tenant_id, MemoryFact.user_id == actor.user_id
        )
    )
    return any(_normalized(item) == wanted for item in stored)


def record_noticed(session, actor, *, category, text, evidence, confidence, conflicts_with=None):
    """Save a fact the system noticed, with the evidence it came from.

    This is the only write that skips confirmation, and only server code calls it. It
    returns ``None`` when nothing was written: personalization is off, the text uses a
    banned absolute, the fact repeats one the learner already has, or the cap is reached.
    Invalid input raises. A fact that conflicts with a "You said" fact never changes it.
    """
    current(session, actor)
    _check_category(category)
    cleaned_text = clean_text(text)
    cleaned_evidence = clean_evidence(evidence)
    if (
        isinstance(confidence, bool)
        or not isinstance(confidence, (int, float))
        or not 0 < confidence <= 1
    ):
        raise PlatformError("validation_error", "Confidence must be above 0 and at most 1")
    provenance = {
        "source": "noticed",
        "rule_version": NOTICED_RULE_VERSION,
        "evidence": cleaned_evidence,
    }
    if conflicts_with is not None:
        target = owned(session, actor, MemoryFact, conflicts_with)
        if target.source != "user":
            raise PlatformError("validation_error", "A conflict names a fact the learner said")
        provenance["conflicts_with"] = str(target.id)
    if not personalization_enabled(session, actor) or has_banned(cleaned_text):
        return None
    if _text_exists(session, actor, cleaned_text):
        return None
    noticed = session.scalar(
        select(func.count())
        .select_from(MemoryFact)
        .where(
            MemoryFact.tenant_id == actor.tenant_id,
            MemoryFact.user_id == actor.user_id,
            MemoryFact.source == "noticed",
        )
    )
    if noticed >= MAX_NOTICED:
        return None
    row = MemoryFact(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        category=category,
        source="noticed",
        text=cleaned_text,
        confidence=float(confidence),
        user_confirmed=False,
        provenance=provenance,
    )
    session.add(row)
    session.flush()
    return view(row)


def remember_stated(session, actor, *, category, text, task_id):
    """Save a preference the learner stated in chat as a "You said" fact.

    Returns ``None`` when personalization is off or the learner already has the fact.
    """
    current(session, actor)
    _check_category(category)
    cleaned_text = clean_text(text)
    if not personalization_enabled(session, actor) or _text_exists(session, actor, cleaned_text):
        return None
    row = MemoryFact(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        category=category,
        source="user",
        text=cleaned_text,
        confidence=1.0,
        user_confirmed=True,
        provenance={
            "source": "user",
            "via": "chat",
            "task_id": str(task_id),
            "rule_version": STATED_RULE_VERSION,
        },
    )
    session.add(row)
    session.flush()
    return view(row)


def personalization_on(session, actor):
    """Whether personalization is on, read without a lock and without creating the row.

    The interactive ``preferences`` helper takes a transaction advisory lock that a worker's
    heartbeat would wait on, so context builders and workers read the switch here.
    """
    preference = session.scalar(
        select(MemoryPreference).where(
            MemoryPreference.tenant_id == actor.tenant_id,
            MemoryPreference.user_id == actor.user_id,
        )
    )
    return preference is None or preference.personalization


def prompt_facts(session, actor, limit=100):
    """The facts a model prompt may carry: "You said" and noticed, newest first. Read-only."""
    current(session, actor)
    if not personalization_on(session, actor):
        return []
    rows = session.scalars(
        select(MemoryFact)
        .where(MemoryFact.tenant_id == actor.tenant_id, MemoryFact.user_id == actor.user_id)
        .order_by(MemoryFact.updated_at.desc(), MemoryFact.id)
        .limit(limit)
    )
    return [{"text": row.text, "category": row.category, "source": row.source} for row in rows]


RECALL_LIMIT = 5
RECALL_CHARS = 800
RECALL_QUERY_CHARS = 200


def _recall_tokens(query):
    """Alphanumeric tokens only, so the tsquery text cannot carry operators."""
    tokens = [token for token in re.split(r"\W+", query.casefold()) if len(token) >= 2][:8]
    return tokens or [query.casefold()]


def recall_facts(
    session, actor, query, limit=RECALL_LIMIT, max_chars=RECALL_CHARS, *, personalized=None
):
    """The few facts relevant to this turn, ranked by full-text match, then recency.

    Only the actor's own facts are considered, and only while personalization is on. A turn
    with no matching fact recalls nothing instead of dumping the whole memory into the prompt.
    The count and the total characters are bounded. Read-only.
    """
    current(session, actor)
    wanted = " ".join(str(query or "").split())[:RECALL_QUERY_CHARS]
    enabled = personalization_on(session, actor) if personalized is None else personalized
    if not wanted or not enabled:
        return []
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = RECALL_LIMIT
    limit = max(1, min(RECALL_LIMIT, limit))
    tsquery = func.to_tsquery("english", " | ".join(_recall_tokens(wanted)))
    rank = func.ts_rank_cd(func.to_tsvector("english", MemoryFact.text), tsquery).label("rank")
    rows = session.execute(
        select(MemoryFact.text, MemoryFact.category, MemoryFact.source, rank)
        .where(
            MemoryFact.tenant_id == actor.tenant_id,
            MemoryFact.user_id == actor.user_id,
            func.to_tsvector("english", MemoryFact.text).op("@@")(tsquery),
        )
        .order_by(rank.desc(), MemoryFact.updated_at.desc(), MemoryFact.id)
        .limit(limit)
    ).all()
    facts, used = [], 0
    for value, category, source, _score in rows:
        if used + len(value) > max_chars:
            break
        used += len(value)
        facts.append({"text": value, "category": category, "source": source})
    return facts
