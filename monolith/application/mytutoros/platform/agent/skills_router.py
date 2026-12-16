"""HTTP routes for agent skills: the workspace cards, plus (slice B) the user's own.

The workspace surface predates item 77 and is unchanged while
``PLATFORM_AGENT_AGENT_SETTINGS_ENABLED`` is off: ``GET /agent/skills`` lists built-in
and workspace cards, ``POST`` adds one from SKILL.md text (workspace admin), and
``PATCH /agent/skills/{name}`` flips its switch.

With the flag on, the same paths gain the per-user library the memo §10 describes,
dispatched by shape so the old surface keeps working beside it:

- ``GET /agent/skills`` answers the actor's own cards (``user_skills``);
- ``POST /agent/skills`` with ``{name, description, body, enabled?}`` creates one,
  while the legacy ``{content}`` shape still adds a workspace card;
- ``PATCH /agent/skills/{id}`` with a UUID id patches one of the actor's own cards,
  while a skill name still toggles the workspace card;
- ``DELETE /agent/skills/{id}`` removes one of the actor's own cards (new in slice B,
  flag-gated 404 while off).

No list answer echoes a body the old surface never echoed; the user list is the
slice-A service view, whose body is the card text the owner saved for themselves.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor

from . import settings_service, user_skills, workspace_skills

router = APIRouter(tags=["agent-skills"])


class SkillInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Legacy workspace shape: the SKILL.md text, optional frontmatter included.
    # name/description here win over the file's own frontmatter, as before.
    content: str | None = Field(default=None, max_length=workspace_skills.MAX_BODY_CHARS + 2000)
    # Slice-B user shape: the SKILL.md-compatible fields, validated by the service.
    name: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=workspace_skills.MAX_SUMMARY_CHARS)
    body: str | None = None
    enabled: object = None


class SkillPatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # bool is not typed here: the handler refuses a non-boolean with a field error
    # instead of letting Pydantic coerce it (the provider-profile enabled rule).
    enabled: object = None
    description: str | None = None
    body: str | None = None


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


def _agent_settings_enabled(request: Request) -> bool:
    settings = getattr(request.app.state, "settings", None)
    if settings is None:
        from mytutoros.platform.config import PlatformSettings

        settings = PlatformSettings()
    return bool(getattr(settings, "agent_agent_settings_enabled", False))


def _is_uuid(raw: str) -> bool:
    try:
        UUID(raw)
    except (ValueError, AttributeError, TypeError):
        return False
    return True


def _validation(fields: dict[str, str]) -> PlatformError:
    return PlatformError("validation_error", "The skill was refused", details={"fields": fields})


@router.get("/agent/skills")
def list_skills(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    if _agent_settings_enabled(request):
        return {"skills": user_skills.list_skills(session, actor)}
    return workspace_skills.list_skills(session, tenant_id=actor.tenant_id)


@router.post("/agent/skills", status_code=201)
def add_skill(
    body: SkillInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    supplied = body.model_dump(exclude_unset=True)
    if _agent_settings_enabled(request) and "content" not in supplied:
        if "enabled" in supplied and not isinstance(supplied["enabled"], bool):
            raise _validation({"enabled": "must_be_boolean"})
        row = user_skills.create_skill(
            session,
            actor,
            name=body.name,
            description=body.description,
            body=body.body,
            enabled=supplied.get("enabled", True),
        )
        return user_skills.skill_view(row)
    if body.content is None:
        raise PlatformError("validation_error")
    settings_service.require_settings_admin(actor)
    parsed = workspace_skills.parse_skill_markdown(
        body.content, name=body.name, description=body.description
    )
    return workspace_skills.add_skill(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id, parsed=parsed
    )


@router.patch("/agent/skills/{name}")
def patch_skill(
    name: str,
    body: SkillPatchInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    supplied = body.model_dump(exclude_unset=True)
    if _agent_settings_enabled(request) and _is_uuid(name):
        if "enabled" in supplied and not isinstance(supplied["enabled"], bool):
            raise _validation({"enabled": "must_be_boolean"})
        if "description" in supplied and supplied["description"] is None:
            raise _validation({"description": "required"})
        if "body" in supplied and supplied["body"] is None:
            raise _validation({"body": "required"})
        row = user_skills.update_skill(
            session,
            actor,
            name,
            description=supplied.get("description"),
            body=supplied.get("body"),
            enabled=supplied.get("enabled"),
        )
        return user_skills.skill_view(row)
    settings_service.require_settings_admin(actor)
    if not isinstance(supplied.get("enabled"), bool):
        raise _validation({"enabled": "must_be_boolean"})
    return workspace_skills.set_enabled(
        session, tenant_id=actor.tenant_id, name=name, enabled=supplied["enabled"]
    )


@router.delete("/agent/skills/{skill_id}", status_code=204)
def delete_skill(
    skill_id: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    if not _agent_settings_enabled(request):
        raise PlatformError("not_found", "Not found")
    user_skills.delete_skill(session, actor, skill_id)
    return Response(status_code=204, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


def register(registry):
    registry.register_domain("agent_skills", router)
