"""HTTP routes for the workspace's agent skills (list, add, enable/disable).

These routes work while ``PLATFORM_AGENT_ENABLED`` is false, like the settings routes: they
configure what the tutor may load, and only a turn consults the result. Writes are workspace
admin actions because the cards shape the tutor for the whole workspace; a member can list.

No route echoes a skill body in a list answer - the index the model sees is built from name
and description only, and the body is delivered through ``skill.read`` at run time. An upload
is the SKILL.md text itself, posted as JSON so the web can read the file client-side.
"""

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.identity.verification import require_verified_actor

from . import settings_service, workspace_skills

router = APIRouter(tags=["agent-skills"])


class SkillInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # The SKILL.md text, optional frontmatter included. name/description here win over the
    # file's own frontmatter, so a client can normalize the two fields before saving.
    content: str = Field(min_length=1, max_length=workspace_skills.MAX_BODY_CHARS + 2000)
    name: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=workspace_skills.MAX_SUMMARY_CHARS)


class SkillToggleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


@router.get("/agent/skills")
def list_skills(
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    response.headers["Cache-Control"] = "no-store"
    return workspace_skills.list_skills(session, tenant_id=actor.tenant_id)


@router.post("/agent/skills", status_code=201)
def add_skill(
    body: SkillInput,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    response.headers["Cache-Control"] = "no-store"
    settings_service.require_settings_admin(actor)
    parsed = workspace_skills.parse_skill_markdown(
        body.content, name=body.name, description=body.description
    )
    return workspace_skills.add_skill(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id, parsed=parsed
    )


@router.patch("/agent/skills/{name}")
def toggle_skill(
    name: str,
    body: SkillToggleInput,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    response.headers["Cache-Control"] = "no-store"
    settings_service.require_settings_admin(actor)
    return workspace_skills.set_enabled(
        session, tenant_id=actor.tenant_id, name=name, enabled=body.enabled
    )


def register(registry):
    registry.register_domain("agent_skills", router)
