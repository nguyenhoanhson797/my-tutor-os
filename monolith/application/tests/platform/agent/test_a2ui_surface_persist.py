"""A2UI surfaces survive a reload: the turn stores the validated operations, the read replays them.

The shape is deliberately small: the operations, the catalog id they were checked against, the
server's surface id, and the write-time source-host allowlist. These cases pin the write, the
reload, the cap, the flag-off shape, the tampered-row refusal and the two ways a stored row can
stop being drawable (an unknown component, another catalog id).
"""

import asyncio
import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.a2ui import SurfacePayload, load_catalog, validate_surface
from mytutoros.platform.agent.conversations import conversation_view
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy, validate_output
from mytutoros.platform.agent.router import register
from mytutoros.platform.agent.surfaces import (
    bounded_surface,
    drop_counts,
    mint_surface_id,
    read_surface,
    stored_surface,
)
from mytutoros.platform.agent.tools.a2ui_tools import SurfaceRenderTool
from mytutoros.platform.errors import PlatformError

TASK_ID = "00000000-0000-0000-0000-000000000001"
SURFACE = f"task-{TASK_ID}-1"
REPLY = "Here is this week's plan."
OPERATIONS = "\n".join(
    [
        json.dumps(
            {
                "version": "1.0",
                "createSurface": {
                    "components": [
                        {"id": "root", "component": "Column", "children": ["title", "text"]},
                        {"id": "title", "component": "Title", "text": "This week"},
                        {"id": "text", "component": "Text", "text": "Three lessons are ready."},
                    ]
                },
            }
        )
    ]
)
#: One surface that links to a host the write-time allowlist names.
LINKED = json.dumps(
    {
        "version": "1.0",
        "createSurface": {
            "components": [
                {
                    "id": "root",
                    "component": "Text",
                    "text": "Read the [paper](https://example.org/paper).",
                }
            ]
        },
    }
)


class _Gateway:
    policy = AgentPolicy(enabled=True)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Session:
    """The read's query shape: newest first, as it reaches ``conversation_view``."""

    def __init__(self, rows):
        self._rows = rows

    def scalars(self, statement):
        return _Rows(self._rows)


def _payload(surface_id=SURFACE, operations=OPERATIONS, source_hosts=()):
    result = validate_surface(operations, surface_id=surface_id, source_hosts=source_hosts)
    assert result.ok, result.rejection
    return result.payload


def _stored(surface_id=SURFACE, operations=OPERATIONS, source_hosts=()):
    stored = stored_surface(
        _payload(surface_id=surface_id, operations=operations, source_hosts=source_hosts)
    )
    assert stored is not None
    return stored


def _row(output, message="Show me my week"):
    return SimpleNamespace(inputs={"message": message}, output=output)


def _loaded(task_id):
    return SimpleNamespace(
        task_id=task_id,
        task_type="home_chat",
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={"message": "Show me my week", "conversation_id": str(uuid4())},
        prompt="",
        context={},
        scope=None,
    )


# -- the stored shape ---------------------------------------------------------------------------


def test_the_stored_surface_is_the_operations_the_catalog_id_and_the_server_id():
    stored = _stored()
    assert set(stored) == {
        "version",
        "surfaceId",
        "catalogId",
        "sourceHosts",
        "operations",
    }
    assert stored["version"] == "1.0"
    assert stored["surfaceId"] == SURFACE
    assert stored["catalogId"] == load_catalog().catalog_id
    assert stored["sourceHosts"] == [], "a turn with no citations allows no external host"
    assert stored["operations"] == [dict(operation) for operation in _payload().operations]
    assert bounded_surface(stored) is stored


def test_a_stored_surface_reloads_with_identical_operations(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    stored = _stored()

    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": stored})]), uuid4(), uuid4(), uuid4()
    )

    assert [message["role"] for message in messages] == ["user", "assistant"]
    assert messages[1]["content"] == REPLY
    assert messages[1]["ui"] == stored, "a reload must redraw the exact operations that were stored"
    assert json.dumps(messages[1]["ui"]["operations"]) == json.dumps(stored["operations"])


def test_an_over_cap_surface_is_not_stored_and_not_replayed(monkeypatch):
    huge = {
        **_stored(),
        "operations": [
            {
                "version": "1.0",
                "createSurface": {
                    "components": [{"id": "root", "component": "Text", "text": "x" * 20_000}]
                },
            }
        ],
    }
    assert bounded_surface(huge) is None
    assert read_surface(huge) is None

    # The same cap applies to a payload object handed straight to the writer, not only to a row.
    oversized_payload = SurfacePayload(
        surface_id=SURFACE,
        catalog_id=load_catalog().catalog_id,
        operations=huge["operations"],
        components=(),
        byte_count=20_000,
    )
    assert stored_surface(oversized_payload) is None

    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": huge})]), uuid4(), uuid4(), uuid4()
    )
    assert set(messages[-1]) == {"role", "content"}, "the prose stays and the surface disappears"


def test_flag_off_leaves_the_message_shape_byte_for_byte(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "false")
    stored = _stored()

    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": stored})]), uuid4(), uuid4(), uuid4()
    )

    assert messages == [
        {"role": "user", "content": "Show me my week"},
        {"role": "assistant", "content": REPLY},
    ], "flag off must return exactly the shape the thread returned before this field existed"


def test_a_row_with_an_unknown_component_keeps_only_the_prose(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    unknown = {
        **_stored(),
        "operations": [
            {
                "version": "1.0",
                "createSurface": {
                    "components": [{"id": "root", "component": "Textt", "text": "Hi"}],
                    "surfaceId": SURFACE,
                },
            }
        ],
    }

    assert read_surface(unknown) is None
    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": unknown})]), uuid4(), uuid4(), uuid4()
    )
    assert messages[-1] == {"role": "assistant", "content": REPLY}


def test_a_row_edited_to_another_host_is_dropped_to_prose(monkeypatch):
    """V6 is checked against the write-time allowlist, never against the row's own URL."""
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    stored = _stored(operations=LINKED, source_hosts=["example.org"])
    assert stored["sourceHosts"] == ["example.org"]
    assert read_surface(stored) is not None, "the host the turn allowed still reloads"

    tampered = json.loads(json.dumps(stored))
    tampered["operations"][0]["createSurface"]["components"][0]["text"] = (
        "Read the [paper](https://evil.example/paper)."
    )
    before = drop_counts().get(("invalid", load_catalog().catalog_id), 0)

    assert read_surface(tampered) is None
    assert drop_counts()[("invalid", load_catalog().catalog_id)] == before + 1

    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": tampered})]), uuid4(), uuid4(), uuid4()
    )
    assert messages[-1] == {"role": "assistant", "content": REPLY}


def test_a_row_whose_allowlist_does_not_match_its_links_keeps_only_the_prose(monkeypatch):
    """A stored row is only accepted in the writer's canonical allowlist form."""
    stored = _stored(operations=LINKED, source_hosts=["example.org"])

    for hosts in (["evil.example"], ["example.org", "example.org"], ["EXAMPLE.ORG"]):
        assert read_surface({**stored, "sourceHosts": hosts}) is None


def test_a_row_built_under_another_catalog_id_is_not_redrawn(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    previous = {**_stored(), "catalogId": "mytutoros/ui@0"}

    assert read_surface(previous) is None
    messages = conversation_view(
        _Session([_row({"text": REPLY, "ui": previous})]), uuid4(), uuid4(), uuid4()
    )
    assert "ui" not in messages[-1]


def test_a_dropped_surface_is_counted_by_reason_and_catalog_id_only():
    before = drop_counts().get(("catalog_mismatch", "mytutoros/ui@0"), 0)
    read_surface({**_stored(), "catalogId": "mytutoros/ui@0"})
    assert drop_counts()[("catalog_mismatch", "mytutoros/ui@0")] == before + 1


# -- the write path -----------------------------------------------------------------------------


def _run_tool_task_with(monkeypatch, task_id, capture, *, execute=True):
    """Run one chat turn with the tool builder replaced; ``capture`` fills in the tool it returns."""

    async def fake_run(*args, **kwargs):
        if execute:
            result = await capture["tool"].execute(operations=OPERATIONS)
            assert result.success, result.content
        return SimpleNamespace(status="ok", proposal={"text": REPLY}, usage=None, events=[])

    def fake_build(*args, **kwargs):
        capture["context"] = kwargs.get("context")
        return [capture["tool"]]

    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", fake_build)
    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")

    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_store_event", lambda *args, **kwargs: None)
    return handler._run_tool_task(_loaded(task_id), None)


def test_the_turn_mints_the_surface_id_and_stores_the_surface(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    task_id = uuid4()
    capture = {
        "tool": SurfaceRenderTool(surface_id=mint_surface_id(task_id)),
    }

    output, _usage, _provenance = _run_tool_task_with(monkeypatch, task_id, capture)

    assert capture["context"]["surface_id"] == f"task-{task_id}-1", "V5: the server mints the id"
    assert output["ui"]["surfaceId"] == f"task-{task_id}-1"
    assert output["ui"]["operations"] == [
        dict(operation) for operation in capture["tool"].last_payload.operations
    ]

    # The turn's stored output, read back the way a reload reads it, is the same operations.
    messages = conversation_view(_Session([_row(output)]), uuid4(), uuid4(), uuid4())
    assert messages[-1]["ui"]["operations"] == output["ui"]["operations"]


def test_the_flag_off_writes_no_field_even_if_a_surface_was_accepted(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "false")
    task_id = uuid4()
    tool = SurfaceRenderTool(surface_id=mint_surface_id(task_id))
    capture = {"tool": tool}
    # The tool is not mounted by the flag, so this payload was accepted before the turn began;
    # the writer must still refuse the field.
    asyncio.run(tool.execute(operations=OPERATIONS))

    output, _usage, _provenance = _run_tool_task_with(monkeypatch, task_id, capture, execute=False)

    assert output == {"text": REPLY}
    assert "surface_id" not in capture["context"]


def test_a_second_surface_in_one_turn_is_refused():
    tool = SurfaceRenderTool(surface_id=SURFACE)
    first = asyncio.run(tool.execute(operations=OPERATIONS))
    second = asyncio.run(tool.execute(operations=OPERATIONS))

    assert first.success
    assert not second.success
    assert "duplicate_surface" in second.content
    assert tool.last_payload is not None and len(tool.last_payload.operations) == 1


# -- the output contract ------------------------------------------------------------------------


def test_the_output_contract_accepts_the_bounded_surface(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    assert validate_output("home_chat", {"text": REPLY, "ui": _stored()})["ui"] == _stored()


def test_a_surface_only_turn_is_content(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    assert validate_output("home_chat", {"text": "", "ui": _stored()})["text"] == ""


def test_the_output_contract_refuses_ui_while_the_flag_is_off(monkeypatch):
    """The field follows the tool: off, a turn cannot smuggle a stored surface through."""
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "false")
    with pytest.raises(PlatformError) as refused:
        validate_output("home_chat", {"text": REPLY, "ui": _stored()})
    assert refused.value.code == "validation_error"


def test_a_surface_turn_still_obeys_the_aggregate_message_cap(monkeypatch):
    """A surface key does not exempt the message: text and surface are counted together."""
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    surface = {
        "version": "1.0",
        "surfaceId": SURFACE,
        "catalogId": "mytutoros/ui@1",
        "sourceHosts": [],
        "operations": [{"version": "1.0", "createSurface": {"text": "x" * 16_000}}],
    }
    output = {"text": "y" * 16_000, "ui": surface}
    assert len(json.dumps(output)) > 32_000
    with pytest.raises(PlatformError) as refused:
        validate_output("home_chat", output)
    assert refused.value.code == "validation_error"


@pytest.mark.parametrize(
    "ui",
    [
        {"version": "1.0"},
        {**_stored(), "extra": True},
        {**_stored(), "operations": "not a list"},
        {**_stored(), "surfaceId": ""},
        {**_stored(), "sourceHosts": ["https://example.org"]},
        {**_stored(), "sourceHosts": "example.org"},
    ],
)
def test_the_output_contract_refuses_anything_but_the_bounded_shape(ui, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    with pytest.raises(PlatformError) as refused:
        validate_output("home_chat", {"text": REPLY, "ui": ui})
    assert refused.value.code == "validation_error"


# -- the row is the scope ------------------------------------------------------------------------


@pytest.mark.integration
def test_a_stored_surface_is_not_read_for_another_account(planner_db, monkeypatch):
    """The surface is bound to the turn row's owner, not to any id inside the operations."""
    from mytutoros.platform.agent import tasks as task_service

    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    session, actor, outsider, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    register(session.info["platform_registry"])
    conversation = uuid4()
    started = task_service.start_task(
        session,
        actor,
        "home_chat",
        {"message": "Show me my week", "conversation_id": str(conversation)},
        f"home-{uuid4()}",
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(started["id"]))
    row.output = {"text": REPLY, "ui": _stored()}
    session.flush()

    mine = conversation_view(session, actor.user_id, actor.tenant_id, conversation)
    assert mine[-1]["ui"]["operations"] == _stored()["operations"]

    theirs = conversation_view(session, outsider.user_id, outsider.tenant_id, conversation)
    assert theirs == []


@pytest.mark.integration
def test_the_lesson_thread_returns_the_same_surface(planner_db, monkeypatch):
    """The lesson thread is the other reload path; the same field, from the same row."""
    from mytutoros.platform.agent.conversations import lesson_thread

    monkeypatch.setenv("PLATFORM_AGENT_A2UI_ENABLED", "true")
    session, actor, _, enrollment, lesson, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    register(session.info["platform_registry"])
    started = tasks.start_task(
        session,
        actor,
        "learner_chat",
        {
            "message": "Explain this",
            "enrollment_id": str(enrollment),
            "lesson_id": str(lesson),
        },
        f"learner-{uuid4()}",
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(started["id"]))
    row.output = {"text": REPLY, "ui": _stored()}
    session.flush()

    [turn] = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert turn["ui"]["operations"] == _stored()["operations"]
