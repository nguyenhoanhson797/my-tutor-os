"""Workspace skills: the skill cards a workspace adds to its tutor, and the on/off switch.

The tutor's built-in skill cards are code (``modes.py``), one set per mode. This service is the
per-workspace extension: a workspace admin adds a skill from a SKILL.md file, enables or
disables it, and the runtime honours the switch on the next turn - the card is only offered
(index line in the prompt, readable through ``skill.read``) while it is enabled. There is no
deeper pipeline: the body is shown to the model as guidance, it can change nothing by itself.

Caps are policy, not decoration. The index rides on every model call of every turn, so a
workspace may store few cards with short lines (``MAX_SKILLS``, ``MAX_SUMMARY_CHARS``) and a
bounded body (``MAX_BODY_CHARS``). The runtime loads at most ``MAX_SKILLS`` enabled cards, so a
row written outside the API cannot blow the prompt budget either.
"""

import logging
import re
from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from . import modes
from .models import AgentWorkspaceSkill

logger = logging.getLogger(__name__)

#: A name is a slug: short, lowercase, url-safe. It is the ``skill.read`` argument and the
#: API path segment.
NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
MAX_SUMMARY_CHARS = 120
MAX_BODY_CHARS = 4000
#: The card count cap. Six lines of ``- {40-char name}: {120-char summary}`` plus separators
#: stay inside ``modes.WORKSPACE_SKILL_INDEX_BUDGET_CHARS``, the extra prompt budget.
MAX_SKILLS = 6

_BUILTIN_NAMES: frozenset[str] | None = None


def _builtin_card_names() -> frozenset[str]:
    """The names the built-in mode cards already claim, computed once."""
    global _BUILTIN_NAMES
    if _BUILTIN_NAMES is None:
        _BUILTIN_NAMES = frozenset(
            card.name for mode in modes.MODES for card in modes.skill_cards(mode)
        )
    return _BUILTIN_NAMES


def _refuse(fields: dict[str, str]) -> PlatformError:
    return PlatformError("validation_error", "The skill was refused", details={"fields": fields})


def _clean_name(raw: str | None) -> str:
    name = str(raw or "").strip().lower()
    if not name:
        raise _refuse({"name": "required"})
    if len(name) > 40:
        raise _refuse({"name": "too_long"})
    if not NAME_PATTERN.fullmatch(name):
        raise _refuse({"name": "invalid"})
    if name in _builtin_card_names():
        # A workspace card must never shadow a built-in: the built-in wins the lookup, so the
        # row would be dead weight the workspace cannot explain.
        raise _refuse({"name": "reserved"})
    return name


def _clean_summary(raw: str | None) -> str:
    summary = " ".join(str(raw or "").split())
    if not summary:
        raise _refuse({"description": "required"})
    if len(summary) > MAX_SUMMARY_CHARS:
        raise _refuse({"description": "too_long"})
    return summary


def _clean_body(raw: str | None) -> str:
    body = str(raw or "").strip()
    if not body:
        raise _refuse({"content": "required"})
    if len(body) > MAX_BODY_CHARS:
        raise _refuse({"content": "too_long"})
    return body


def _is_frontmatter_key(key: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", key))


def parse_skill_markdown(
    content: str, *, name: str | None = None, description: str | None = None
) -> tuple[str, str, str]:
    """``(name, summary, body)`` from an uploaded SKILL.md, or a field-level refusal.

    The file may carry YAML frontmatter with ``name`` and ``description``; payload values win
    when both are given. Other frontmatter keys are ignored: the runtime uses only these two
    and the body, so accepting a ``license`` line costs nothing. A malformed frontmatter block
    (unclosed, non-mapping) is a refusal, not a silent fall-through, because the author meant
    it as metadata.
    """
    text = str(content or "").replace("\r\n", "\n")
    header: dict[str, str] = {}
    body = text
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end == -1:
            raise _refuse({"content": "invalid_frontmatter"})
        rest = text[end + len("\n---") :]
        if rest and not rest.startswith("\n"):
            raise _refuse({"content": "invalid_frontmatter"})
        for line in text[3:end].strip("\n").splitlines():
            key, separator, value = line.partition(":")
            if not separator or not _is_frontmatter_key(key.strip()):
                raise _refuse({"content": "invalid_frontmatter"})
            header[key.strip()] = value.strip()
        body = rest[1:] if rest else ""
    resolved_name = name or header.get("name")
    resolved_summary = description or header.get("description")
    return _clean_name(resolved_name), _clean_summary(resolved_summary), _clean_body(body)


def skill_view(row: AgentWorkspaceSkill) -> dict:
    """The API shape of one workspace row. The body is not part of the list answer."""
    return {
        "name": row.name,
        "description": row.description,
        "enabled": bool(row.enabled),
        "source": "workspace",
        "added_by": str(row.added_by),
        "added_at": row.created_at.isoformat().replace("+00:00", "Z"),
        "updated_at": row.updated_at.isoformat().replace("+00:00", "Z"),
    }


def builtin_view() -> list[dict]:
    """The built-in cards, listed read-only so a workspace can see what is always on."""
    seen: dict[str, dict] = {}
    for mode in modes.MODES:
        for card in modes.skill_cards(mode):
            if card.name not in seen:
                seen[card.name] = {
                    "name": card.name,
                    "description": card.summary,
                    "enabled": True,
                    "source": "builtin",
                    "mode": mode,
                }
    return sorted(seen.values(), key=lambda item: item["name"])


def list_skills(session, *, tenant_id: UUID) -> dict:
    """The workspace's rows first, then the built-ins that are always on."""
    rows = session.scalars(
        select(AgentWorkspaceSkill)
        .where(AgentWorkspaceSkill.tenant_id == tenant_id)
        .order_by(AgentWorkspaceSkill.name)
    ).all()
    return {"skills": [skill_view(row) for row in rows] + builtin_view()}


def add_skill(session, *, tenant_id: UUID, user_id: UUID, parsed: tuple[str, str, str]) -> dict:
    """Store one parsed skill. Refuses the 7th card and a duplicate name."""
    name, summary, body = parsed
    stored = session.scalars(
        select(AgentWorkspaceSkill)
        .where(AgentWorkspaceSkill.tenant_id == tenant_id)
        .order_by(AgentWorkspaceSkill.name)
    ).all()
    if any(row.name == name for row in stored):
        raise _refuse({"name": "already_added"})
    if len(stored) >= MAX_SKILLS:
        raise _refuse({"skills": "too_many"})
    row = AgentWorkspaceSkill(
        tenant_id=tenant_id,
        name=name,
        description=summary,
        body=body,
        enabled=True,
        added_by=user_id,
    )
    session.add(row)
    session.flush()
    return skill_view(row)


def set_enabled(session, *, tenant_id: UUID, name: str, enabled: bool) -> dict:
    """Flip one workspace skill's switch. A built-in name is refused, not silently dropped."""
    row = session.scalar(
        select(AgentWorkspaceSkill).where(
            AgentWorkspaceSkill.tenant_id == tenant_id, AgentWorkspaceSkill.name == name
        )
    )
    if row is None:
        if name in _builtin_card_names():
            raise PlatformError(
                "validation_error",
                "A built-in skill cannot be toggled",
                details={"fields": {"name": "builtin_not_toggleable"}},
            )
        raise PlatformError("not_found")
    if row.enabled != enabled:
        row.enabled = enabled
        row.updated_at = utcnow()
    session.flush()
    return skill_view(row)


def enabled_cards(session, *, tenant_id: UUID) -> tuple[modes.SkillCard, ...]:
    """The cards the runtime may offer this workspace, in name order, capped at ``MAX_SKILLS``.

    A row the API did not write (a hand edit) cannot break the budget: the cap applies here
    too, not only at add time.
    """
    rows = session.scalars(
        select(AgentWorkspaceSkill)
        .where(AgentWorkspaceSkill.tenant_id == tenant_id, AgentWorkspaceSkill.enabled)
        .order_by(AgentWorkspaceSkill.name)
        .limit(MAX_SKILLS)
    ).all()
    return tuple(
        modes.SkillCard(name=row.name, summary=row.description, body=row.body) for row in rows
    )


def cards_for_run(session, actor) -> tuple[modes.SkillCard, ...]:
    """``enabled_cards`` for one run's actor, or none when the read fails.

    Skills are guidance, not authority: a read that fails must not fail the run, and degrading
    to the built-in cards offers strictly less, which is the safe direction. The cards are a
    snapshot: a switch made between turns is honoured on the next turn, never mid-run.
    """
    try:
        return enabled_cards(session, tenant_id=actor.tenant_id)
    except Exception:
        logger.warning("Workspace skills could not be loaded; continuing without them")
        return ()
