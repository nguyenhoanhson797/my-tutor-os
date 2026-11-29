"""The A2UI surface tool: validate against the shipped catalog, refuse cleanly, stay dark.

The catalog is read from ``docs/contracts/a2ui-standard-catalog.json`` at call time, so the
acceptance tests use the real file (Pixel regenerates it) and a temporary one proves a changed
catalog is seen rather than a pinned copy. A rejected surface is a failed tool result the model
can read, never an exception that fails the turn.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from mytutoros.platform.agent.a2ui import (
    Limits,
    SurfacePayload,
    default_catalog_path,
    load_catalog,
    validate_surface,
)
from mytutoros.platform.agent.tools.a2ui_tools import TOOL_NAME, SurfaceRenderTool
from mytutoros.platform.agent.tools.builder import build_agent_tools

CHAT_TASK_TYPES = ("learner_chat", "home_chat")

#: A surface the real catalog accepts: a column holding a title, a caption and body text.
VALID = "\n".join(
    [
        '{"version":"1.0","createSurface":{"surfaceId":"week","components":['
        '{"id":"root","component":"Column","children":["title","caption"]},'
        '{"id":"title","component":"Title","text":"Your week"},'
        '{"id":"caption","component":"Caption","text":"3 of 9 lessons"}]}}',
        '{"version":"1.0","updateComponents":{"surfaceId":"week","components":['
        '{"id":"body","component":"Text","text":"Practice is up this week."}]}}',
        '{"version":"1.0","updateDataModel":{"surfaceId":"week","path":"/caption","value":"x"}}',
    ]
)


def _catalog(components: dict[str, Any], *, catalog_id: str = "test/ui@1") -> dict[str, Any]:
    return {
        "protocolVersion": "1.0",
        "catalogId": catalog_id,
        "components": components,
        "functions": {},
    }


_TEXT = {
    "type": "object",
    "properties": {
        "component": {"const": "Text"},
        "text": {
            "anyOf": [
                {"type": ["string", "number"]},
                {"$ref": "common_types.json#/$defs/DataBinding"},
                {"$ref": "common_types.json#/$defs/FunctionCall"},
            ]
        },
    },
    "required": ["component"],
}
_COLUMN = {
    "type": "object",
    "properties": {
        "component": {"const": "Column"},
        "children": {"$ref": "common_types.json#/$defs/ChildList"},
    },
    "required": ["component"],
}


def _write(path: Path, catalog: dict[str, Any]) -> Path:
    path.write_text(json.dumps(catalog), encoding="utf-8")
    return path


@pytest.fixture()
def catalog_file(tmp_path: Path) -> Path:
    return _write(tmp_path / "catalog.json", _catalog({"Text": _TEXT, "Column": _COLUMN}))


def _surface(components: str, surface_id: str = "s") -> str:
    return (
        f'{{"version":"1.0","createSurface":{{"surfaceId":"{surface_id}",'
        f'"components":[{components}]}}}}'
    )


def _component(name: str, component_id: str = "a", **props: Any) -> str:
    body = {"id": component_id, "component": name, **props}
    return json.dumps(body)


def _reject(payload: Any, *, catalog_path: Path | str | None = None, limits=None):
    result = validate_surface(payload, catalog_path=catalog_path, limits=limits or Limits())
    assert not result.ok, "expected a rejection"
    assert result.payload is None
    return result.rejection


# -- the shipped catalog ---------------------------------------------------------------


def test_a_valid_surface_is_accepted_and_keeps_its_operation_order():
    result = validate_surface(VALID)

    assert result.ok, result.rejection
    payload = result.payload
    assert isinstance(payload, SurfacePayload)
    assert payload.surface_id == "week"
    assert payload.catalog_id == load_catalog().catalog_id
    assert [list(operation)[1] for operation in payload.operations] == [
        "createSurface",
        "updateComponents",
        "updateDataModel",
    ]
    assert all(operation["version"] == "1.0" for operation in payload.operations)
    assert [item["id"] for item in payload.components] == ["root", "title", "caption", "body"]


def test_the_payload_shape_is_the_one_a_stored_turn_replays():
    payload = validate_surface(VALID).payload
    shape = payload.as_dict()

    assert set(shape) == {
        "version",
        "surfaceId",
        "catalogId",
        "operations",
        "components",
        "operationCount",
        "componentCount",
        "byteCount",
    }
    assert shape["version"] == "1.0"
    assert shape["version"] == shape["operations"][0]["version"]
    assert isinstance(shape["surfaceId"], str)
    assert isinstance(shape["catalogId"], str) and shape["catalogId"]
    assert all(isinstance(item, dict) for item in shape["operations"])
    assert all(isinstance(item, dict) for item in shape["components"])
    assert shape["operationCount"] == len(shape["operations"]) == 3
    assert shape["componentCount"] == len(shape["components"]) == 4
    encoded = "\n".join(
        json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in shape["operations"]
    )
    assert shape["byteCount"] == len(encoded.encode("utf-8"))


def test_an_unknown_component_is_rejected_with_its_name():
    rejection = _reject(_surface(_component("Textt", text="hello")))

    assert rejection.code == "unknown_component"
    assert "'Textt'" in rejection.message
    assert "Text" in rejection.message  # the closest names, so the model can fix it


def test_an_unknown_parameter_is_rejected_with_its_name():
    rejection = _reject(_surface(_component("Text", widht=4)))

    assert rejection.code == "unknown_parameter"
    assert "'widht'" in rejection.message
    assert "Text" in rejection.message


def test_a_wrong_typed_parameter_is_rejected():
    rejection = _reject(_surface(_component("Text", text={"nonsense": 1})))

    assert rejection.code == "invalid_parameter"
    assert rejection.path.endswith(".text")
    assert "data binding" in rejection.message


def test_a_missing_required_parameter_is_rejected():
    rejection = _reject(_surface(_component("Image", description="no url")))

    assert rejection.code == "missing_parameter"
    assert "url" in rejection.message


def test_an_unknown_function_is_rejected_with_its_name():
    rejection = _reject(
        _surface(_component("Text", text={"@call": "frobnicate", "args": {}})),
    )

    assert rejection.code == "unknown_function"
    assert "frobnicate" in rejection.message


# -- payload shape and hard limits ------------------------------------------------------


def test_a_malformed_line_is_rejected_and_names_the_line():
    rejection = _reject('{"version":"1.0","createSurface": ')

    assert rejection.code == "malformed_json"
    assert rejection.path == "line 1"


def test_a_line_that_is_not_an_object_is_rejected():
    rejection = _reject('["not an operation"]')

    assert rejection.code == "malformed_operation"


def test_a_blank_payload_is_rejected():
    assert _reject("\n \n").code == "empty_payload"


def test_operations_must_start_with_create_surface():
    rejection = _reject(
        '{"version":"1.0","updateComponents":{"surfaceId":"s","components":['
        + _component("Text", text="hi")
        + "]}}"
    )

    assert rejection.code == "surface_not_created"


def test_one_payload_carries_one_surface():
    payload = "\n".join(
        [
            _surface(_component("Text", text="hi")),
            _surface(_component("Text", component_id="b", text="hello"), surface_id="other"),
        ]
    )

    assert _reject(payload).code == "duplicate_surface"


def test_an_operation_for_another_surface_is_rejected():
    payload = "\n".join(
        [
            _surface(_component("Text", text="hi")),
            '{"version":"1.0","updateComponents":{"surfaceId":"other","components":['
            + _component("Text", component_id="b", text="hello")
            + "]}}",
        ]
    )

    assert _reject(payload).code == "surface_mismatch"


def test_a_second_component_with_the_same_id_is_rejected():
    payload = _surface(
        ",".join([_component("Text", component_id="a"), _component("Text", text="twice")])
    )

    assert _reject(payload).code == "duplicate_component_id"


def test_inline_child_components_are_rejected_so_the_component_budget_holds():
    rejection = _reject(
        _surface(_component("Column", children=[{"component": "Text", "text": "inline"}])),
    )

    assert rejection.code == "unsupported_inline_component"


def test_a_surface_without_components_is_rejected():
    rejection = _reject('{"version":"1.0","createSurface":{"surfaceId":"s"}}')

    assert rejection.code == "empty_surface"


def test_an_operation_this_tool_does_not_accept_is_rejected():
    rejection = _reject('{"version":"1.0","deleteSurface":{"surfaceId":"s"}}')

    assert rejection.code == "unsupported_operation"
    assert "deleteSurface" in rejection.message


def test_a_different_catalog_id_is_rejected():
    rejection = _reject(
        '{"version":"1.0","createSurface":{"surfaceId":"s","catalogId":"someone/else@9",'
        '"components":[' + _component("Text", text="hi") + "]}}"
    )

    assert rejection.code == "catalog_mismatch"


@pytest.mark.parametrize(
    ("limits", "expected"),
    [
        (Limits(max_operations=1), "too_many_operations"),
        (Limits(max_components=2), "too_many_components"),
        (Limits(max_bytes=200), "payload_too_large"),
    ],
)
def test_hard_limits_are_enforced(limits, expected):
    payload = "\n".join(
        [
            _surface(
                ",".join(
                    [
                        _component("Text", component_id="a", text="one"),
                        _component("Text", component_id="b", text="two"),
                        _component("Text", component_id="c", text="three"),
                    ]
                )
            ),
            '{"version":"1.0","updateDataModel":{"surfaceId":"s","value":{"a":1}}}',
        ]
    )

    assert _reject(payload, limits=limits).code == expected


def test_a_list_of_operation_objects_is_accepted_like_the_same_jsonl():
    operations = [json.loads(line) for line in VALID.splitlines()]

    result = validate_surface(operations)

    assert result.ok, result.rejection
    assert result.payload.as_dict() == validate_surface(VALID).payload.as_dict()


# -- the catalog is read, not copied ----------------------------------------------------


def test_the_catalog_is_read_at_call_time(tmp_path):
    path = _write(tmp_path / "catalog.json", _catalog({"Text": _TEXT, "Column": _COLUMN}))
    payload = _surface(_component("Text", text="hello"))

    assert validate_surface(payload, catalog_path=path).ok

    # Pixel regenerates the catalog and a component is gone: the next call must see that,
    # not a copy cached in code, and must name the component rather than crash.
    _write(path, _catalog({"Column": _COLUMN}))
    rejection = _reject(payload, catalog_path=path)

    assert rejection.code == "unknown_component"
    assert "'Text'" in rejection.message


def test_a_catalog_that_lost_a_component_rejects_it_instead_of_crashing(tmp_path):
    path = _write(tmp_path / "catalog.json", _catalog({"Column": _COLUMN}))
    payload = _surface(_component("Text", text="hello"))

    rejection = _reject(payload, catalog_path=path)

    assert rejection.code == "unknown_component"
    assert "'Text'" in rejection.message


def test_a_catalog_that_references_a_missing_component_is_rejected_not_crashed(tmp_path):
    broken = {
        "type": "object",
        "properties": {
            "component": {"const": "Card"},
            "children": {"$ref": "#/components/Ghost"},
        },
        "required": ["component"],
    }
    path = _write(tmp_path / "catalog.json", _catalog({"Card": broken}))

    rejection = _reject(_surface(_component("Card", children="a")), catalog_path=path)

    assert rejection.code == "catalog_invalid"
    assert "Ghost" in rejection.message


def test_an_unknown_common_type_fails_closed(tmp_path):
    schema = {
        "type": "object",
        "properties": {
            "component": {"const": "Text"},
            "text": {"$ref": "common_types.json#/$defs/SomethingNew"},
        },
    }
    path = _write(tmp_path / "catalog.json", _catalog({"Text": schema}))

    rejection = _reject(_surface(_component("Text", text="hello")), catalog_path=path)

    assert rejection.code == "catalog_invalid"
    assert "SomethingNew" in rejection.message


def test_a_missing_catalog_is_a_normal_rejection(tmp_path):
    rejection = _reject(VALID, catalog_path=tmp_path / "absent.json")

    assert rejection.code == "catalog_unavailable"


def test_the_shipped_catalog_path_is_the_contract_file():
    path = default_catalog_path()

    assert path.name == "a2ui-standard-catalog.json"
    assert path.parent.name == "contracts"
    assert path.exists(), f"the catalog contract is not shipped at {path}"


# -- the tool and its flag ---------------------------------------------------------------


def _run(tool: SurfaceRenderTool, **kwargs: Any):
    return asyncio.run(tool.execute(**kwargs))


def test_the_tool_returns_the_payload_lin_builds_on():
    tool = SurfaceRenderTool(catalog_path=default_catalog_path())

    result = _run(tool, operations=VALID)

    assert result.success is True
    assert tool.last_payload is not None
    returned = json.loads(result.content)
    assert returned == tool.last_payload.as_dict()
    assert returned["surfaceId"] == "week"
    assert returned["operationCount"] == 3


def test_the_tool_reports_a_rejection_as_a_failed_result():
    tool = SurfaceRenderTool(catalog_path=default_catalog_path())

    result = _run(tool, operations=_surface(_component("Textt", text="hello")))

    assert result.success is False
    assert result.content.startswith("Surface rejected (unknown_component)")
    assert "Textt" in result.content
    assert tool.last_payload is None


def test_the_tool_is_absent_while_the_flag_is_off():
    for task_type in CHAT_TASK_TYPES:
        built = {tool.name for tool in build_agent_tools(task_type, context={})}
        assert TOOL_NAME not in built, f"{task_type} mounted a tool nobody can render yet"


def test_the_tool_is_mounted_when_the_flag_is_on():
    for task_type in CHAT_TASK_TYPES:
        tools = build_agent_tools(task_type, context={}, a2ui_enabled=True)
        mounted = [tool for tool in tools if tool.name == TOOL_NAME]
        assert len(mounted) == 1, f"{task_type} did not mount {TOOL_NAME}"
        assert isinstance(mounted[0], SurfaceRenderTool)
