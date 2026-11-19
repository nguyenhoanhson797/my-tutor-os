"""Setup loop capability — MyTutorOS inspecting and changing its own configuration."""

from mytutoros.capabilities.setup.capability import SetupCapability
from mytutoros.capabilities.setup.tools import SETUP_TOOL_NAMES, SETUP_TOOL_TYPES

__all__ = ["SETUP_TOOL_NAMES", "SETUP_TOOL_TYPES", "SetupCapability"]
