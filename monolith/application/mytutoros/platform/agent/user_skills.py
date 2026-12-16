"""Per-user skill cards: SKILL.md-shaped text in the platform store (item 77, slice A).

A skill is a name, a one-line description (the prompt index line) and a body (the
procedure). Skills are text, never code, and belong to one user: every read and write is
scoped to the verified actor. At most 20 cards per user, and a name may not shadow a
built-in mode card — the built-in wins ``skill.read`` lookups, so a shadowing card would
be dead weight the user cannot explain (the same rule the workspace skill service
enforces for its store). No runtime reads these rows yet; the run wiring is a later
slice.
"""

import re
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from . import agent_files, modes
from .models import AgentSkill

MAX_SKILLS_PER_USER = 20
MAX_DESCRIPTION_CHARS = 120
MAX_BODY_CHARS = 4000
_NAME = re.compile(agent_files.NAME_PATTERN)


def _refuse(fields: dict[str, str], message: str = "The skill was refused") -> PlatformError:
    return PlatformError("validation_error", message, details={"fields": fields})


def _builtin_card_names() -> frozenset[str]:
    return frozenset(card.name for mode in modes.MODES for card in modes.skill_cards(mode))


def _clean_name(raw) -> str:
    name = str(raw or "").strip()
    if not name:
        raise _refuse({"name": "required"})
    if len(name) > 40:
        raise _refuse({"name": "too_long"})
    if not _NAME.match(name):
        raise _refuse({"name": "invalid"})
    if name.lower() in _builtin_card_names():
        raise _refuse({"name": "reserved"})
    return name


def _clean_description(raw) -> str:
    description = " ".join(str(raw or "").split())
    if not description:
        raise _refuse({"description": "required"})
    if len(description) > MAX_DESCRIPTION_CHARS:
        raise _refuse({"description": "too_long"})
    return description


def _clean_body(raw) -> str:
    body = str(raw or "").strip()
    if not body:
        raise _refuse({"body": "required"})
    if len(body) > MAX_BODY_CHARS:
        raise _refuse({"body": "too_long"})
    return body


def skill_view(row: AgentSkill) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "description": row.description,
        "body": row.body,
        "enabled": bool(row.enabled),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _own_skill(session, actor, skill_id) -> AgentSkill:
    try:
        parsed = UUID(str(skill_id))
    except (ValueError, AttributeError, TypeError):
        raise PlatformError("not_found", "Not found") from None
    row = session.scalar(
        select(AgentSkill).where(
            AgentSkill.id == parsed,
            AgentSkill.tenant_id == actor.tenant_id,
            AgentSkill.user_id == actor.user_id,
        )
    )
    if row is None:
        raise PlatformError("not_found", "Not found")
    return row


def create_skill(session, actor, *, name, description, body, enabled: bool = True) -> AgentSkill:
    """Store one skill card under the 20-per-user cap, with a case-free name."""
    cleaned_name = _clean_name(name)
    cleaned_description = _clean_description(description)
    cleaned_body = _clean_body(body)
    taken = session.scalar(
        select(AgentSkill.id).where(
            AgentSkill.tenant_id == actor.tenant_id,
            AgentSkill.user_id == actor.user_id,
            func.lower(AgentSkill.name) == cleaned_name.lower(),
        )
    )
    if taken is not None:
        raise _refuse({"name": "name_taken"})
    stored = session.scalar(
        select(func.count(AgentSkill.id)).where(
            AgentSkill.tenant_id == actor.tenant_id,
            AgentSkill.user_id == actor.user_id,
        )
    )
    if int(stored or 0) >= MAX_SKILLS_PER_USER:
        raise _refuse({"skills": "too_many"})
    row = AgentSkill(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        name=cleaned_name,
        description=cleaned_description,
        body=cleaned_body,
        enabled=bool(enabled),
    )
    session.add(row)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        raise _refuse({"name": "name_taken"}) from None
    return row


def update_skill(
    session, actor, skill_id, *, description=None, body=None, enabled=None
) -> AgentSkill:
    """Partial update of one of the actor's own cards; an absent field stays."""
    row = _own_skill(session, actor, skill_id)
    if description is not None:
        row.description = _clean_description(description)
    if body is not None:
        row.body = _clean_body(body)
    if enabled is not None:
        row.enabled = bool(enabled)
    row.updated_at = utcnow()
    session.flush()
    return row


def delete_skill(session, actor, skill_id) -> None:
    row = _own_skill(session, actor, skill_id)
    session.delete(row)
    session.flush()


def list_skills(session, actor) -> list[dict]:
    rows = session.scalars(
        select(AgentSkill)
        .where(
            AgentSkill.tenant_id == actor.tenant_id,
            AgentSkill.user_id == actor.user_id,
        )
        .order_by(AgentSkill.name)
    ).all()
    return [skill_view(row) for row in rows]


def skill_names(session, actor) -> set[str]:
    """The actor's stored skill names (the sub-agent document check reads this set)."""
    return set(
        session.scalars(
            select(AgentSkill.name).where(
                AgentSkill.tenant_id == actor.tenant_id,
                AgentSkill.user_id == actor.user_id,
            )
        )
    )
