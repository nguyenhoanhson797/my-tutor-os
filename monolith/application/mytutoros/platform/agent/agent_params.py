"""Sampling parameters an agent may set, validated once before the client is built.

Both a binding and an AGENT.md document carry ``params``; both land here. Only the memo
§4.2 keys are accepted, each in its range: ``temperature`` 0-2, ``top_p`` 0-1,
``max_output_tokens`` 1-200,000 (a cap may lower a run's limit, never raise it, so a
document cannot buy more output than the resolved limits allow) and
``reasoning_effort`` in ``minimal|low|medium|high``. A boolean is never a number.
Unknown keys - including ``api_key``, ``base_url``, ``extra_headers``, ``tools`` and
``stream`` - are refused with the key named. The error's ``details`` keep the legacy
``{"field": key}`` shape the runtime caller already surfaces; the machine reason
(``unknown_param`` and friends) rides on the exception as ``reason_code`` for the
API layer to translate into field details.
"""

from typing import Any, Mapping

from mytutoros.platform.errors import PlatformError

MAX_OUTPUT_TOKENS = 200_000
REASONING_EFFORTS = frozenset({"minimal", "low", "medium", "high"})


def _refuse(message: str, field: str, reason: str | None = None):
    error = PlatformError("validation_error", message, details={"field": field})
    error.reason_code = reason or "invalid"
    return error


def _number(key: str, value, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _refuse(f"{key} must be a number", key, "must_be_number")
    number = float(value)
    if not low <= number <= high:
        raise _refuse(f"{key} must be between {low} and {high}", key, "out_of_range")
    return number


def validate_sampling(params: Mapping[str, Any] | None) -> dict[str, Any]:
    """The params a run may actually use, or a clear refusal naming the field."""
    if params is None:
        return {}
    if not isinstance(params, Mapping):
        raise _refuse("params must be an object", "params", "must_be_object")

    out: dict[str, Any] = {}
    for key, value in params.items():
        if key == "temperature":
            out["temperature"] = _number(key, value, 0, 2)
        elif key == "top_p":
            out["top_p"] = _number(key, value, 0, 1)
        elif key == "max_output_tokens":
            if isinstance(value, bool) or not isinstance(value, int):
                raise _refuse(
                    "max_output_tokens must be an integer",
                    "max_output_tokens",
                    "must_be_integer",
                )
            if not 1 <= value <= MAX_OUTPUT_TOKENS:
                raise _refuse(
                    f"max_output_tokens must be between 1 and {MAX_OUTPUT_TOKENS}",
                    "max_output_tokens",
                    "out_of_range",
                )
            out["max_output_tokens"] = value
        elif key == "reasoning_effort":
            if not isinstance(value, str) or value not in REASONING_EFFORTS:
                raise _refuse(
                    "reasoning_effort must be minimal, low, medium or high",
                    "reasoning_effort",
                    "unknown_reasoning_effort",
                )
            out["reasoning_effort"] = value
        else:
            raise _refuse(f"unknown agent parameter: {key}", str(key), "unknown_param")
    return out


__all__ = ["MAX_OUTPUT_TOKENS", "REASONING_EFFORTS", "validate_sampling"]
