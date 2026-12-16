"""The shared sampling-params validator (memo §4.2), no database needed.

Binding writes in slice B and the runtime's sampling seam both land here, so the allowed
keys, ranges and the bool-is-not-a-number rule are pinned in one place.
"""

import pytest

from mytutoros.platform.agent.agent_params import validate_sampling
from mytutoros.platform.errors import PlatformError


def test_all_memo_keys_are_accepted_and_numbers_normalize():
    assert validate_sampling(
        {
            "temperature": 1,
            "top_p": 0.5,
            "max_output_tokens": 100,
            "reasoning_effort": "low",
        }
    ) == {
        "temperature": 1.0,
        "top_p": 0.5,
        "max_output_tokens": 100,
        "reasoning_effort": "low",
    }
    assert validate_sampling(None) == {}
    assert validate_sampling({}) == {}


@pytest.mark.parametrize(
    "params",
    [
        {"api_key": "sk-live-x"},
        {"base_url": "https://example.test"},
        {"extra_headers": {}},
        {"tools": ["lesson.read"]},
        {"stream": True},
        {"surprise": 1},
    ],
)
def test_unknown_keys_are_unknown_param(params):
    with pytest.raises(PlatformError) as refused:
        validate_sampling(params)
    assert refused.value.status_code == 422
    (key,) = params
    # The legacy details shape is pinned by the runtime caller; the API layer
    # translates reason_code into fields (asserted in the HTTP suite).
    assert refused.value.details == {"field": key}
    assert refused.value.reason_code == "unknown_param"


@pytest.mark.parametrize(
    "params,field,reason",
    [
        ({"temperature": True}, "temperature", "must_be_number"),
        ({"temperature": "0.5"}, "temperature", "must_be_number"),
        ({"temperature": 2.01}, "temperature", "out_of_range"),
        ({"temperature": -0.1}, "temperature", "out_of_range"),
        ({"top_p": False}, "top_p", "must_be_number"),
        ({"top_p": 1.01}, "top_p", "out_of_range"),
        ({"max_output_tokens": True}, "max_output_tokens", "must_be_integer"),
        ({"max_output_tokens": 1.5}, "max_output_tokens", "must_be_integer"),
        ({"max_output_tokens": 0}, "max_output_tokens", "out_of_range"),
        ({"max_output_tokens": 200_001}, "max_output_tokens", "out_of_range"),
        ({"reasoning_effort": "ultra"}, "reasoning_effort", "unknown_reasoning_effort"),
        ({"reasoning_effort": 1}, "reasoning_effort", "unknown_reasoning_effort"),
    ],
)
def test_ranges_and_types_are_enforced(params, field, reason):
    with pytest.raises(PlatformError) as refused:
        validate_sampling(params)
    assert refused.value.status_code == 422
    assert refused.value.details == {"field": field}
    assert refused.value.reason_code == reason


def test_non_object_params_are_refused():
    with pytest.raises(PlatformError) as refused:
        validate_sampling([("temperature", 0.5)])  # type: ignore[arg-type]
    assert refused.value.details == {"field": "params"}
    assert refused.value.reason_code == "must_be_object"
