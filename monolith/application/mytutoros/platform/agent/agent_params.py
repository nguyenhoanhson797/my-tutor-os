"""Sampling parameters an agent may set, validated once before the client is built.

Both a binding and an AGENT.md document carry ``params``; both land here. Only keys the platform
can honour without widening a limit are accepted: ``temperature`` and a **lower** output-token
cap. ``max_output_tokens`` may lower the run's limit, never raise it, so a document cannot buy
more output than the resolved limits allow. Unknown keys are refused with the field named; the
memo's remaining keys (``top_p``, ``reasoning_effort``) join here when the runtime slice wires
them, together with their provider-override rules.
"""

from typing import Any, Mapping

from mytutoros.platform.errors import PlatformError

MAX_OUTPUT_TOKENS = 200_000


def _refuse(message: str, field: str):
    return PlatformError("validation_error", message, details={"field": field})


def validate_sampling(params: Mapping[str, Any] | None) -> dict[str, Any]:
    """The params a run may actually use, or a clear refusal naming the field."""
    if params is None:
        return {}
    if not isinstance(params, Mapping):
        raise _refuse("params must be an object", "params")

    out: dict[str, Any] = {}
    for key, value in params.items():
        if key == "temperature":
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise _refuse("temperature must be a number", "temperature")
            if not 0 <= float(value) <= 2:
                raise _refuse("temperature must be between 0 and 2", "temperature")
            out["temperature"] = float(value)
        elif key == "max_output_tokens":
            if isinstance(value, bool) or not isinstance(value, int):
                raise _refuse("max_output_tokens must be an integer", "max_output_tokens")
            if not 1 <= value <= MAX_OUTPUT_TOKENS:
                raise _refuse(
                    f"max_output_tokens must be between 1 and {MAX_OUTPUT_TOKENS}",
                    "max_output_tokens",
                )
            out["max_output_tokens"] = value
        else:
            raise _refuse(f"unknown agent parameter: {key}", key)
    return out


__all__ = ["MAX_OUTPUT_TOKENS", "validate_sampling"]
