"""Provider-neutral integration contracts, profiles and readiness checks.

The domain code depends on these seams, never on a provider SDK directly.
A profile selects a compatible set of providers at startup; the same image can
run local, on free managed services, or on the scaled stack.
"""

from .health import integration_health
from .profiles import (
    PROFILE_FREE,
    PROFILE_LOCAL,
    PROFILE_SCALE,
    PROFILES,
    evaluate_profile,
    missing_for_profile,
    validate_profile,
)

__all__ = [
    "PROFILE_FREE",
    "PROFILE_LOCAL",
    "PROFILE_SCALE",
    "PROFILES",
    "evaluate_profile",
    "integration_health",
    "missing_for_profile",
    "validate_profile",
]
