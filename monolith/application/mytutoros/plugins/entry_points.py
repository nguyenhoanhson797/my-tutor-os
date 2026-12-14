"""Load an entry-point group without letting one bad plugin take the app down.

MyTutorOS exposes two plugin groups — ``mytutoros.plugins`` for capabilities the
registry can run, ``mytutoros.loop_capabilities`` for chat-loop capabilities —
and both need the same plumbing: read the group, import each target, hand it to
a group-specific coercer, and skip whatever fails with a warning naming the
entry point. Only the coercer differs, so only the coercer lives at the call
site.

Third-party code runs at import time here, which is what an entry point is; the
guarantee this module makes is narrower and worth stating plainly: a plugin that
raises cannot stop the others from loading.
"""

from __future__ import annotations

from collections.abc import Callable
from importlib.metadata import EntryPoint, entry_points
import logging
from typing import Any, TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")


TRUST_ATTRS = ("_plugin_allowed", "_official_entry_point", "_legacy_unguarded")


def stamp_trust(src: Any, dst: Any) -> Any:
    """Copy revocation/trust attributes from *src* onto *dst* (best effort).

    The guard installed by ``guard_entry_point_loaded`` lives on the loaded
    object; every factory/manifest conversion downstream must carry it (or
    the official/legacy markers below) or revocation checks fail open
    (audit #29/#42/#63). Attribute writes that the target refuses are
    skipped — the fail-closed checks then treat the result as untrusted.
    """
    for attr in TRUST_ATTRS:
        if hasattr(src, attr):
            try:
                setattr(dst, attr, getattr(src, attr))
            except Exception:
                pass
    return dst


def factory_allowed(factory: Any) -> bool:
    """Whether an entry-point factory may still run.

    Guarded factories answer via their ``_plugin_allowed`` callable.
    Official module entry points and legacy unguarded packages carry an
    explicit marker instead. Anything else — an external factory whose
    guard was dropped in conversion — fails closed.
    """
    allowed = getattr(factory, "_plugin_allowed", None)
    if callable(allowed):
        return bool(allowed())
    return bool(
        getattr(factory, "_official_entry_point", False)
        or getattr(factory, "_legacy_unguarded", False)
    )


def _module_entry_points(group: str) -> dict[tuple[str, str], bool]:
    from mytutoros.modules.catalog import manifests, module_enabled

    return {
        (name, target): module_enabled(module)
        for module, manifest in manifests().items()
        for name, target in manifest.get("entry_points", {}).get(group, {}).items()
    }


def load_entry_point_group(
    group: str,
    coerce: Callable[[str, Any], T | None],
    *,
    log: logging.Logger | None = None,
) -> list[T]:
    """Return every ``group`` entry point that imports and coerces cleanly.

    ``coerce`` receives ``(entry_point_name, loaded_object)`` and returns the
    value to keep, or ``None`` to reject it — a rejection is the coercer's own
    judgement, so it is expected to say why. Anything raised while importing or
    coercing is logged against that entry point's name and skipped.
    """
    out: list[T] = []
    emit = log or logger
    try:
        discovered = list(entry_points(group=group))
    except Exception:
        emit.warning("Failed to read %s entry points; no plugins loaded.", group, exc_info=True)
        return out

    from mytutoros.modules.catalog import source_checkout

    official = _module_entry_points(group)
    if source_checkout():
        # Editable core installs do not own optional modules' wheel metadata.
        # Add their declared entries without duplicating installed module wheels.
        packaged = {(ep.name, getattr(ep, "value", None)) for ep in discovered}
        discovered.extend(
            EntryPoint(name=name, value=target, group=group)
            for (name, target), enabled in official.items()
            if enabled and (name, target) not in packaged
        )

    for ep in discovered:
        name = getattr(ep, "name", str(ep))
        try:
            identity = (name, getattr(ep, "value", None))
            if identity in official:
                # Official code is governed by module selection, while external
                # distributions retain the plugin approval/revocation checks.
                if official[identity]:
                    loaded = ep.load()
                    try:
                        loaded._official_entry_point = True
                    except Exception:
                        pass
                    value = coerce(name, loaded)
                    if value is not None:
                        out.append(value)
                continue
            from mytutoros.plugins.runtime import entry_point_can_load, guard_entry_point_loaded

            if not entry_point_can_load(ep, group):
                emit.warning(
                    "Plugin entry point %r is disabled, incompatible or unapproved; skipping import.",
                    name,
                )
                continue
            guarded = guard_entry_point_loaded(ep, group, ep.load())
            if not callable(getattr(guarded, "_plugin_allowed", None)):
                # Legacy package without a root manifest: deliberately
                # unguarded (entry_point_can_load retains compatibility).
                # Mark it explicitly so fail-closed factory checks can
                # tell it apart from a dropped guard.
                try:
                    guarded._legacy_unguarded = True
                except Exception:
                    pass
            value = coerce(name, guarded)
        except Exception:
            emit.warning("Failed to load %s entry point %r; skipping.", group, name, exc_info=True)
            continue
        if value is not None:
            out.append(value)
    return out


__all__ = ["factory_allowed", "load_entry_point_group", "stamp_trust"]
