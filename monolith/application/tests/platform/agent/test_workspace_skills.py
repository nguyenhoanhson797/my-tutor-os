"""Workspace skills: the API contract and the runtime's honouring of the switch.

Unit tests run without a database (the smallest fake session); the HTTP tests run against real
PostgreSQL (``PLATFORM_TEST_DATABASE_URL``) and prove list/add/toggle, the admin gate and the
cross-tenant denial. The runtime cases prove the prompt index and ``skill.read`` offer a card
only while it is enabled - the whole enforcement of the switch.
"""

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, update

from mytutoros.platform.agent import modes, workspace_skills
from mytutoros.platform.agent.models import AgentWorkspaceSkill
from mytutoros.platform.agent.tools.modes_tools import ReadSkillTool
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User

TENANT = uuid4()
MEMBER = uuid4()

SKILL_MD = (
    "---\n"
    "name: exam-drill\n"
    "description: Drill past-exam questions one at a time\n"
    "license: MIT\n"
    "---\n"
    "\n"
    "Pick one past question. Ask the learner to answer before showing anything.\n"
)


def _row(name="exam-drill", description="Drill past-exam questions", body="Body.", enabled=True):
    return SimpleNamespace(
        name=name,
        description=description,
        body=body,
        enabled=enabled,
        added_by=MEMBER,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )


class FakeScalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return list(self._rows)


class FakeSession:
    """``scalars`` answers one list per call, in order; ``scalar`` pops its rows."""

    def __init__(self, *, scalars_sequence=(), scalar_rows=()):
        self._sequence = [list(rows) for rows in scalars_sequence]
        self._scalar_rows = list(scalar_rows)
        self.added = []

    def scalars(self, statement):  # noqa: ARG002
        return FakeScalars(self._sequence.pop(0) if len(self._sequence) > 1 else self._sequence[0])

    def scalar(self, statement):  # noqa: ARG002
        return self._scalar_rows.pop(0) if self._scalar_rows else None

    def add(self, obj):
        self.added.append(obj)

    def flush(self):
        pass


# --- the uploaded file -----------------------------------------------------------------------


def test_parse_reads_frontmatter_and_lets_the_payload_win():
    name, summary, body = workspace_skills.parse_skill_markdown(SKILL_MD)
    assert name == "exam-drill"
    assert summary == "Drill past-exam questions one at a time"
    assert body.startswith("Pick one past question.")
    # Unknown frontmatter keys are ignored, not refused: the runtime uses two fields and a body.
    name, _, _ = workspace_skills.parse_skill_markdown(SKILL_MD, name="renamed")
    assert name == "renamed"


def test_parse_refuses_a_malformed_file():
    for broken in (
        "---\nname: x\ndescription: y\n",  # the fence never closes
        "---\nname: x\ndescription: y\nzzz\n---\nBody",  # not a mapping
        "---\nname: x\ndescription: y\n---tail",  # no newline after the fence
    ):
        with pytest.raises(PlatformError) as refused:
            workspace_skills.parse_skill_markdown(broken)
        assert refused.value.details["fields"] == {"content": "invalid_frontmatter"}


def test_parse_refuses_bad_names_an_empty_body_and_oversize():
    cases = (
        ("---\nname: Nope Kapow\ndescription: d\n---\n\nBody.", {"name": "invalid"}),
        ("---\nname: valid-name\ndescription: \n---\n\nBody.", {"description": "required"}),
        ("---\nname: valid-name\ndescription: d\n---\n\n   ", {"content": "required"}),
    )
    for text, fields in cases:
        with pytest.raises(PlatformError) as refused:
            workspace_skills.parse_skill_markdown(text)
        assert refused.value.details["fields"] == fields
    with pytest.raises(PlatformError) as refused:
        workspace_skills.parse_skill_markdown("Body.", name="valid-name", description="d" * 121)
    assert refused.value.details["fields"] == {"description": "too_long"}
    with pytest.raises(PlatformError) as refused:
        workspace_skills.parse_skill_markdown("x" * 4001, name="valid-name", description="d")
    assert refused.value.details["fields"] == {"content": "too_long"}
    with pytest.raises(PlatformError) as refused:
        workspace_skills.parse_skill_markdown("Body.", name="hint-ladder", description="d")
    assert refused.value.details["fields"] == {"name": "reserved"}


# --- the store -------------------------------------------------------------------------------


def test_add_refuses_a_duplicate_and_the_seventh_card():
    stored = [_row(name=f"skill-{index}") for index in range(6)]
    session = FakeSession(scalars_sequence=[stored])
    with pytest.raises(PlatformError) as refused:
        workspace_skills.add_skill(
            session,
            tenant_id=TENANT,
            user_id=MEMBER,
            parsed=("skill-0", "again", "Body."),
        )
    assert refused.value.details["fields"] == {"name": "already_added"}
    with pytest.raises(PlatformError) as refused:
        workspace_skills.add_skill(
            session,
            tenant_id=TENANT,
            user_id=MEMBER,
            parsed=("one-more", "extra", "Body."),
        )
    assert refused.value.details["fields"] == {"skills": "too_many"}


def test_toggle_refuses_a_builtin_and_an_unknown_name():
    session = FakeSession(scalar_rows=[None])
    with pytest.raises(PlatformError) as refused:
        workspace_skills.set_enabled(session, tenant_id=TENANT, name="hint-ladder", enabled=False)
    assert refused.value.details["fields"] == {"name": "builtin_not_toggleable"}
    with pytest.raises(PlatformError) as refused:
        workspace_skills.set_enabled(session, tenant_id=TENANT, name="ghost", enabled=False)
    assert refused.value.code == "not_found"


def test_enabled_cards_map_rows_in_name_order_and_cap_the_count():
    rows = [_row(name=f"skill-{index}") for index in range(8)]
    session = FakeSession(scalars_sequence=[rows])
    cards = workspace_skills.enabled_cards(session, tenant_id=TENANT)
    # The fake answers every row, so this pins the mapping and the order; the row cap is the
    # SQL LIMIT, proven against the real database in the HTTP suite.
    assert [card.name for card in cards] == [f"skill-{index}" for index in range(8)]


def test_a_broken_skills_read_degrades_to_the_builtins_only():
    class BrokenSession:
        def scalars(self, statement):  # noqa: ARG002
            raise RuntimeError("database unavailable")

    assert workspace_skills.cards_for_run(BrokenSession(), SimpleNamespace(tenant_id=TENANT)) == ()


# --- what the runtime offers -----------------------------------------------------------------


def test_an_enabled_card_is_offered_in_every_mode_and_a_disabled_one_in_none():
    cards = (modes.SkillCard(name="exam-drill", summary="drill", body="Drill body."),)
    for mode in modes.MODES:
        assert modes.read_skill(mode, "exam-drill", extra=cards) == "Drill body."
        assert "- exam-drill: drill" in modes.skill_index(mode, extra=cards)
        assert modes.read_skill(mode, "exam-drill", extra=()) is None
        assert "- exam-drill" not in modes.skill_index(mode, extra=())


def test_the_workspace_index_stays_within_its_budget():
    worst = tuple(
        modes.SkillCard(name=f"{'a' * 40}-{index}", summary="w" * 120, body="b")
        for index in range(workspace_skills.MAX_SKILLS)
    )
    for mode in modes.MODES:
        block = len(modes.prompt_for(mode, "base", extra=worst)) - len("base")
        plain = len(modes.prompt_for(mode, "base")) - len("base")
        assert block - plain <= modes.WORKSPACE_SKILL_INDEX_BUDGET_CHARS


def test_the_skill_tool_reads_a_workspace_card_and_refuses_a_disabled_one():
    cards = (modes.SkillCard(name="exam-drill", summary="drill", body="Drill body."),)
    tool = ReadSkillTool(lambda: modes.TEACH, extra=cards)
    assert asyncio.run(tool.execute(name="exam-drill")).content == "Drill body."
    off = ReadSkillTool(lambda: modes.TEACH, extra=())
    refused = asyncio.run(off.execute(name="exam-drill"))
    assert refused.success is False
    assert "exam-drill" in refused.content


# --- HTTP ------------------------------------------------------------------------------------

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _csrf(client):
    return client.get("/api/v1/auth/session").json()["csrf_token"]


def _signup(client, email):
    response = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Skills",
            "age_confirmed": True,
        },
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code in (200, 201), response.text


def _login(client, email):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _seed(pg_factory, tmp_path, email):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    client = TestClient(app)
    _signup(client, email)
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))
    headers = _login(client, email)
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email))
        tenant_id = session.scalar(
            select(Membership.tenant_id).where(Membership.user_id == user_id)
        )
    return client, headers, tenant_id, email


def _prepare(pg_session):
    # Commit the DDL: the HTTP app and the second session see the table only once it is
    # committed, and an open transaction left idle here is killed by the server's timeout.
    for model in (AgentWorkspaceSkill,):
        model.__table__.create(pg_session.connection(), checkfirst=True)
    pg_session.commit()


def test_list_add_and_toggle_over_http(pg_factory, pg_session, tmp_path):
    _prepare(pg_session)
    owner, headers, tenant_id, _ = _seed(pg_factory, tmp_path, f"skills-{uuid4()}@test.invalid")
    listed = owner.get("/api/v1/agent/skills", headers=headers)
    assert listed.status_code == 200, listed.text
    skills = listed.json()["skills"]
    assert all(item["source"] == "builtin" for item in skills)
    assert {"grounded-answer", "hint-ladder"} <= {item["name"] for item in skills}

    added = owner.post("/api/v1/agent/skills", json={"content": SKILL_MD}, headers=headers)
    assert added.status_code == 201, added.text
    assert added.json()["enabled"] is True

    skills = owner.get("/api/v1/agent/skills", headers=headers).json()["skills"]
    mine = next(item for item in skills if item["name"] == "exam-drill")
    assert mine["source"] == "workspace" and mine["description"].startswith("Drill past-exam")

    # The runtime reads enabled rows only: the card is offered, then withheld after the switch.
    with pg_factory() as session:
        cards = workspace_skills.enabled_cards(session, tenant_id=tenant_id)
        assert [card.name for card in cards] == ["exam-drill"]
    off = owner.patch("/api/v1/agent/skills/exam-drill", json={"enabled": False}, headers=headers)
    assert off.status_code == 200, off.text
    assert off.json()["enabled"] is False
    with pg_factory() as session:
        assert workspace_skills.enabled_cards(session, tenant_id=tenant_id) == ()
    back = owner.patch("/api/v1/agent/skills/exam-drill", json={"enabled": True}, headers=headers)
    assert back.json()["enabled"] is True


def test_add_refuses_a_malformed_file_and_a_reserved_name(pg_factory, pg_session, tmp_path):
    _prepare(pg_session)
    owner, headers, _, _ = _seed(pg_factory, tmp_path, f"skills-{uuid4()}@test.invalid")
    broken = owner.post("/api/v1/agent/skills", json={"content": "---\nname: x\n"}, headers=headers)
    assert broken.status_code == 422, broken.text
    assert broken.json()["details"]["fields"] == {"content": "invalid_frontmatter"}
    reserved = owner.post(
        "/api/v1/agent/skills",
        json={"content": "Body.", "name": "hint-ladder", "description": "shadow"},
        headers=headers,
    )
    assert reserved.status_code == 422, reserved.text
    assert reserved.json()["details"]["fields"] == {"name": "reserved"}


def test_a_member_who_is_not_an_admin_cannot_add_or_toggle(pg_factory, pg_session, tmp_path):
    _prepare(pg_session)
    email = f"skills-{uuid4()}@test.invalid"
    learner_client, _, tenant_id, _ = _seed(pg_factory, tmp_path, email)
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email))
        session.execute(
            update(Membership).where(Membership.user_id == user_id).values(role="learner")
        )
    headers = _login(learner_client, email)
    refused = learner_client.post(
        "/api/v1/agent/skills", json={"content": SKILL_MD}, headers=headers
    )
    assert refused.status_code == 403, refused.text
    with pg_factory() as session, session.begin():
        session.add(
            AgentWorkspaceSkill(
                tenant_id=tenant_id,
                name="exam-drill",
                description="Drill past-exam questions",
                body="Body.",
                enabled=True,
                added_by=user_id,
            )
        )
    toggled = learner_client.patch(
        "/api/v1/agent/skills/exam-drill", json={"enabled": False}, headers=headers
    )
    assert toggled.status_code == 403, toggled.text


def test_a_workspace_cannot_see_or_toggle_another_workspace_skill(pg_factory, pg_session, tmp_path):
    _prepare(pg_session)
    first, first_headers, first_tenant, _ = _seed(pg_factory, tmp_path, f"a-{uuid4()}@test.invalid")
    second, second_headers, second_tenant, _ = _seed(
        pg_factory, tmp_path, f"b-{uuid4()}@test.invalid"
    )
    added = first.post("/api/v1/agent/skills", json={"content": SKILL_MD}, headers=first_headers)
    assert added.status_code == 201, added.text

    assert first_tenant != second_tenant
    seen = second.get("/api/v1/agent/skills", headers=second_headers).json()["skills"]
    assert "exam-drill" not in {item["name"] for item in seen}
    toggled = second.patch(
        "/api/v1/agent/skills/exam-drill", json={"enabled": False}, headers=second_headers
    )
    assert toggled.status_code == 404, toggled.text
    # The same name is still free in the other workspace: rows never cross tenants.
    added = second.post("/api/v1/agent/skills", json={"content": SKILL_MD}, headers=second_headers)
    assert added.status_code == 201, added.text


def test_the_runtime_row_cap_holds_against_rows_the_api_never_wrote(
    pg_factory, pg_session, tmp_path
):
    _prepare(pg_session)
    _, _, tenant_id, email = _seed(pg_factory, tmp_path, f"skills-{uuid4()}@test.invalid")
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email))
        for index in range(8):
            session.add(
                AgentWorkspaceSkill(
                    tenant_id=tenant_id,
                    name=f"hand-{index}",
                    description="Hand-written row",
                    body="Body.",
                    enabled=True,
                    added_by=user_id,
                )
            )
    with pg_factory() as session:
        cards = workspace_skills.enabled_cards(session, tenant_id=tenant_id)
        assert [card.name for card in cards] == [f"hand-{index}" for index in range(6)]


def test_toggling_a_builtin_name_is_refused_over_http(pg_factory, pg_session, tmp_path):
    _prepare(pg_session)
    owner, headers, _, _ = _seed(pg_factory, tmp_path, f"skills-{uuid4()}@test.invalid")
    refused = owner.patch(
        "/api/v1/agent/skills/hint-ladder", json={"enabled": False}, headers=headers
    )
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["fields"] == {"name": "builtin_not_toggleable"}
    missing = owner.patch("/api/v1/agent/skills/ghost", json={"enabled": False}, headers=headers)
    assert missing.status_code == 404, missing.text
