"""A2UI 1.0 surfaces, validated against the catalog the renderer ships.

The renderer draws exactly what ``docs/contracts/a2ui-standard-catalog.json`` lists, so the
agent may only ask for a component or a parameter that file declares. This module is the
server-side gate: it parses the operations a model writes (one JSON object per line), checks
every one against the catalog **as it is on disk at call time**, and returns either the
validated surface or a named rejection. A rejection is a normal answer: the tool reports it,
the model fixes the surface or answers in prose, and the lesson path keeps working.

Why not ``jsonschema``: the exported catalog has no ``additionalProperties: false`` on its
components, so a generic validator would silently accept a parameter the renderer ignores; it
refers to a ``common_types.json`` that is not shipped, so the graph cannot be resolved from the
file; and its ``anyComponent`` oneOf would turn one unknown name into a wall of errors instead
of "unknown component 'Textt'". The subset checked here is small and named in the errors.

The validated payload is the contract a stored turn replays::

    {
      "version": "1.0",                      # str, A2UI protocol version
      "surfaceId": "week-dashboard",         # str, one surface per payload
      "catalogId": "copilotkit/standard@1",  # str, the shipped catalog this was checked against
      "operations": [ {...}, ... ],          # list[dict], the operations verbatim, version first
      "components": [ {...}, ... ],          # list[dict], final state, one entry per id
      "operationCount": 6,                   # int
      "componentCount": 13,                  # int
      "byteCount": 4210                      # int, UTF-8 bytes of the operations as JSONL
    }

What is deliberately rejected, because the catalog does not say and the budget cannot count it:
a child list that inlines component objects instead of naming ids (``ChildList`` is not
shipped); a ``DataBinding`` with keys beyond ``path``/``@path``; an ``Action`` that is neither a
function call nor ``{"event": {"name": ...}}``; and any ``common_types.json`` definition this
module does not know. Each is a fail-closed choice, never a silent pass.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from difflib import get_close_matches
import json
import os
from pathlib import Path
import re
import threading
from typing import Any

VERSION = "1.0"

#: The operations a surface may be built from, in the order they are usually written.
OPERATIONS = ("createSurface", "updateComponents", "updateDataModel")

#: A hard ceiling per turn. The numbers are the tool contract, not a tuning knob: a surface
#: bigger than this is a rendered page, and a page belongs in a lesson, not in a chat reply.
MAX_OPERATIONS = 24
MAX_COMPONENTS = 80
MAX_PAYLOAD_BYTES = 16_384
MAX_ID_CHARS = 64
MAX_DEPTH = 32

_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

#: ``common_types.json`` is referenced by the exported catalog but is not part of it. These are
#: the A2UI 1.0 definitions the catalog actually uses; any other name fails closed.
_COMMON_TYPES = frozenset(
    {
        "Action",
        "ChildList",
        "ComponentId",
        "DataBinding",
        "DynamicBoolean",
        "DynamicNumber",
        "DynamicString",
        "DynamicValue",
        "FunctionCall",
    }
)


class CatalogUnavailable(Exception):
    """The catalog file is missing, unreadable or not a catalog. The tool reports it."""


@dataclass(frozen=True)
class Catalog:
    catalog_id: str
    version: str
    components: Mapping[str, Mapping[str, Any]]
    functions: Mapping[str, Mapping[str, Any]]
    raw: Mapping[str, Any]


@dataclass(frozen=True)
class Limits:
    max_operations: int = MAX_OPERATIONS
    max_components: int = MAX_COMPONENTS
    max_bytes: int = MAX_PAYLOAD_BYTES


DEFAULT_LIMITS = Limits()


@dataclass(frozen=True)
class A2UIRejection:
    code: str
    message: str
    path: str = ""

    def __str__(self) -> str:
        return f"{self.message} ({self.path})" if self.path else self.message


@dataclass(frozen=True)
class SurfacePayload:
    surface_id: str
    catalog_id: str
    operations: tuple[dict[str, Any], ...]
    components: tuple[dict[str, Any], ...]
    byte_count: int
    version: str = VERSION

    def as_dict(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "surfaceId": self.surface_id,
            "catalogId": self.catalog_id,
            "operations": [dict(operation) for operation in self.operations],
            "components": [dict(component) for component in self.components],
            "operationCount": len(self.operations),
            "componentCount": len(self.components),
            "byteCount": self.byte_count,
        }


@dataclass(frozen=True)
class SurfaceValidation:
    payload: SurfacePayload | None = None
    rejection: A2UIRejection | None = None

    @property
    def ok(self) -> bool:
        return self.payload is not None


class _Reject(Exception):
    """Internal control flow: one rejected operation, converted to a result by the caller."""

    def __init__(self, code: str, message: str, path: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path


def default_catalog_path() -> Path:
    """The catalog Pixel exports into the repository, or a path an operator pointed at."""
    override = os.environ.get("PLATFORM_A2UI_CATALOG_PATH", "").strip()
    if override:
        return Path(override)
    return Path(__file__).resolve().parents[5] / "docs" / "contracts" / "a2ui-standard-catalog.json"


_CACHE: dict[str, tuple[int, int, Catalog]] = {}
_CACHE_LOCK = threading.Lock()


def load_catalog(path: Path | str | None = None) -> Catalog:
    """Read the catalog, reusing the last parse only while the file is byte-identical.

    Keyed on the resolved path, mtime and size, so a regenerated export is picked up by the
    next call without a restart and no copy of the contents ever lives in code.
    """
    target = Path(path) if path is not None else default_catalog_path()
    key = str(target.resolve())
    try:
        stat = target.stat()
    except OSError as error:
        raise CatalogUnavailable(f"no catalog at {target}") from error
    with _CACHE_LOCK:
        cached = _CACHE.get(key)
        if cached and cached[0] == stat.st_mtime_ns and cached[1] == stat.st_size:
            return cached[2]
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise CatalogUnavailable(f"the catalog at {target} is not readable JSON") from error
    components = raw.get("components") if isinstance(raw, dict) else None
    functions = raw.get("functions") if isinstance(raw, dict) else None
    if not isinstance(components, dict) or not components:
        raise CatalogUnavailable(f"the catalog at {target} lists no components")
    for name, schema in components.items():
        if not isinstance(schema, Mapping):
            raise CatalogUnavailable(f"the catalog's component {name!r} is not a schema")
    functions = functions if isinstance(functions, dict) else {}
    for name, schema in functions.items():
        if not isinstance(schema, Mapping):
            raise CatalogUnavailable(f"the catalog's function {name!r} is not a schema")
    catalog = Catalog(
        catalog_id=str(raw.get("catalogId") or ""),
        version=str(raw.get("protocolVersion") or ""),
        components=components,
        functions=functions,
        raw=raw,
    )
    with _CACHE_LOCK:
        _CACHE[key] = (stat.st_mtime_ns, stat.st_size, catalog)
    return catalog


def validate_surface(
    operations: Any,
    *,
    catalog_path: Path | str | None = None,
    limits: Limits = DEFAULT_LIMITS,
) -> SurfaceValidation:
    """Validate one surface's operations. Never raises for a bad payload."""
    try:
        catalog = load_catalog(catalog_path)
    except CatalogUnavailable as error:
        return SurfaceValidation(
            rejection=A2UIRejection("catalog_unavailable", str(error)),
        )
    try:
        payload = _Validator(catalog, limits).run(operations)
    except _Reject as rejection:
        return SurfaceValidation(
            rejection=A2UIRejection(rejection.code, rejection.message, rejection.path)
        )
    return SurfaceValidation(payload=payload)


def _lines(operations: Any) -> list[tuple[int, str]]:
    """The payload as (line number, text), from JSONL text or a list of operation objects."""
    if isinstance(operations, str):
        rows = [
            (number, line.strip())
            for number, line in enumerate(operations.splitlines(), 1)
            if line.strip()
        ]
        return rows
    if isinstance(operations, (list, tuple)):
        rows = []
        for index, item in enumerate(operations, 1):
            if not isinstance(item, Mapping):
                raise _Reject(
                    "malformed_operation",
                    "each operation must be a JSON object",
                    f"operations[{index - 1}]",
                )
            text = json.dumps(dict(item), ensure_ascii=False, separators=(",", ":"))
            rows.append((index, text))
        return rows
    raise _Reject(
        "malformed_payload",
        "operations must be JSONL text or a list of operation objects",
    )


def _same_json(left: Any, right: Any) -> bool:
    """Equality that keeps true, 1 and 1.0 apart, unlike ``==``."""
    return isinstance(left, bool) == isinstance(right, bool) and left == right


def _json_type(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, Mapping):
        return "object"
    if isinstance(value, (list, tuple)):
        return "array"
    return type(value).__name__


def _type_ok(value: Any, declared: Any) -> bool:
    names = [declared] if isinstance(declared, str) else list(declared or ())
    kind = _json_type(value)
    for name in names:
        if name == kind:
            return True
        if name == "integer" and kind == "number" and float(value).is_integer():
            return True
    return False


def _types_label(declared: Any) -> str:
    names = [declared] if isinstance(declared, str) else list(declared or ())
    return " or ".join(str(name) for name in names)


def _branch_label(schema: Any) -> str:
    """A short phrase for one ``anyOf`` branch, used when every branch fails."""
    if not isinstance(schema, Mapping) or not schema:
        return "any value"
    ref = schema.get("$ref")
    if isinstance(ref, str):
        if ref.startswith("common_types.json#/$defs/"):
            name = ref.rsplit("/", 1)[-1]
            return {
                "Action": "an action",
                "ChildList": "component ids",
                "ComponentId": "a component id",
                "DataBinding": "a data binding",
                "DynamicBoolean": "a boolean",
                "DynamicNumber": "a number",
                "DynamicString": "a string",
                "DynamicValue": "a value",
                "FunctionCall": "a function call",
            }.get(name, "a value")
        if ref.startswith("#/components/"):
            return f"a {ref.rsplit('/', 1)[-1]} component"
        if ref.startswith("#/functions/"):
            return f"the {ref.rsplit('/', 1)[-1]} function"
        return "a value"
    if "const" in schema:
        return repr(schema["const"])
    if "enum" in schema:
        return "one of " + ", ".join(repr(item) for item in schema["enum"])
    if "anyOf" in schema:
        parts = []
        for branch in schema["anyOf"]:
            label = _branch_label(branch)
            if label not in parts:
                parts.append(label)
        return " or ".join(parts) or "any value"
    if "type" in schema:
        return _types_label(schema["type"])
    return "a value"


def _closest(name: str, known: Any) -> str:
    matches = get_close_matches(name, sorted(known), n=3, cutoff=0.5)
    return f"; did you mean {', '.join(matches)}?" if matches else ""


class _Validator:
    """One payload's checks. State is the surface being built, discarded on any rejection."""

    def __init__(self, catalog: Catalog, limits: Limits) -> None:
        self.catalog = catalog
        self.limits = limits
        self._surface_id: str | None = None
        self._components: dict[str, dict[str, Any]] = {}

    def run(self, operations: Any) -> SurfacePayload:
        rows = _lines(operations)
        if not rows:
            raise _Reject(
                "empty_payload",
                "no operations; the first line must be createSurface",
            )
        if len(rows) > self.limits.max_operations:
            raise _Reject(
                "too_many_operations",
                f"{len(rows)} operations exceed the limit of {self.limits.max_operations}",
            )
        size = 0
        validated: list[dict[str, Any]] = []
        for number, text in rows:
            size += len(text.encode("utf-8")) + 1
            if size > self.limits.max_bytes:
                raise _Reject(
                    "payload_too_large",
                    f"the payload exceeds {self.limits.max_bytes} bytes",
                    f"operations[{number - 1}]",
                )
            try:
                value = json.loads(text)
            except ValueError as error:
                raise _Reject("malformed_json", f"not JSON: {error}", f"line {number}") from error
            if not isinstance(value, dict):
                raise _Reject(
                    "malformed_operation",
                    "each line must be one JSON object",
                    f"line {number}",
                )
            validated.append(self._operation(value, number))
        if self._surface_id is None:
            raise _Reject(
                "surface_not_created",
                "createSurface must be the first operation",
            )
        if not self._components:
            raise _Reject(
                "empty_surface",
                "the surface has no components; add them to createSurface or updateComponents",
            )
        canonical = [
            json.dumps(operation, ensure_ascii=False, separators=(",", ":"))
            for operation in validated
        ]
        byte_count = len("\n".join(canonical).encode("utf-8"))
        if byte_count > self.limits.max_bytes:
            raise _Reject(
                "payload_too_large",
                f"the payload exceeds {self.limits.max_bytes} bytes",
            )
        return SurfacePayload(
            surface_id=self._surface_id,
            catalog_id=self.catalog.catalog_id,
            operations=tuple(validated),
            components=tuple(self._components.values()),
            byte_count=byte_count,
        )

    # -- operations ---------------------------------------------------------------------

    def _operation(self, value: dict[str, Any], number: int) -> dict[str, Any]:
        path = f"operations[{number - 1}]"
        if value.get("version", VERSION) != VERSION:
            raise _Reject(
                "unsupported_version",
                f"version must be {VERSION!r}",
                f"{path}.version",
            )
        names = [name for name in OPERATIONS if name in value]
        extra = sorted(set(value) - set(OPERATIONS) - {"version"})
        if extra:
            raise _Reject(
                "unsupported_operation",
                f"{extra[0]!r} is not an operation this tool accepts; use " + ", ".join(OPERATIONS),
                f"{path}.{extra[0]}",
            )
        if len(names) != 1:
            raise _Reject(
                "malformed_operation",
                "a line must hold exactly one of " + ", ".join(OPERATIONS),
                path,
            )
        name = names[0]
        body = value[name]
        if not isinstance(body, dict):
            raise _Reject("malformed_operation", f"{name} must be an object", f"{path}.{name}")
        handlers = {
            "createSurface": self._createSurface,
            "updateComponents": self._updateComponents,
            "updateDataModel": self._updateDataModel,
        }
        handlers[name](body, f"{path}.{name}")
        return {"version": VERSION, name: body}

    def _createSurface(self, body: dict[str, Any], path: str) -> None:
        unknown = sorted(set(body) - {"surfaceId", "components", "catalogId"})
        if unknown:
            raise _Reject(
                "unknown_parameter",
                f"createSurface has no parameter {unknown[0]!r}; it accepts surfaceId, "
                "components, catalogId",
                f"{path}.{unknown[0]}",
            )
        if self._surface_id is not None:
            raise _Reject(
                "duplicate_surface",
                "one payload carries exactly one surface",
                f"{path}.surfaceId",
            )
        surface_id = body.get("surfaceId")
        if not isinstance(surface_id, str) or not _ID.match(surface_id):
            raise _Reject(
                "invalid_parameter",
                "surfaceId must be letters, digits, '_' or '-' and start with a letter or digit",
                f"{path}.surfaceId",
            )
        if len(surface_id) > MAX_ID_CHARS:
            raise _Reject(
                "invalid_parameter",
                f"surfaceId must be at most {MAX_ID_CHARS} characters",
                f"{path}.surfaceId",
            )
        catalog_id = body.get("catalogId")
        if catalog_id is not None and catalog_id != self.catalog.catalog_id:
            raise _Reject(
                "catalog_mismatch",
                f"catalogId must be {self.catalog.catalog_id!r}",
                f"{path}.catalogId",
            )
        self._surface_id = surface_id
        if "components" in body:
            self._component_list(body["components"], f"{path}.components")

    def _updateComponents(self, body: dict[str, Any], path: str) -> None:
        unknown = sorted(set(body) - {"surfaceId", "components"})
        if unknown:
            raise _Reject(
                "unknown_parameter",
                f"updateComponents has no parameter {unknown[0]!r}; it accepts surfaceId, "
                "components",
                f"{path}.{unknown[0]}",
            )
        self._surface(body, path)
        if "components" not in body:
            raise _Reject(
                "missing_parameter",
                "updateComponents needs components",
                f"{path}.components",
            )
        self._component_list(body["components"], f"{path}.components")

    def _updateDataModel(self, body: dict[str, Any], path: str) -> None:
        unknown = sorted(set(body) - {"surfaceId", "path", "value"})
        if unknown:
            raise _Reject(
                "unknown_parameter",
                f"updateDataModel has no parameter {unknown[0]!r}; it accepts surfaceId, "
                "path, value",
                f"{path}.{unknown[0]}",
            )
        self._surface(body, path)
        if "value" not in body:
            raise _Reject("missing_parameter", "updateDataModel needs value", f"{path}.value")
        pointer = body.get("path")
        if pointer is not None and (not isinstance(pointer, str) or not pointer.startswith("/")):
            raise _Reject(
                "invalid_parameter",
                "path must be a JSON pointer that starts with '/'",
                f"{path}.path",
            )

    def _surface(self, body: dict[str, Any], path: str) -> None:
        if self._surface_id is None:
            raise _Reject(
                "surface_not_created",
                "createSurface must be the first operation",
                f"{path}.surfaceId",
            )
        surface_id = body.get("surfaceId")
        if not isinstance(surface_id, str) or not surface_id:
            raise _Reject(
                "missing_parameter",
                "surfaceId is required",
                f"{path}.surfaceId",
            )
        if surface_id != self._surface_id:
            raise _Reject(
                "surface_mismatch",
                f"every operation in this payload addresses {self._surface_id!r}",
                f"{path}.surfaceId",
            )

    # -- components ---------------------------------------------------------------------

    def _component_list(self, value: Any, path: str) -> None:
        if not isinstance(value, list) or not value:
            raise _Reject(
                "invalid_parameter",
                "components must be a non-empty array",
                path,
            )
        seen: set[str] = set()
        for index, item in enumerate(value):
            component = self._component(item, f"{path}[{index}]")
            component_id = component["id"]
            if component_id in seen:
                raise _Reject(
                    "duplicate_component_id",
                    f"component id {component_id!r} appears twice in one operation",
                    f"{path}[{index}].id",
                )
            seen.add(component_id)
            if component_id not in self._components:
                if len(self._components) >= self.limits.max_components:
                    raise _Reject(
                        "too_many_components",
                        f"the surface already has {self.limits.max_components} components",
                        f"{path}[{index}]",
                    )
            self._components[component_id] = component

    def _component(self, value: Any, path: str) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise _Reject("invalid_parameter", "a component must be an object", path)
        name = value.get("component")
        if not isinstance(name, str) or not name:
            raise _Reject(
                "missing_parameter",
                "a component needs its component name",
                f"{path}.component",
            )
        schema = self.catalog.components.get(name)
        if schema is None:
            raise _Reject(
                "unknown_component",
                f"unknown component {name!r} in catalog {self.catalog.catalog_id!r}"
                + _closest(name, self.catalog.components),
                f"{path}.component",
            )
        self._component_props(value, name, schema, path, require_id=True)
        return value

    def _component_props(
        self,
        value: Mapping[str, Any],
        name: str,
        schema: Mapping[str, Any],
        path: str,
        *,
        require_id: bool,
    ) -> None:
        properties = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
        unknown = sorted(set(value) - set(properties) - {"id", "component"})
        if unknown:
            allowed = ", ".join(sorted(set(properties) | {"id", "component"}))
            raise _Reject(
                "unknown_parameter",
                f"{name} has no parameter {unknown[0]!r}; it accepts {allowed}",
                f"{path}.{unknown[0]}",
            )
        if require_id:
            component_id = value.get("id")
            if not isinstance(component_id, str) or not _ID.match(component_id):
                raise _Reject(
                    "invalid_parameter",
                    "every component needs an id of letters, digits, '_' or '-'",
                    f"{path}.id",
                )
            if len(component_id) > MAX_ID_CHARS:
                raise _Reject(
                    "invalid_parameter",
                    f"component id must be at most {MAX_ID_CHARS} characters",
                    f"{path}.id",
                )
        elif "id" in value and not isinstance(value["id"], str):
            raise _Reject("invalid_parameter", "id must be a string", f"{path}.id")
        missing = [
            key for key in schema.get("required") or () if key != "component" and key not in value
        ]
        if missing:
            raise _Reject(
                "missing_parameter",
                f"{name} needs {', '.join(missing)}",
                f"{path}.{missing[0]}",
            )
        for key, item in value.items():
            if key in {"id", "component"}:
                continue
            self._check(item, properties[key], f"{path}.{key}")

    # -- values -------------------------------------------------------------------------

    def _check(self, value: Any, schema: Any, path: str, depth: int = 0) -> None:
        if depth > MAX_DEPTH:
            raise _Reject(
                "catalog_invalid",
                "the catalog nests values deeper than this server checks",
                path,
            )
        if not isinstance(schema, Mapping) or not schema:
            return
        if "$ref" in schema:
            self._ref(value, schema["$ref"], path, depth + 1)
            return
        if "anyOf" in schema:
            failures = []
            for branch in schema["anyOf"]:
                try:
                    self._check(value, branch, path, depth + 1)
                    return
                except _Reject as rejection:
                    failures.append(rejection)
            specific = [
                item
                for item in failures
                if item.code
                in {"unknown_function", "catalog_invalid", "unsupported_inline_component"}
            ]
            if specific:
                raise specific[0]
            labels = []
            for branch in schema["anyOf"]:
                label = _branch_label(branch)
                if label not in labels:
                    labels.append(label)
            raise _Reject(
                "invalid_parameter",
                "must be " + ", ".join(labels) + f"; got {_json_type(value)}",
                path,
            )
        if "oneOf" in schema:
            matched = 0
            for branch in schema["oneOf"]:
                try:
                    self._check(value, branch, path, depth + 1)
                    matched += 1
                except _Reject:
                    continue
            if matched != 1:
                raise _Reject(
                    "invalid_parameter",
                    f"must match exactly one schema; matched {matched}",
                    path,
                )
            return
        if "const" in schema:
            if not _same_json(value, schema["const"]):
                raise _Reject(
                    "invalid_parameter",
                    f"must be {schema['const']!r}",
                    path,
                )
            return
        if "enum" in schema:
            if not any(_same_json(value, item) for item in schema["enum"]):
                options = ", ".join(repr(item) for item in schema["enum"])
                raise _Reject(
                    "invalid_parameter",
                    f"must be one of {options}",
                    path,
                )
            return
        if "type" in schema and not _type_ok(value, schema["type"]):
            raise _Reject(
                "invalid_parameter",
                f"must be {_types_label(schema['type'])}; got {_json_type(value)}",
                path,
            )
        if isinstance(value, str):
            if "minLength" in schema and len(value) < schema["minLength"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must be at least {schema['minLength']} characters",
                    path,
                )
            if "maxLength" in schema and len(value) > schema["maxLength"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must be at most {schema['maxLength']} characters",
                    path,
                )
            pattern = schema.get("pattern")
            if isinstance(pattern, str):
                try:
                    matched = re.search(pattern, value) is not None
                except re.error as error:
                    raise _Reject(
                        "catalog_invalid",
                        f"the catalog holds an invalid pattern: {error}",
                        path,
                    ) from error
                if not matched:
                    raise _Reject(
                        "invalid_parameter",
                        f"must match {pattern!r}",
                        path,
                    )
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            if "minimum" in schema and value < schema["minimum"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must be at least {schema['minimum']}",
                    path,
                )
            if "maximum" in schema and value > schema["maximum"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must be at most {schema['maximum']}",
                    path,
                )
        if isinstance(value, list):
            if "minItems" in schema and len(value) < schema["minItems"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must have at least {schema['minItems']} items",
                    path,
                )
            if "maxItems" in schema and len(value) > schema["maxItems"]:
                raise _Reject(
                    "invalid_parameter",
                    f"must have at most {schema['maxItems']} items",
                    path,
                )
            if isinstance(schema.get("items"), Mapping):
                for index, item in enumerate(value):
                    self._check(item, schema["items"], f"{path}[{index}]", depth + 1)
            return
        if isinstance(value, Mapping):
            properties = schema.get("properties")
            if not isinstance(properties, Mapping):
                self._check_additional(value, schema, path, depth)
                return
            for key in schema.get("required") or ():
                if key not in value:
                    raise _Reject(
                        "missing_parameter",
                        f"needs {key!r}",
                        f"{path}.{key}",
                    )
            extra = sorted(set(value) - set(properties))
            if extra:
                additional = schema.get("additionalProperties", True)
                if additional is False:
                    raise _Reject(
                        "unknown_parameter",
                        f"has no parameter {extra[0]!r}",
                        f"{path}.{extra[0]}",
                    )
                if isinstance(additional, Mapping):
                    for key in extra:
                        self._check(value[key], additional, f"{path}.{key}", depth + 1)
            for key, item in value.items():
                if key in properties:
                    self._check(item, properties[key], f"{path}.{key}", depth + 1)
            return
        if isinstance(schema.get("properties"), Mapping):
            raise _Reject(
                "invalid_parameter",
                f"must be an object; got {_json_type(value)}",
                path,
            )

    def _check_additional(
        self, value: Mapping[str, Any], schema: Mapping[str, Any], path: str, depth: int
    ) -> None:
        additional = schema.get("additionalProperties")
        if isinstance(additional, Mapping):
            for key, item in value.items():
                self._check(item, additional, f"{path}.{key}", depth + 1)
        elif additional is False and value:
            raise _Reject(
                "unknown_parameter",
                f"has no parameter {sorted(value)[0]!r}",
                path,
            )

    def _ref(self, value: Any, ref: Any, path: str, depth: int) -> None:
        if not isinstance(ref, str):
            raise _Reject("catalog_invalid", "the catalog holds a non-string $ref", path)
        if ref.startswith("#/components/"):
            name = ref[len("#/components/") :]
            schema = self.catalog.components.get(name)
            if schema is None:
                raise _Reject(
                    "catalog_invalid",
                    f"the catalog references component {name!r} but does not define it",
                    path,
                )
            if not isinstance(value, Mapping) or value.get("component") != name:
                raise _Reject(
                    "invalid_parameter",
                    f"must be a {name} component object",
                    path,
                )
            self._component_props(value, name, schema, path, require_id=False)
            return
        if ref.startswith("#/functions/"):
            name = ref[len("#/functions/") :]
            if name not in self.catalog.functions:
                raise _Reject(
                    "catalog_invalid",
                    f"the catalog references function {name!r} but does not define it",
                    path,
                )
            self._function_call(value, path, expected=name, depth=depth + 1)
            return
        if ref.startswith("common_types.json#/$defs/"):
            self._common(value, ref.rsplit("/", 1)[-1], path, depth)
            return
        if ref.startswith("#/$defs/"):
            name = ref[len("#/$defs/") :]
            if name == "anyComponent":
                if not isinstance(value, Mapping) or not isinstance(value.get("component"), str):
                    raise _Reject(
                        "invalid_parameter",
                        "must be a component object",
                        path,
                    )
                self._component(value, path)
                return
            if name == "anyFunction":
                self._function_call(value, path, depth=depth + 1)
                return
            definitions = self.catalog.raw.get("$defs")
            schema = definitions.get(name) if isinstance(definitions, Mapping) else None
            if not isinstance(schema, Mapping):
                raise _Reject(
                    "catalog_invalid",
                    f"the catalog references definition {name!r} but does not define it",
                    path,
                )
            self._check(value, schema, path, depth + 1)
            return
        raise _Reject(
            "catalog_invalid",
            f"the catalog uses a reference this server cannot resolve: {ref}",
            path,
        )

    def _common(self, value: Any, name: str, path: str, depth: int) -> None:
        if name not in _COMMON_TYPES:
            raise _Reject(
                "catalog_invalid",
                f"common type {name!r} is not one this server can check",
                path,
            )
        if name == "ComponentId":
            if not isinstance(value, str) or not value:
                raise _Reject("invalid_parameter", "must be a component id", path)
            return
        if name == "ChildList":
            self._child_list(value, path)
            return
        if name == "DataBinding":
            self._binding(value, path)
            return
        if name == "FunctionCall":
            self._function_call(value, path, depth=depth + 1)
            return
        if name == "Action":
            self._action(value, path, depth)
            return
        expected = {
            "DynamicBoolean": "boolean",
            "DynamicNumber": "number",
            "DynamicString": "string",
            "DynamicValue": "value",
        }[name]
        if expected == "boolean" and isinstance(value, bool):
            return
        if expected == "number" and isinstance(value, (int, float)) and not isinstance(value, bool):
            return
        if expected == "string" and isinstance(value, str):
            return
        if expected == "value" and _json_type(value) in {
            "string",
            "number",
            "boolean",
            "null",
        }:
            return
        if isinstance(value, Mapping) and ("path" in value or "@path" in value):
            self._binding(value, path)
            return
        if isinstance(value, Mapping) and "@call" in value:
            self._function_call(value, path, depth=depth + 1)
            return
        label = {
            "DynamicBoolean": "a boolean",
            "DynamicNumber": "a number",
            "DynamicString": "a string",
            "DynamicValue": "a value",
        }[name]
        raise _Reject(
            "invalid_parameter",
            f"must be {label}, a data binding or a function call; got {_json_type(value)}",
            path,
        )

    def _child_list(self, value: Any, path: str) -> None:
        if isinstance(value, str) and value:
            return
        if isinstance(value, list):
            if not value:
                return
            if all(isinstance(item, str) and item for item in value):
                return
            if any(isinstance(item, Mapping) for item in value):
                raise _Reject(
                    "unsupported_inline_component",
                    "children must be component ids, not inline component objects",
                    path,
                )
        raise _Reject(
            "invalid_parameter",
            "must be a component id or a list of component ids",
            path,
        )

    def _binding(self, value: Any, path: str) -> None:
        if not isinstance(value, Mapping):
            raise _Reject(
                "invalid_parameter",
                "a data binding must be an object",
                path,
            )
        pointer = value.get("path", value.get("@path"))
        if set(value) not in ({"path"}, {"@path"}):
            raise _Reject(
                "unknown_parameter",
                "a data binding holds only path (or @path)",
                path,
            )
        if not isinstance(pointer, str) or not pointer.startswith("/"):
            raise _Reject(
                "invalid_parameter",
                "a data binding path must start with '/'",
                path,
            )

    def _action(self, value: Any, path: str, depth: int) -> None:
        if isinstance(value, Mapping) and "@call" in value:
            self._function_call(value, path, depth=depth + 1)
            return
        if isinstance(value, Mapping) and set(value) == {"event"}:
            event = value["event"]
            if not isinstance(event, Mapping):
                raise _Reject("invalid_parameter", "event must be an object", f"{path}.event")
            extra = sorted(set(event) - {"name", "context"})
            if extra:
                raise _Reject(
                    "unknown_parameter",
                    f"event has no parameter {extra[0]!r}; it accepts name, context",
                    f"{path}.event.{extra[0]}",
                )
            if not isinstance(event.get("name"), str) or not event["name"]:
                raise _Reject(
                    "missing_parameter",
                    "event needs a name",
                    f"{path}.event.name",
                )
            if "context" in event and not isinstance(event["context"], Mapping):
                raise _Reject(
                    "invalid_parameter",
                    "event context must be an object",
                    f"{path}.event.context",
                )
            return
        raise _Reject(
            "invalid_parameter",
            'an action must be a function call or {"event": {"name": ...}}',
            path,
        )

    def _function_call(
        self,
        value: Any,
        path: str,
        *,
        expected: str | None = None,
        depth: int = 0,
    ) -> None:
        if not isinstance(value, Mapping):
            raise _Reject(
                "invalid_parameter",
                "a function call must be an object with @call and args",
                path,
            )
        call = value.get("@call")
        if not isinstance(call, str) or not call:
            raise _Reject("missing_parameter", "a function call needs @call", f"{path}.@call")
        if expected is not None and call != expected:
            raise _Reject(
                "unknown_function",
                f"must call {expected!r}",
                f"{path}.@call",
            )
        schema = self.catalog.functions.get(call)
        if schema is None:
            known = ", ".join(sorted(self.catalog.functions))
            raise _Reject(
                "unknown_function",
                f"unknown function {call!r}; the catalog has {known}"
                + _closest(call, self.catalog.functions),
                f"{path}.@call",
            )
        extra = sorted(set(value) - {"@call", "args"})
        if extra:
            raise _Reject(
                "unknown_parameter",
                f"a function call has no parameter {extra[0]!r}; it accepts @call, args",
                f"{path}.{extra[0]}",
            )
        if "args" not in value:
            raise _Reject("missing_parameter", f"{call} needs args", f"{path}.args")
        self._check(value, schema, path, depth + 1)


__all__ = [
    "A2UIRejection",
    "Catalog",
    "CatalogUnavailable",
    "DEFAULT_LIMITS",
    "Limits",
    "OPERATIONS",
    "SurfacePayload",
    "SurfaceValidation",
    "VERSION",
    "default_catalog_path",
    "load_catalog",
    "validate_surface",
]
