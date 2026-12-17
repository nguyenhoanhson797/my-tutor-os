"""User sub-agent documents: the canonical AGENT.md text and its projection (item 77A).

A user sub-agent is a row whose ``source_text`` is the whole AGENT.md document. Saves run
the shared ``agent_files`` validator and write the projection columns (name, description,
tools, skills, modes, budget) from that parse in the same transaction; the projections are
never edited directly. Running a sub-agent always re-parses ``source_text`` — cached by
its SHA-256 — so a hand-edited projection column is ignored, never trusted.

Limits are enforced here even though no API exists yet: 10 stored and 6 enabled
sub-agents per user, a 16,000-char document, and every ``skills:`` entry must name a card
in the user's own skill library (memo §5.3). The provider reference (``provider_id``) is
validated as the actor's own profile when set; it is never part of the document.
"""

import hashlib
from typing import Iterable
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from . import agent_files
from .agent_files import AgentDefinition, AgentFileError
from .models import AgentSkill, AgentSubagent
from .run_models import _own_provider

MAX_STORED_SUBAGENTS = 10
MAX_ENABLED_SUBAGENTS = 6
MAX_SOURCE_CHARS = 16_000

#: Parsed definitions keyed by (source_sha, safe-tool catalog). Process-local: a run
#: snapshot reuses one parse per document version instead of re-validating YAML per call.
_PARSE_CACHE: dict[tuple[str, frozenset[str]], AgentDefinition] = {}


def _validation(fields: dict[str, str], message: str) -> PlatformError:
    return PlatformError("validation_error", message, details={"fields": fields})


def _safe_tools(provided: Iterable[str] | None) -> frozenset[str]:
    if provided is not None:
        return frozenset(provided)
    # Lazy: the catalog lives with the runtime, whose imports are heavy.
    from .deepagents_runner import SUBAGENT_SAFE_TOOLS

    return SUBAGENT_SAFE_TOOLS


def source_sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def parse_document(text, *, safe_tools: Iterable[str] | None = None) -> AgentDefinition:
    """Validate one document through the shared AGENT.md validator (cached by SHA)."""
    if not isinstance(text, str) or not text.strip():
        raise _validation({"source_text": "required"}, "The sub-agent document is required")
    if len(text) > MAX_SOURCE_CHARS:
        raise _validation({"source_text": "too_long"}, "The sub-agent document is too long")
    tools = _safe_tools(safe_tools)
    cache_key = (source_sha(text), tools)
    cached = _PARSE_CACHE.get(cache_key)
    if cached is not None:
        return cached
    try:
        parsed = agent_files.parse_agent_text(text, safe_tools=tools)
    except AgentFileError as error:
        raise _validation({"source_text": "invalid_agent_file"}, str(error)) from None
    _PARSE_CACHE[cache_key] = parsed
    return parsed


def compiled_definition(
    row: AgentSubagent, *, safe_tools: Iterable[str] | None = None
) -> AgentDefinition:
    """The definition a run uses: a fresh parse of ``source_text``, never the projections.

    The cache key is the hash of the stored text itself, so a row whose ``source_sha``
    column drifted (or whose projection columns were hand-edited) still parses the text
    that is actually there.
    """
    return parse_document(row.source_text, safe_tools=safe_tools)


def _own_counts(session, actor) -> tuple[int, int]:
    stored = session.scalar(
        select(func.count(AgentSubagent.id)).where(
            AgentSubagent.tenant_id == actor.tenant_id,
            AgentSubagent.user_id == actor.user_id,
        )
    )
    enabled = session.scalar(
        select(func.count(AgentSubagent.id)).where(
            AgentSubagent.tenant_id == actor.tenant_id,
            AgentSubagent.user_id == actor.user_id,
            AgentSubagent.enabled.is_(True),
        )
    )
    return int(stored or 0), int(enabled or 0)


def _check_skills_exist(session, actor, names: Iterable[str]) -> None:
    wanted = list(names)
    if not wanted:
        return
    found = set(
        session.scalars(
            select(AgentSkill.name).where(
                AgentSkill.tenant_id == actor.tenant_id,
                AgentSkill.user_id == actor.user_id,
                AgentSkill.name.in_(wanted),
            )
        )
    )
    missing = [name for name in wanted if name not in found]
    if missing:
        raise _validation(
            {"skills": "unknown_skill"},
            f"Unknown skill(s) in the user's library: {', '.join(missing)}",
        )


def _check_name_free(session, actor, name: str, *, exclude_id=None) -> None:
    query = select(AgentSubagent.id).where(
        AgentSubagent.tenant_id == actor.tenant_id,
        AgentSubagent.user_id == actor.user_id,
        func.lower(AgentSubagent.name) == name.lower(),
    )
    if exclude_id is not None:
        query = query.where(AgentSubagent.id != exclude_id)
    if session.scalar(query) is not None:
        raise _validation({"name": "name_taken"}, "A sub-agent with this name already exists")


def _project(row: AgentSubagent, parsed: AgentDefinition) -> None:
    row.name = parsed.name
    row.description = parsed.description
    row.tools = sorted(parsed.tools)
    row.skills = list(parsed.skills)
    row.modes = list(parsed.modes)
    row.budget = dict(parsed.budget)


def subagent_view(row: AgentSubagent, definition: AgentDefinition | None = None) -> dict:
    """One sub-agent as the wire shape. Frontier fields come from the parse when given;
    a stored document that no longer parses is listed invalid from its own columns."""
    view = {
        "id": str(row.id),
        "name": definition.name if definition else row.name,
        "description": definition.description if definition else row.description,
        "tools": sorted(definition.tools) if definition else list(row.tools or []),
        "skills": list(definition.skills) if definition else list(row.skills or []),
        "modes": list(definition.modes) if definition else list(row.modes or []),
        "budget": dict(definition.budget) if definition else dict(row.budget or {}),
        "enabled": bool(row.enabled),
        "valid": definition is not None,
        "source_text": row.source_text,
        "source_sha": row.source_sha,
        "provider_id": str(row.provider_id) if row.provider_id else None,
    }
    return view


def get_subagent(session, actor, name: str) -> AgentSubagent:
    """The actor's own sub-agent row by slug, or ``not_found`` (nothing crosses owners)."""
    cleaned = str(name or "").strip()
    row = session.scalar(
        select(AgentSubagent).where(
            AgentSubagent.tenant_id == actor.tenant_id,
            AgentSubagent.user_id == actor.user_id,
            AgentSubagent.name == cleaned,
        )
    )
    if row is None:
        raise PlatformError("not_found", "Not found")
    return row


def create_subagent(
    session,
    actor,
    source_text,
    *,
    enabled: bool = True,
    provider_id=None,
    safe_tools: Iterable[str] | None = None,
) -> AgentSubagent:
    """Store one validated document with its projection, under the per-user limits."""
    parsed = parse_document(source_text, safe_tools=safe_tools)
    _check_skills_exist(session, actor, parsed.skills)
    _check_name_free(session, actor, parsed.name)
    stored, enabled_count = _own_counts(session, actor)
    if stored >= MAX_STORED_SUBAGENTS:
        raise _validation({"subagents": "too_many"}, "Too many sub-agents stored")
    if enabled and enabled_count >= MAX_ENABLED_SUBAGENTS:
        raise _validation({"subagents": "too_many_enabled"}, "Too many sub-agents enabled")
    profile_id = None
    if provider_id is not None:
        profile_id = _own_provider(session, actor, provider_id).id
    row = AgentSubagent(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        source_text=source_text,
        source_sha=source_sha(source_text),
        provider_id=profile_id,
        enabled=bool(enabled),
    )
    _project(row, parsed)
    session.add(row)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        raise _validation(
            {"name": "name_taken"}, "A sub-agent with this name already exists"
        ) from None
    return row


def update_subagent(
    session,
    actor,
    name,
    *,
    source_text=None,
    enabled=None,
    safe_tools: Iterable[str] | None = None,
) -> AgentSubagent:
    """Replace the document (re-validated and re-projected) and/or flip ``enabled``."""
    row = get_subagent(session, actor, name)
    if source_text is not None:
        parsed = parse_document(source_text, safe_tools=safe_tools)
        _check_skills_exist(session, actor, parsed.skills)
        _check_name_free(session, actor, parsed.name, exclude_id=row.id)
        row.source_text = source_text
        row.source_sha = source_sha(source_text)
        _project(row, parsed)
    if enabled is not None:
        want = bool(enabled)
        if want and not row.enabled:
            _stored, enabled_count = _own_counts(session, actor)
            if enabled_count >= MAX_ENABLED_SUBAGENTS:
                raise _validation({"subagents": "too_many_enabled"}, "Too many sub-agents enabled")
        row.enabled = want
    row.updated_at = utcnow()
    session.flush()
    return row


def delete_subagent(session, actor, name) -> None:
    """Delete one of the actor's sub-agents. Its ``sub:`` binding, if any, becomes an
    orphan: resolution ignores it and it is not deleted here."""
    row = get_subagent(session, actor, name)
    session.delete(row)
    session.flush()


def list_subagents(session, actor, *, safe_tools: Iterable[str] | None = None) -> list[dict]:
    """Every stored sub-agent of this owner, by name, frontiers re-parsed from source."""
    rows = list(
        session.scalars(
            select(AgentSubagent)
            .where(
                AgentSubagent.tenant_id == actor.tenant_id,
                AgentSubagent.user_id == actor.user_id,
            )
            .order_by(AgentSubagent.name)
        )
    )
    views = []
    for row in rows:
        try:
            views.append(subagent_view(row, compiled_definition(row, safe_tools=safe_tools)))
        except PlatformError:
            views.append(subagent_view(row))
    return views


def find_subagent_id(session, actor, name: str) -> UUID | None:
    """The actor's sub-agent id by slug, or ``None``. Absent and not-theirs agree."""
    if not isinstance(name, str):
        return None
    return session.scalar(
        select(AgentSubagent.id).where(
            AgentSubagent.tenant_id == actor.tenant_id,
            AgentSubagent.user_id == actor.user_id,
            AgentSubagent.name == name,
        )
    )


def enabled_definitions(session, actor, *, safe_tools: Iterable[str] | None = None) -> list:
    """Every enabled sub-agent the run may offer, as fresh parses of ``source_text`` (item 77C).

    One bulk read (items 77C, "bulk/deduped queries"), enabled first and oldest-name-first so the
    catalogue is stable, and each document re-parsed through the shared validator (cached by
    SHA). A document that no longer validates is left out of the catalogue rather than failing
    the run: it is the same "invalid" the settings card shows.
    """
    rows = list(
        session.scalars(
            select(AgentSubagent)
            .where(
                AgentSubagent.tenant_id == actor.tenant_id,
                AgentSubagent.user_id == actor.user_id,
                AgentSubagent.enabled.is_(True),
            )
            .order_by(AgentSubagent.name)
        )
    )
    definitions = []
    for row in rows:
        try:
            definitions.append(compiled_definition(row, safe_tools=safe_tools))
        except PlatformError:
            continue
    return definitions
