"""Provider-safe function names for the tools we send to a model.

Our tool names are dotted - ``lesson.read``, ``memory.remember``, ``propose.add_block`` - because
a dot says which family a tool belongs to. OpenAI's function-name rule is
``^[a-zA-Z0-9_-]{1,64}$``, and some OpenAI-compatible gateways reject the whole request with a
bare 400 when a tool name breaks it, so a dotted name fails on real providers, not just exotic
ones.

The rename is a per-run, reversible map: the provider sees ``lesson_read``, and the loop still
dispatches, authorizes and logs ``lesson.read``. Two internal names can collide once dots become
underscores (``lesson.read`` and ``lesson_read``), so the map suffixes the later one rather than
letting one tool shadow another.
"""

import re
from typing import Any, Iterable

PROVIDER_NAME_LIMIT = 64
_INVALID = re.compile(r"[^a-zA-Z0-9_-]")


def provider_safe(name: str) -> str:
    """One internal name as a provider-legal function name."""
    safe = _INVALID.sub("_", str(name).replace(".", "_"))
    return safe[:PROVIDER_NAME_LIMIT] or "tool"


class ToolNames:
    """The run's dotted-to-provider name map, in both directions."""

    def __init__(self, internal_names: Iterable[str]):
        self._to_provider: dict[str, str] = {}
        self._to_internal: dict[str, str] = {}
        taken: set[str] = set()
        for name in sorted({str(item) for item in internal_names if item}):
            candidate = provider_safe(name)
            base = candidate
            suffix = 2
            while candidate in taken:
                marker = f"_{suffix}"
                candidate = base[: PROVIDER_NAME_LIMIT - len(marker)] + marker
                suffix += 1
            taken.add(candidate)
            self._to_provider[name] = candidate
            self._to_internal[candidate] = name

    def provider(self, name: str) -> str:
        """The name to send, or the input unchanged when it was not in this run's allowlist."""
        return self._to_provider.get(name, name)

    def internal(self, name: str) -> str:
        """The name to dispatch, or the input unchanged when the model invented one."""
        return self._to_internal.get(name, name)

    def schema(self, schema: dict[str, Any]) -> dict[str, Any]:
        """A copy of one OpenAI tool schema with the provider-safe function name."""
        copy = dict(schema)
        function = dict(copy.get("function") or {})
        if function.get("name"):
            function["name"] = self.provider(function["name"])
        copy["function"] = function
        return copy

    def schemas(self, schemas: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
        return [self.schema(schema) for schema in schemas]

    def __contains__(self, name: str) -> bool:
        return name in self._to_provider

    def __len__(self) -> int:
        return len(self._to_provider)


__all__ = ["PROVIDER_NAME_LIMIT", "ToolNames", "provider_safe"]
