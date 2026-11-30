"""A2UI 1.0 surfaces, validated against the catalog the renderer ships.

The renderer draws exactly what the packaged catalog
(``mytutoros/platform/agent/a2ui-standard-catalog.json``, also exported to
``docs/contracts/a2ui-standard-catalog.json``) lists, so the agent may only ask for a component
or a parameter that file declares. This module is the server-side gate: it parses the
operations a model writes (one JSON object per line), checks
every one against the catalog **as it is on disk at call time**, applies the read-only policy
from the threat review (``docs/design/81-a2ui-threat-review.md``, V5-V12), and returns either
the validated surface or a named rejection. A rejection is a normal answer: the tool reports
it, the model fixes the surface or answers in prose, and the lesson path keeps working.

Why not ``jsonschema``: the exported catalog has no ``additionalProperties: false`` on its
components, so a generic validator would silently accept a parameter the renderer ignores; it
refers to a ``common_types.json`` that is not shipped, so the graph cannot be resolved from the
file; and its ``anyComponent`` oneOf would turn one unknown name into a wall of errors instead
of "unknown component 'Textt'". The subset checked here is small and named in the errors.

The validated payload is the contract a stored turn replays::

    {
      "version": "1.0",                      # str, A2UI protocol version
      "surfaceId": "task-<uuid>-1",          # str, minted by the server, never by the model
      "catalogId": "<the catalog file's id>",# str, read from the file that was checked
      "operations": [ {...}, ... ],          # list[dict], the operations, server id filled in
      "components": [ {...}, ... ],          # list[dict], final state, one entry per id
      "operationCount": 6,                   # int
      "componentCount": 13,                  # int
      "byteCount": 4210                      # int, UTF-8 bytes of the operations as JSONL
    }

The turn stores only ``version``, ``surfaceId``, ``catalogId`` and ``operations`` (see
:mod:`mytutoros.platform.agent.surfaces`): the component list is derivable by applying the
operations, so storing it too would be a second copy of the same surface.

Every call needs the turn's server-side facts, because a surface may not invent them:

* ``surface_id`` - minted by the caller's persistence layer (V5). The validator never mints one
  and overwrites whatever the model wrote; without it every payload is refused.
* ``source_hosts`` - the hosts of this turn's own citations and assets (V6). Empty means no
  external link at all.
* ``asset_ids`` - assets this actor may render (V8). Empty means no image at all.
* ``lesson_ids`` - lessons this actor may open from a surface action (V11).

What is deliberately narrower than the protocol, because the shipped catalog does not say and
the budget cannot count it: a child list must name component ids (no inline components), a
``DataBinding`` is exactly ``{"path"}``/``{"@path"}``, the nine ``common_types.json``
definitions the catalog references but does not ship are checked here (any other name fails
closed), and ``deleteSurface`` is not accepted. Each is a fail-closed choice, never a silent
pass. A dropped surface increments one counter keyed by the reason, never by its content (V12).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from difflib import get_close_matches
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import threading
from typing import Any
from urllib.parse import unquote, urlsplit

VERSION = "1.0"

#: The operations a surface may be built from, in the order they are usually written.
OPERATIONS = ("createSurface", "updateComponents", "updateDataModel")

#: Hard ceilings per turn, stricter than V3's (50 / 200 / 16 KB): a surface bigger than this is
#: a rendered page, and a page belongs in a lesson, not in a chat reply.
MAX_OPERATIONS = 24
MAX_COMPONENTS = 80
MAX_PAYLOAD_BYTES = 16_384
MAX_ID_CHARS = 64
MAX_CHILDREN = 50
MAX_ACTION_ARGS = 10
MAX_EXPRESSION_CHARS = 200
MAX_DEPTH = 32

_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
_CONTROL = re.compile(r"[\u0000-\u001f\u007f\\]")
_MARKDOWN_TARGET = re.compile(r"\]\(\s*([^)\s]+)")
_SCHEME_URL = re.compile(r"([a-zA-Z][a-zA-Z0-9+.\-]*://[^\s)\]\"'<>]+)")
_ASSET_PATH = re.compile(r"^/api/v1/assets/([^/]+)/content$")

#: V10: a property whose *value* is one of these words is collecting a credential or a payment
#: detail, whatever the component claims to be.
_CREDENTIAL_PROPERTIES = frozenset({"submit", "mask", "type", "autocomplete", "name"})
_CREDENTIAL_WORDS = re.compile(
    r"(password|passcode|otp|one[-_ ]?time|card|cvc|cvv|iban|account|routing|ssn)",
    re.IGNORECASE,
)

#: V11: only these two component/property pairs may carry an action, and the action is an enum.
_ACTION_PROPERTIES = frozenset(
    {"onclick", "onvisible", "onsubmit", "onoverlayclick", "onaction", "onfollowup"}
)
_ALLOWED_ACTIONS = frozenset({("Button", "onclick"), ("FollowUp", "onfollowup")})
_ACTION_NAMES = frozenset({"ask", "open_lesson", "reveal_hint"})
_LENGTH_CAPPED_FUNCTIONS = frozenset({"calc", "series", "formatString"})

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


logger = logging.getLogger(__name__)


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
    #: The canonical hosts this turn allowed, ``frozenset``-ordered. The stored surface keeps
    #: them so a read can re-run V6 against the write-time policy instead of the row's own URLs.
    source_hosts: tuple[str, ...] = ()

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


#: V12: one counter per drop reason, and never the content that caused it.
_REJECTIONS: Counter[str] = Counter()
_REJECTIONS_LOCK = threading.Lock()


def rejection_counts() -> dict[str, int]:
    """Dropped surfaces by reason, for the turn's telemetry. No op text, no learner text."""
    with _REJECTIONS_LOCK:
        return dict(_REJECTIONS)


def _record(rejection: A2UIRejection) -> A2UIRejection:
    with _REJECTIONS_LOCK:
        _REJECTIONS[rejection.code] += 1
    # The reason only: no op text, no learner text, no ids.
    logger.warning("A2UI surface dropped: %s", rejection.code)
    return rejection


#: The catalog ships inside the package: the API image copies only ``mytutoros/``
#: (``deploy/Dockerfile.api``), so a path under ``docs/`` would not exist at runtime. The
#: exporter (``web/scripts/export-a2ui-catalog.mjs``) writes this copy and the docs contract.
CATALOG_FILE = Path(__file__).resolve().parent / "a2ui-standard-catalog.json"


def default_catalog_path() -> Path:
    """The packaged catalog, or the path an operator pointed at."""
    override = os.environ.get("PLATFORM_A2UI_CATALOG_PATH", "").strip()
    return Path(override) if override else CATALOG_FILE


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
    surface_id: str | None = None,
    source_hosts: Iterable[str] = (),
    asset_ids: Iterable[str] = (),
    lesson_ids: Iterable[str] = (),
) -> SurfaceValidation:
    """Validate one surface's operations. Never raises for a bad payload.

    ``surface_id`` is the id the server minted for this turn (V5); the validator refuses
    without it and never invents one. The other three are the turn's server-built allowlists.
    """
    try:
        catalog = load_catalog(catalog_path)
    except CatalogUnavailable as error:
        return SurfaceValidation(
            rejection=_record(A2UIRejection("catalog_unavailable", str(error))),
        )
    if not surface_id or not _ID.match(surface_id) or len(surface_id) > MAX_ID_CHARS:
        return SurfaceValidation(
            rejection=_record(
                A2UIRejection(
                    "surface_refused",
                    "the surface id must be minted by the server for this turn",
                )
            )
        )
    try:
        payload = _Validator(
            catalog,
            limits,
            surface_id=surface_id,
            source_hosts=source_hosts,
            asset_ids=asset_ids,
            lesson_ids=lesson_ids,
        ).run(operations)
    except _Reject as rejection:
        return SurfaceValidation(
            rejection=_record(A2UIRejection(rejection.code, rejection.message, rejection.path))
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


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, Mapping):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _strings(item)


def _hosts(values: Iterable[str]) -> frozenset[str]:
    return frozenset(
        str(value).strip().lower().rstrip(".") for value in values if str(value).strip()
    )


def url_refusal(value: str, source_hosts: frozenset[str]) -> str | None:
    """V6: why this URL is refused, or ``None`` when it is allowed.

    Same-origin paths are always allowed; an absolute URL must be ``https``, free of userinfo,
    a literal IP or a single-label host, and its host must be one of this turn's own sources.
    The semantics mirror ``safeUrl`` in ``web/shared/blocks/BlockView.tsx``.
    """
    if not isinstance(value, str) or not value:
        return "an empty target"
    if _CONTROL.search(value):
        return "a control character or backslash"
    if value.startswith("/"):
        if value.startswith("//"):
            return "a protocol-relative path"
        decoded = unquote(value)
        if any(character.isspace() for character in decoded[1:]):
            return "whitespace in a path"
        if ".." in decoded.split("/") or _CONTROL.search(decoded):
            return "a path that climbs out"
        return None
    parts = urlsplit(value)
    if parts.scheme.lower() != "https":
        return "anything other than https or a same-origin path"
    if parts.username or parts.password:
        return "a URL with userinfo"
    try:
        port = parts.port
    except ValueError:
        return "a URL with a malformed port"
    if port not in (None, 443):
        return "a URL on a non-standard port"
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        return "a URL with no host"
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        return "a URL with an IP address"
    if host == "localhost" or host.endswith(".local") or "." not in host:
        return "a private host"
    if host not in source_hosts:
        return "a host the lesson does not cite"
    return None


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

    def __init__(
        self,
        catalog: Catalog,
        limits: Limits,
        *,
        surface_id: str,
        source_hosts: Iterable[str],
        asset_ids: Iterable[str],
        lesson_ids: Iterable[str],
    ) -> None:
        self.catalog = catalog
        self.limits = limits
        self.surface_id = surface_id
        self.source_hosts = _hosts(source_hosts)
        self.asset_ids = frozenset(str(value) for value in asset_ids if str(value))
        self.lesson_ids = frozenset(str(value) for value in lesson_ids if str(value))
        self._created = False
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
        if not self._created:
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
            surface_id=self.surface_id,
            catalog_id=self.catalog.catalog_id,
            operations=tuple(validated),
            components=tuple(self._components.values()),
            byte_count=byte_count,
            source_hosts=tuple(sorted(self.source_hosts)),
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
        # V5: the server's id replaces whatever the model wrote, so a model-chosen id is
        # never the identity a stored surface is read back under.
        body["surfaceId"] = self.surface_id
        return {"version": VERSION, name: body}

    def _createSurface(self, body: dict[str, Any], path: str) -> None:
        unknown = sorted(set(body) - {"surfaceId", "components", "catalogId"})
        if unknown:
            raise _Reject(
                "unknown_property",
                f"createSurface has no property {unknown[0]!r}; it accepts surfaceId, "
                "components, catalogId",
                f"{path}.{unknown[0]}",
            )
        if self._created:
            raise _Reject(
                "duplicate_surface",
                "one payload carries exactly one surface",
                path,
            )
        catalog_id = body.get("catalogId")
        if catalog_id is not None and catalog_id != self.catalog.catalog_id:
            raise _Reject(
                "catalog_mismatch",
                f"catalogId must be {self.catalog.catalog_id!r}",
                f"{path}.catalogId",
            )
        self._created = True
        if "components" in body:
            self._component_list(body["components"], f"{path}.components")

    def _updateComponents(self, body: dict[str, Any], path: str) -> None:
        unknown = sorted(set(body) - {"surfaceId", "components"})
        if unknown:
            raise _Reject(
                "unknown_property",
                f"updateComponents has no property {unknown[0]!r}; it accepts surfaceId, "
                "components",
                f"{path}.{unknown[0]}",
            )
        self._require_created(path)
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
                "unknown_property",
                f"updateDataModel has no property {unknown[0]!r}; it accepts surfaceId, "
                "path, value",
                f"{path}.{unknown[0]}",
            )
        self._require_created(path)
        if "value" not in body:
            raise _Reject("missing_parameter", "updateDataModel needs value", f"{path}.value")
        pointer = body.get("path")
        if pointer is not None and (not isinstance(pointer, str) or not pointer.startswith("/")):
            raise _Reject(
                "invalid_parameter",
                "path must be a JSON pointer that starts with '/'",
                f"{path}.path",
            )
        # The data model is rendered through bindings, so its strings face the same rules.
        self._scan(body["value"], f"{path}.value", component=None, key=None)

    def _require_created(self, path: str) -> None:
        if not self._created:
            raise _Reject(
                "surface_not_created",
                "createSurface must be the first operation",
                path,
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
        self._policy(value, name, path)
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
                "unknown_property",
                f"{name} has no property {unknown[0]!r}; it accepts {allowed}",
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

    # -- the read-only policy (V6-V11) ---------------------------------------------------

    def _policy(self, component: Mapping[str, Any], name: str, path: str) -> None:
        """V10/V11 placement plus the per-string sweep, for one accepted component."""
        if name == "Form":
            raise _Reject(
                "collection",
                "Form is refused: a learner surface may not collect input",
                f"{path}.component",
            )
        for key, value in component.items():
            if key in {"id", "component"}:
                continue
            lower = key.lower()
            if lower in _ACTION_PROPERTIES and (name, lower) not in _ALLOWED_ACTIONS:
                raise _Reject(
                    "action_refused",
                    f"{name}.{key} is not a read-only action a surface may use",
                    f"{path}.{key}",
                )
            if name == "Icon" and lower == "svgpath":
                raise _Reject(
                    "markup",
                    "Icon.svgPath lets a surface draw its own vector markup",
                    f"{path}.{key}",
                )
            if name == "Button" and lower == "copy":
                raise _Reject(
                    "collection",
                    "Button.copy is refused: a surface may not write to the clipboard",
                    f"{path}.{key}",
                )
            if (
                lower in _CREDENTIAL_PROPERTIES
                and isinstance(value, str)
                and _CREDENTIAL_WORDS.search(value)
            ):
                raise _Reject(
                    "collection",
                    f"{name}.{key} asks for a credential or payment detail",
                    f"{path}.{key}",
                )
            self._scan(value, f"{path}.{key}", component=name, key=key)

    def _scan(self, value: Any, path: str, *, component: str | None, key: str | None) -> None:
        kind = _url_kind(component, key)
        if kind is not None:
            # V8: a URL must be a literal the validator can see, never a binding or a call.
            if not isinstance(value, str):
                raise _Reject(
                    "url_refused",
                    "a URL must be a literal string, not a binding or a function call",
                    path,
                )
            if kind == "link":
                self._link(value, path)
            else:
                self._asset(value, path)
            return
        if isinstance(value, Mapping):
            for child_key, child in value.items():
                self._scan(child, f"{path}.{child_key}", component=component, key=str(child_key))
            return
        if isinstance(value, (list, tuple)):
            for index, child in enumerate(value):
                self._scan(child, f"{path}[{index}]", component=component, key=key)
            return
        if not isinstance(value, str):
            return
        if "<" in value or ">" in value:
            raise _Reject(
                "markup",
                "no operation string may contain '<' or '>'; use text, not markup",
                path,
            )
        self._markdown(value, path)

    def _link(self, value: str, path: str) -> None:
        reason = url_refusal(value, self.source_hosts)
        if reason:
            raise _Reject("url_refused", f"a link may not be {reason}", path)

    def _asset(self, value: str, path: str) -> None:
        match = _ASSET_PATH.match(value)
        if match is None:
            raise _Reject(
                "url_refused",
                "an image or media URL must be this turn's asset proxy path "
                "(/api/v1/assets/<id>/content)",
                path,
            )
        if unquote(match.group(1)) not in self.asset_ids:
            raise _Reject(
                "url_refused",
                "that asset is not one this turn may render",
                path,
            )

    def _markdown(self, value: str, path: str) -> None:
        """V7: inline links and bare URLs inside text face the same URL policy."""
        for match in _MARKDOWN_TARGET.finditer(value):
            reason = url_refusal(match.group(1), self.source_hosts)
            if reason:
                raise _Reject(
                    "url_refused",
                    f"a link in text may not be {reason}",
                    path,
                )
        for match in _SCHEME_URL.finditer(value):
            reason = url_refusal(match.group(1), self.source_hosts)
            if reason:
                raise _Reject(
                    "url_refused",
                    f"a link in text may not be {reason}",
                    path,
                )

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
                in {
                    "unknown_function",
                    "catalog_invalid",
                    "unsupported_inline_component",
                    "action_refused",
                    "out_of_bounds",
                }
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
                        "unknown_property",
                        f"has no property {extra[0]!r}",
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
                "unknown_property",
                f"has no property {sorted(value)[0]!r}",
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
            self._action(value, path)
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
                if len(value) > MAX_CHILDREN:
                    raise _Reject(
                        "out_of_bounds",
                        f"children holds at most {MAX_CHILDREN} ids",
                        path,
                    )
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
                "unknown_property",
                "a data binding holds only path (or @path)",
                path,
            )
        if not isinstance(pointer, str) or not pointer.startswith("/"):
            raise _Reject(
                "invalid_parameter",
                "a data binding path must start with '/'",
                path,
            )

    def _action(self, value: Any, path: str) -> None:
        """V11: a read-only enum action; never a function call, never a URL."""
        if isinstance(value, Mapping) and "@call" in value:
            raise _Reject(
                "action_refused",
                "a surface action may not call a function",
                path,
            )
        if isinstance(value, Mapping) and set(value) == {"event"}:
            event = value["event"]
            if not isinstance(event, Mapping):
                raise _Reject("invalid_parameter", "event must be an object", f"{path}.event")
            extra = sorted(set(event) - {"name", "context"})
            if extra:
                raise _Reject(
                    "unknown_property",
                    f"event has no property {extra[0]!r}; it accepts name, context",
                    f"{path}.event.{extra[0]}",
                )
            name = event.get("name")
            if name not in _ACTION_NAMES:
                raise _Reject(
                    "action_refused",
                    "an action must be one of " + ", ".join(sorted(_ACTION_NAMES)),
                    f"{path}.event.name",
                )
            context = event.get("context")
            if context is None:
                context = {}
            if not isinstance(context, Mapping):
                raise _Reject(
                    "invalid_parameter",
                    "event context must be an object",
                    f"{path}.event.context",
                )
            if len(context) > MAX_ACTION_ARGS:
                raise _Reject(
                    "out_of_bounds",
                    f"an action carries at most {MAX_ACTION_ARGS} arguments",
                    f"{path}.event.context",
                )
            for key, item in context.items():
                if isinstance(item, (Mapping, list, tuple)):
                    raise _Reject(
                        "action_refused",
                        f"action argument {key!r} must be a scalar",
                        f"{path}.event.context.{key}",
                    )
                if isinstance(item, str):
                    if "://" in item or item.startswith("//"):
                        raise _Reject(
                            "action_refused",
                            "an action may not carry a URL",
                            f"{path}.event.context.{key}",
                        )
                    self._scan(item, f"{path}.event.context.{key}", component=None, key=None)
            if name == "open_lesson":
                lesson = context.get("lesson_id")
                if not isinstance(lesson, str) or lesson not in self.lesson_ids:
                    raise _Reject(
                        "action_refused",
                        "open_lesson needs a lesson id this turn already resolved",
                        f"{path}.event.context.lesson_id",
                    )
            return
        raise _Reject(
            "action_refused",
            'an action must be {"event": {"name": "ask|open_lesson|reveal_hint", '
            '"context": {...}}}',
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
        if call == "openUrl":
            raise _Reject(
                "action_refused",
                "openUrl is refused: a surface may only link where the learner can see it",
                f"{path}.@call",
            )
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
                "unknown_property",
                f"a function call has no property {extra[0]!r}; it accepts @call, args",
                f"{path}.{extra[0]}",
            )
        if "args" not in value:
            raise _Reject("missing_parameter", f"{call} needs args", f"{path}.args")
        if call in _LENGTH_CAPPED_FUNCTIONS:
            for text in _strings(value["args"]):
                if len(text) > MAX_EXPRESSION_CHARS:
                    raise _Reject(
                        "out_of_bounds",
                        f"{call} accepts expressions of at most {MAX_EXPRESSION_CHARS} characters",
                        f"{path}.args",
                    )
        self._check(value, schema, path, depth + 1)


def _url_kind(component: str | None, key: str | None) -> str | None:
    """Whether a property holds a link (V6) or an asset (V8), from the catalog's own names."""
    if not key:
        return None
    lower = key.lower()
    if lower == "href":
        return "link"
    if lower in {"posterurl", "image"}:
        return "asset"
    if lower == "url":
        return "link" if component == "Citation" else "asset"
    return None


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
    "rejection_counts",
    "url_refusal",
    "validate_surface",
]
