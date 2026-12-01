"""The A2UI surface tool: validate against the shipped catalog, refuse cleanly, stay dark.

The catalog is read from the package copy
(``mytutoros/platform/agent/a2ui-standard-catalog.json``) at call time, so the acceptance tests
use the real file (Pixel regenerates it) and a temporary one proves a changed catalog is seen
rather than a pinned copy. A rejected surface is a failed tool result the model can read, never
an exception that fails the turn.

One test per threat-review rule V5-V12 (``docs/design/81-a2ui-threat-review.md``); each fails if
its rule is removed.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from mytutoros.platform.agent.a2ui import (
    CatalogUnavailable,
    Limits,
    SurfacePayload,
    default_catalog_path,
    load_catalog,
    rejection_counts,
    validate_surface,
)
from mytutoros.platform.agent.surfaces import stored_surface
from mytutoros.platform.agent.tools.a2ui_tools import TOOL_NAME, SurfaceRenderTool
from mytutoros.platform.agent.tools.builder import build_agent_tools

CHAT_TASK_TYPES = ("learner_chat", "home_chat")

#: The id the persistence layer mints for a turn. The model never supplies it.
SURFACE = "task-00000000-0000-0000-0000-000000000001-1"

#: A surface the real catalog accepts: a column holding a title, a caption and body text.
VALID = "\n".join(
    [
        '{"version":"1.0","createSurface":{"components":['
        '{"id":"root","component":"Column","children":["title","caption"]},'
        '{"id":"title","component":"Title","text":"Your week"},'
        '{"id":"caption","component":"Caption","text":"3 of 9 lessons"}]}}',
        '{"version":"1.0","updateComponents":{"components":['
        '{"id":"body","component":"Text","text":"Practice is up this week."}]}}',
        '{"version":"1.0","updateDataModel":{"path":"/caption","value":"x"}}',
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


#: V10 is the belt and braces behind the catalog's structural omission (doc 81): the
#: shipped catalog no longer lists these names, so the tests that prove the policy still
#: refuses them need a catalog edited to add them back, as doc 81's "future catalog edit"
#: describes. Using the shipped catalog here would only exercise `unknown_component`.
_FORM = {
    "type": "object",
    "properties": {"component": {"const": "Form"}},
    "required": ["component"],
}
_TEXT_FIELD = {
    "type": "object",
    "properties": {
        "component": {"const": "TextField"},
        "mask": {"type": "string"},
        "name": {"type": "string"},
    },
    "required": ["component"],
}
_BUTTON = {
    "type": "object",
    "properties": {"component": {"const": "Button"}, "copy": {"type": "string"}},
    "required": ["component"],
}


@pytest.fixture()
def collection_catalog(tmp_path: Path) -> Path:
    return _write(
        tmp_path / "collection-catalog.json",
        _catalog({"Form": _FORM, "TextField": _TEXT_FIELD, "Button": _BUTTON}),
    )


def _surface(components: str, surface_id: str | None = None) -> str:
    """A createSurface line; the server id is omitted unless a test supplies one."""
    body = {"version": "1.0", "createSurface": {"components": json.loads(f"[{components}]")}}
    if surface_id is not None:
        body["createSurface"]["surfaceId"] = surface_id
    return json.dumps(body)


def _component(kind: str, component_id: str = "a", **props: Any) -> str:
    body = {"id": component_id, "component": kind, **props}
    return json.dumps(body)


def _validate(payload: Any, **kwargs: Any):
    return validate_surface(payload, surface_id=SURFACE, **kwargs)


def _reject(payload: Any, **kwargs: Any):
    result = _validate(payload, **kwargs)
    assert not result.ok, "expected a rejection"
    assert result.payload is None
    return result.rejection


# -- C1: the catalog, its id and the payload -------------------------------------------


def test_a_valid_surface_is_accepted_and_keeps_its_operation_order():
    result = _validate(VALID)

    assert result.ok, result.rejection
    payload = result.payload
    assert isinstance(payload, SurfacePayload)
    assert payload.surface_id == SURFACE
    assert payload.catalog_id == load_catalog().catalog_id
    assert [list(operation)[1] for operation in payload.operations] == [
        "createSurface",
        "updateComponents",
        "updateDataModel",
    ]
    assert all(operation["version"] == "1.0" for operation in payload.operations)
    assert all(
        operation[next(iter(list(operation)[1:]))]["surfaceId"] == SURFACE
        for operation in payload.operations
    )
    assert [item["id"] for item in payload.components] == ["root", "title", "caption", "body"]


def test_the_payload_shape_is_the_one_a_stored_turn_replays():
    payload = _validate(VALID).payload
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
    assert shape["surfaceId"] == SURFACE
    assert isinstance(shape["catalogId"], str) and shape["catalogId"]
    assert all(isinstance(item, dict) for item in shape["operations"])
    assert all(isinstance(item, dict) for item in shape["components"])
    assert shape["operationCount"] == len(shape["operations"]) == 3
    assert shape["componentCount"] == len(shape["components"]) == 4
    encoded = "\n".join(
        json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in shape["operations"]
    )
    assert shape["byteCount"] == len(encoded.encode("utf-8"))


def test_the_catalog_id_is_read_from_the_file_and_a_declared_id_must_match_it(tmp_path):
    path = _write(tmp_path / "catalog.json", _catalog({"Text": _TEXT}, catalog_id="first/ui@1"))
    payload = _surface(_component("Text", text="hello"))

    first = _validate(payload, catalog_path=path)
    assert first.ok, first.rejection
    assert first.payload.catalog_id == "first/ui@1"

    # Pixel regenerates the export under a new id: the next call follows the file, without a
    # code change, and an operation still declaring the old id is refused against the new one.
    _write(path, _catalog({"Text": _TEXT}, catalog_id="second/ui@2"))
    second = _validate(payload, catalog_path=path)
    assert second.ok, second.rejection
    assert second.payload.catalog_id == "second/ui@2"

    stale = (
        '{"version":"1.0","createSurface":{"catalogId":"first/ui@1","components":['
        + (_component("Text", text="hello"))
        + "]}}"
    )
    rejection = _reject(stale, catalog_path=path)
    assert rejection.code == "catalog_mismatch"
    assert "second/ui@2" in rejection.message


# -- V5: the surface id is the server's --------------------------------------------------


def test_a_model_chosen_surface_id_is_replaced_by_the_server_id():
    payload = _surface(_component("Text", text="hi"), surface_id="week-dashboard")

    result = _validate(payload)

    assert result.ok, result.rejection
    assert result.payload.surface_id == SURFACE
    assert result.payload.operations[0]["createSurface"]["surfaceId"] == SURFACE
    assert "week-dashboard" not in json.dumps(result.payload.as_dict())


def test_a_payload_without_a_server_surface_id_is_refused():
    result = validate_surface(VALID)

    assert not result.ok
    assert result.rejection.code == "surface_refused"
    assert "server" in result.rejection.message


# -- V6: one URL policy ----------------------------------------------------------------


def _link(href: Any, text: str = "the source") -> str:
    return _surface(_component("Link", text=text, href=href))


def test_a_same_origin_link_is_allowed():
    result = _validate(_link("/learn/course-1"))

    assert result.ok, result.rejection


def test_an_external_link_needs_a_lesson_source_host():
    refusal = _reject(_link("https://example.org/paper"))
    assert refusal.code == "url_refused"
    assert "does not cite" in refusal.message

    allowed = _validate(_link("https://example.org/paper"), source_hosts=["example.org"])
    assert allowed.ok, allowed.rejection


@pytest.mark.parametrize(
    "href",
    [
        "http://example.org/",
        "mailto:learner@example.org",
        "javascript:alert(1)",
        "data:text/html,<b>x</b>",
        "//evil.example/",
        "/\t/evil.example/",
        "/../secret",
        "https://127.0.0.1/",
        "https://localhost/",
        "https://intranet/",
        "https://example.org:8443/",
        "https://user:pass@example.org/",
        "https://sub.example.org.evil.example/",
    ],
)
def test_urls_the_lesson_never_cites_or_that_hide_their_host_are_refused(href):
    # Every host any case could name is allowlisted, to prove the private-host and
    # visible-destination rules are not overridden by the source list.
    rejection = _reject(
        _link(href),
        source_hosts=["example.org", "127.0.0.1", "localhost", "intranet", "evil.example"],
    )

    assert rejection.code == "url_refused"


# -- V7: every string is scanned, not only href ----------------------------------------


@pytest.mark.parametrize(
    ("component", "text"),
    [
        ("Text", "read [this](https://evil.example/x)"),
        ("Caption", "see [the paper](https://evil.example/x)"),
        ("Blockquote", "[a quote](https://evil.example/x)"),
    ],
)
def test_a_markdown_link_in_text_is_scanned(component, text):
    rejection = _reject(
        _surface(_component(component, text=text)),
        source_hosts=["example.org"],
    )

    assert rejection.code == "url_refused"


def test_a_markdown_link_to_a_lesson_source_is_allowed():
    result = _validate(
        _surface(_component("Text", text="read [the paper](https://example.org/x)")),
        source_hosts=["example.org"],
    )

    assert result.ok, result.rejection


def test_a_bare_url_in_text_is_scanned():
    rejection = _reject(_surface(_component("Text", text="see https://evil.example/x")))

    assert rejection.code == "url_refused"


# -- V8: no bindings in URL or asset properties ----------------------------------------


def test_a_binding_in_a_url_property_is_refused():
    rejection = _reject(_link({"@path": "/source"}))

    assert rejection.code == "url_refused"
    assert "literal" in rejection.message


def test_an_image_must_be_an_asset_this_turn_may_render():
    external = _reject(_surface(_component("Image", url="https://example.org/x.png")))
    assert external.code == "url_refused"

    not_mine = _reject(
        _surface(_component("Image", url="/api/v1/assets/other/content")),
        asset_ids=["mine"],
    )
    assert not_mine.code == "url_refused"

    allowed = _validate(
        _surface(_component("Image", url="/api/v1/assets/a%201/content")),
        asset_ids=["a 1"],
    )
    assert allowed.ok, allowed.rejection


# -- V9: no markup ---------------------------------------------------------------------


def test_markup_in_any_string_is_refused():
    rejection = _reject(_surface(_component("Text", text="<b>hi</b>")))
    assert rejection.code == "markup"

    data = "\n".join(
        [
            _surface(_component("Text", text="hello")),
            '{"version":"1.0","updateDataModel":{"value":"<script>alert(1)</script>"}}',
        ]
    )
    assert _reject(data).code == "markup"


# -- V10: no collection ----------------------------------------------------------------


def test_a_form_is_refused(collection_catalog: Path):
    rejection = _reject(_surface(_component("Form")), catalog_path=collection_catalog)

    assert rejection.code == "collection"
    assert "Form" in rejection.message


@pytest.mark.parametrize(
    ("name", "props"),
    [
        ("TextField", {"mask": "password"}),
        ("TextField", {"name": "card-number"}),
        ("TextField", {"mask": "one-time-code"}),
        ("Button", {"copy": "your code"}),
    ],
)
def test_a_surface_may_not_collect_credentials_or_payment_details(
    name, props, collection_catalog: Path
):
    rejection = _reject(_surface(_component(name, **props)), catalog_path=collection_catalog)

    assert rejection.code == "collection"


# -- V11: read-only actions ------------------------------------------------------------


def test_only_button_and_followup_may_carry_an_action():
    rejection = _reject(
        _surface(_component("Box", onVisible={"event": {"name": "ask"}})),
    )

    assert rejection.code == "action_refused"
    assert "onVisible" in rejection.message


def test_an_action_must_be_the_read_only_enum():
    rejected_name = _reject(
        _surface(_component("Button", onClick={"event": {"name": "submit"}})),
    )
    assert rejected_name.code == "action_refused"

    rejected_call = _reject(
        _surface(
            _component("Button", onClick={"@call": "openUrl", "args": {"url": "https://x.example"}})
        ),
    )
    assert rejected_call.code == "action_refused"


def test_an_allowed_read_only_action_is_accepted():
    result = _validate(
        _surface(_component("Button", onClick={"event": {"name": "reveal_hint"}})),
    )

    assert result.ok, result.rejection


def test_open_lesson_needs_a_lesson_id_this_turn_resolved():
    payload = _surface(
        _component(
            "Button",
            onClick={"event": {"name": "open_lesson", "context": {"lesson_id": "lesson-1"}}},
        )
    )

    assert _reject(payload).code == "action_refused"

    allowed = _validate(payload, lesson_ids=["lesson-1"])
    assert allowed.ok, allowed.rejection


def test_the_openurl_function_is_refused():
    rejection = _reject(
        _surface(
            _component(
                "Text",
                text={"@call": "openUrl", "args": {"url": "https://example.org"}},
            )
        )
    )

    assert rejection.code == "action_refused"
    assert "openUrl" in rejection.message


def test_a_calc_expression_over_two_hundred_characters_is_refused():
    expression = "1+" * 120

    rejection = _reject(
        _surface(
            _component(
                "Text",
                text={"@call": "calc", "args": {"expression": expression}},
            )
        )
    )

    assert rejection.code == "out_of_bounds"
    assert "200" in rejection.message


# -- V12: fail closed, and count the reason --------------------------------------------


def test_one_bad_operation_drops_the_whole_surface():
    payload = "\n".join(
        [
            _surface(_component("Text", text="this would be fine")),
            '{"version":"1.0","updateComponents":{"components":['
            + _component("Textt", component_id="b", text="this is not")
            + "]}}",
        ]
    )

    result = _validate(payload)

    assert not result.ok
    assert result.payload is None
    assert result.rejection.code == "unknown_component"


def test_a_rejection_increments_the_reason_counter_without_its_content():
    before = rejection_counts().get("unknown_component", 0)
    secret = "a-learner-answer-42"

    _reject(_surface(_component("Textt", component_id="x", text=secret)))

    after = rejection_counts()
    assert after.get("unknown_component", 0) == before + 1
    assert secret not in json.dumps(after)


# -- component names, properties and types ---------------------------------------------


def test_an_unknown_component_is_rejected_with_its_name():
    rejection = _reject(_surface(_component("Textt", text="hello")))

    assert rejection.code == "unknown_component"
    assert "'Textt'" in rejection.message
    assert "Text" in rejection.message  # the closest names, so the model can fix it


def test_an_unknown_property_is_rejected_with_its_name():
    rejection = _reject(_surface(_component("Text", widht=4)))

    assert rejection.code == "unknown_property"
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
        '{"version":"1.0","updateComponents":{"components":['
        + _component("Text", text="hi")
        + "]}}"
    )

    assert rejection.code == "surface_not_created"


def test_one_payload_carries_one_surface():
    payload = "\n".join(
        [
            _surface(_component("Text", text="hi")),
            _surface(_component("Text", component_id="b", text="hello")),
        ]
    )

    assert _reject(payload).code == "duplicate_surface"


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
    rejection = _reject('{"version":"1.0","createSurface":{}}')

    assert rejection.code == "empty_surface"


def test_an_operation_this_tool_does_not_accept_is_rejected():
    rejection = _reject('{"version":"1.0","deleteSurface":{"surfaceId":"s"}}')

    assert rejection.code == "unsupported_operation"
    assert "deleteSurface" in rejection.message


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
            '{"version":"1.0","updateDataModel":{"value":{"a":1}}}',
        ]
    )

    assert _reject(payload, limits=limits).code == expected


def test_a_list_of_operation_objects_is_accepted_like_the_same_jsonl():
    operations = [json.loads(line) for line in VALID.splitlines()]

    result = _validate(operations)

    assert result.ok, result.rejection
    assert result.payload.as_dict() == _validate(VALID).payload.as_dict()


# -- the catalog is read, not copied ----------------------------------------------------


def test_the_catalog_is_read_at_call_time(tmp_path):
    path = _write(tmp_path / "catalog.json", _catalog({"Text": _TEXT, "Column": _COLUMN}))
    payload = _surface(_component("Text", text="hello"))

    assert _validate(payload, catalog_path=path).ok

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


def test_the_shipped_catalog_path_is_inside_the_package():
    """The API image copies only ``mytutoros/``; a ``docs/`` path would not exist there."""
    path = default_catalog_path()

    assert path.name == "a2ui-standard-catalog.json"
    assert path.parent.name == "agent"
    assert path.exists(), f"the catalog is not packaged at {path}"
    # No part of the path climbs back to the repository root; the package is self-contained.
    package_root = Path(__file__).resolve().parents[3] / "mytutoros"
    assert package_root in path.parents


def test_the_catalog_path_can_be_overridden(monkeypatch, tmp_path):
    target = tmp_path / "custom-catalog.json"
    monkeypatch.setenv("PLATFORM_A2UI_CATALOG_PATH", str(target))

    assert default_catalog_path() == target


def test_a_missing_packaged_catalog_is_unavailable_not_an_index_error(tmp_path):
    """A broken image must answer ``catalog_unavailable``, never raise while locating the file."""
    target = tmp_path / "absent.json"

    rejection = _reject(VALID, catalog_path=target)
    assert rejection.code == "catalog_unavailable"

    with pytest.raises(CatalogUnavailable):
        load_catalog(target)


# -- the tool and its flag ---------------------------------------------------------------


def _run(tool: SurfaceRenderTool, **kwargs: Any):
    return asyncio.run(tool.execute(**kwargs))


def test_the_tool_returns_the_payload_lin_builds_on():
    tool = SurfaceRenderTool(catalog_path=default_catalog_path(), surface_id=SURFACE)

    result = _run(tool, operations=VALID)

    assert result.success is True
    assert tool.last_payload is not None
    returned = json.loads(result.content)
    assert returned == tool.last_payload.as_dict()
    assert returned["surfaceId"] == SURFACE
    assert returned["operationCount"] == 3


def test_the_tool_refuses_a_surface_that_would_not_fit_its_stored_form():
    """Ticking success must mean the turn can store it, not only that the ops fit."""
    operations = _surface(_component("Text", text="x" * 16_100))
    accepted = validate_surface(operations, surface_id=SURFACE)
    assert accepted.ok and accepted.payload.byte_count < 16_384
    assert stored_surface(accepted.payload) is None, "the wrapper pushes it over the stored cap"

    tool = SurfaceRenderTool(catalog_path=default_catalog_path(), surface_id=SURFACE)
    result = _run(tool, operations=operations)

    assert result.success is False
    assert result.content.startswith("Surface rejected (payload_too_large)")
    assert tool.last_payload is None


def test_the_tool_reports_a_rejection_as_a_failed_result():
    tool = SurfaceRenderTool(catalog_path=default_catalog_path(), surface_id=SURFACE)

    result = _run(tool, operations=_surface(_component("Textt", text="hello")))

    assert result.success is False
    assert result.content.startswith("Surface rejected (unknown_component)")
    assert "Textt" in result.content
    assert tool.last_payload is None


def test_the_tool_refuses_a_surface_without_a_server_id():
    tool = SurfaceRenderTool(catalog_path=default_catalog_path())

    result = _run(tool, operations=VALID)

    assert result.success is False
    assert result.content.startswith("Surface rejected (surface_refused)")


def test_the_tool_is_absent_while_the_flag_is_off():
    for task_type in CHAT_TASK_TYPES:
        built = {
            tool.name for tool in build_agent_tools(task_type, context={"surface_id": SURFACE})
        }
        assert TOOL_NAME not in built, f"{task_type} mounted a tool nobody can render yet"


def test_the_tool_is_mounted_when_the_flag_is_on():
    for task_type in CHAT_TASK_TYPES:
        tools = build_agent_tools(task_type, context={"surface_id": SURFACE}, a2ui_enabled=True)
        mounted = [tool for tool in tools if tool.name == TOOL_NAME]
        assert len(mounted) == 1, f"{task_type} did not mount {TOOL_NAME}"
        assert isinstance(mounted[0], SurfaceRenderTool)
        assert mounted[0].surface_id == SURFACE
