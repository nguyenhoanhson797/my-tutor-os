"""One validated A2UI surface stored on its turn, and the read that replays it.

The turn a surface belongs to is its ``AgentTask`` row, and the row's ``output`` is the same
JSONB the ``ask_user`` card rides in. A surface therefore adds one key, ``ui``, and no column
and no migration::

    {
      "version": "1.0",                       # A2UI protocol version, the catalog's protocolVersion
      "surfaceId": "task-<task uuid>-1",      # minted by the server, never by the model (V5)
      "catalogId": "mytutoros/ui@1",          # read from the catalog file that validated the ops
      "sourceHosts": ["example.org"],         # the write-time V6 allowlist, canonical hosts only
      "operations": [ {...}, ... ]            # the validated operations, server id filled in
    }

Only the operations are stored, not the final component list: a renderer applies them in order,
and a stored turn must not become a second copy of anything. The turn row is already scoped by
tenant and user, so the read path resolves it through the same query as the reply text.

Why the write and the read are both checked (threat review P1-P7):

* :func:`bounded_surface` is the shape every writer and reader enforces: exactly these four keys,
  at most :data:`MAX_STORED_BYTES` of compact JSON and the validator's operation cap.
* :func:`read_surface` re-runs the validator against the catalog **on disk at read time**, and
  drops the surface when the catalog id moved or no rule passes any more. The reply keeps its
  prose; only the surface disappears (P2, P6).
* V6 cannot be re-derived from the row: the surface's own URLs would always allow themselves.
  The accepted source hosts are therefore bound at write time, from the turn's server-built
  ``source_hosts``, and stored as ``sourceHosts`` beside the operations. A direct database edit
  that points a link at another host leaves the write-time allowlist in place, so the validator
  refuses the whole surface at read and the prose stays. Only the hosts are stored, never a
  resolved URL or learner data (P4).
* The asset and lesson allowlists are still re-derived from the payload, because those ids are
  authorized again by the asset proxy and the lesson route when they are used (V8, V11). The
  structural and read-only rules run again under the current catalog, so a direct write cannot
  add a component, a property or an action the catalog and the policy do not allow.

A dropped read is counted by reason and catalog id only: never operation text, never learner
text. A rejection at validation time is counted by :mod:`mytutoros.platform.agent.a2ui` itself.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
import ipaddress
import json
import logging
from pathlib import Path
import re
import threading
from typing import Any
from urllib.parse import unquote

from mytutoros.platform.config import PlatformSettings

from .a2ui import (
    MAX_OPERATIONS,
    MAX_PAYLOAD_BYTES,
    VERSION,
    SurfacePayload,
    validate_surface,
)

#: The key a turn stores its surface under, and the field the thread reads return it as.
STORED_KEY = "ui"

#: The exact keys of a stored surface. No components copy and no learner data; ``sourceHosts``
#: is the turn's write-time V6 allowlist, not a second copy of a URL.
STORED_KEYS = frozenset({"version", "surfaceId", "catalogId", "sourceHosts", "operations"})

#: At most this many hosts in one stored allowlist; more than a lesson's citations can carry.
MAX_SOURCE_HOSTS = 32

#: Bound a stored surface before it touches the validator: the same ceiling the tool accepts.
MAX_STORED_BYTES = MAX_PAYLOAD_BYTES

logger = logging.getLogger(__name__)

#: One counter per drop reason, dimensioned by catalog id only (P7).
_DROPS: Counter[tuple[str, str]] = Counter()
_DROPS_LOCK = threading.Lock()

_ASSET_PATH = re.compile(r"^/api/v1/assets/([^/]+)/content$")
#: A canonical DNS name: lower-case labels, at least one dot, no wildcard or trailing dot.
_HOST = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)


def a2ui_enabled() -> bool:
    """The one flag: ``PLATFORM_AGENT_A2UI_ENABLED``, read where the write and the read meet."""
    return PlatformSettings().agent_a2ui_enabled


def mint_surface_id(task_id: Any) -> str:
    """The server's surface id for one turn: ``task-<task uuid>-1`` (V5).

    One surface per turn, so the suffix is always 1; a second accepted surface is refused by
    the tool rather than stored under a second id.
    """
    return f"task-{task_id}-1"


def bounded_surface(value: Any) -> dict[str, Any] | None:
    """The stored surface if it holds exactly the bounded shape, else ``None``. No catalog read.

    This is the column rule of P5 and the shape half of P1: a writer cannot store more than a
    reader will accept, and a row written by something other than the tool cannot widen the shape.
    """
    if not isinstance(value, dict) or set(value) != STORED_KEYS:
        return None
    if value.get("version") != VERSION:
        return None
    surface_id = value.get("surfaceId")
    catalog_id = value.get("catalogId")
    hosts = value.get("sourceHosts")
    operations = value.get("operations")
    if not isinstance(surface_id, str) or not surface_id or len(surface_id) > 64:
        return None
    if not isinstance(catalog_id, str) or not catalog_id or len(catalog_id) > 200:
        return None
    # The allowlist is exactly what the writer stores: canonical, unique, sorted. A row that
    # adds a host by hand is still compared against the URLs, and one that reorders the list is
    # refused rather than silently normalised.
    if not isinstance(hosts, list) or len(hosts) > MAX_SOURCE_HOSTS:
        return None
    if not all(isinstance(host, str) and _valid_host(host) for host in hosts):
        return None
    if hosts != sorted(set(hosts)):
        return None
    if not isinstance(operations, list) or not operations or len(operations) > MAX_OPERATIONS:
        return None
    if not all(isinstance(operation, dict) for operation in operations):
        return None
    try:
        encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    except (TypeError, ValueError):
        return None
    if len(encoded.encode("utf-8")) > MAX_STORED_BYTES:
        return None
    return value


def stored_surface(payload: SurfacePayload) -> dict[str, Any] | None:
    """What the turn stores for an accepted payload, or ``None`` when it will not fit.

    The payload comes from the validator, so its shape is known; the size is checked again in the
    stored form because dropping the component list does not guarantee the operations fit the cap.
    """
    surface = {
        "version": payload.version,
        "surfaceId": payload.surface_id,
        "catalogId": payload.catalog_id,
        "sourceHosts": sorted({host for host in payload.source_hosts if _valid_host(host)}),
        "operations": [dict(operation) for operation in payload.operations],
    }
    bounded = bounded_surface(surface)
    if bounded is None:
        # Accepted by the validator but unable to fit the stored shape: the turn keeps its
        # prose, and the tool that accepted it must fail before claiming success.
        _drop("oversize", payload.catalog_id)
    return bounded


def read_surface(
    stored: Any,
    *,
    catalog_path: Path | str | None = None,
) -> dict[str, Any] | None:
    """Re-validate a stored surface against the catalog now, or return ``None``.

    Never raises for a bad row: the caller keeps the reply text and omits the surface. V6 is
    checked against the write-time ``sourceHosts``, never against the row's own URLs, so an
    edited link is refused; V8/V11 ids are re-derived because their endpoints authorize again.
    See the module docstring.
    """
    bounded = bounded_surface(stored)
    if bounded is None:
        if stored is not None:
            _drop("shape", _catalog_of(stored))
        return None
    operations = bounded["operations"]
    catalog_id = bounded["catalogId"]
    result = validate_surface(
        operations,
        catalog_path=catalog_path,
        surface_id=bounded["surfaceId"],
        source_hosts=bounded["sourceHosts"],
        asset_ids=_asset_ids(operations),
        lesson_ids=_lesson_ids(operations),
    )
    if not result.ok:
        _drop("invalid", catalog_id)
        return None
    payload = result.payload
    if payload.catalog_id != catalog_id or payload.version != bounded["version"]:
        # The catalog moved since the turn was stored: a surface built for another id is not
        # redrawn under this one (P6). The prose stays.
        _drop("catalog_mismatch", catalog_id)
        return None
    return stored_surface(payload)


def drop_counts() -> dict[tuple[str, str], int]:
    """Surfaces dropped or not stored, by (reason, catalog id). No operation or learner text."""
    with _DROPS_LOCK:
        return dict(_DROPS)


def _drop(reason: str, catalog_id: str) -> None:
    with _DROPS_LOCK:
        _DROPS[(reason, catalog_id)] += 1
    logger.warning("A2UI surface dropped: %s (catalog %s)", reason, catalog_id or "?")


def _catalog_of(value: Any) -> str:
    catalog_id = value.get("catalogId") if isinstance(value, Mapping) else None
    return catalog_id[:200] if isinstance(catalog_id, str) else ""


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, Mapping):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _strings(item)


def _valid_host(host: str) -> bool:
    """One canonical public DNS name, per the policy ``url_refusal`` applies to a URL host."""
    if not host or len(host) > 253:
        return False
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        return False
    if host == "localhost" or host.endswith(".local"):
        return False
    return _HOST.fullmatch(host) is not None


def _asset_ids(operations: Any) -> frozenset[str]:
    """Asset ids the surface already renders; the asset endpoint authorizes them again."""
    assets = set()
    for text in _strings(operations):
        match = _ASSET_PATH.fullmatch(text)
        if match:
            assets.add(unquote(match.group(1)))
    return frozenset(assets)


def _lesson_ids(operations: Any) -> frozenset[str]:
    """Lesson ids a stored ``open_lesson`` action already names; the lesson route checks access."""
    lessons: set[str] = set()
    _collect_lessons(operations, lessons)
    return frozenset(lessons)


def _collect_lessons(value: Any, lessons: set[str]) -> None:
    if isinstance(value, Mapping):
        event = value.get("event")
        if isinstance(event, Mapping) and event.get("name") == "open_lesson":
            context = event.get("context")
            if isinstance(context, Mapping):
                lesson = context.get("lesson_id")
                if isinstance(lesson, str) and lesson:
                    lessons.add(lesson)
        for item in value.values():
            _collect_lessons(item, lessons)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _collect_lessons(item, lessons)


__all__ = [
    "MAX_STORED_BYTES",
    "STORED_KEY",
    "STORED_KEYS",
    "a2ui_enabled",
    "bounded_surface",
    "drop_counts",
    "mint_surface_id",
    "read_surface",
    "stored_surface",
]
