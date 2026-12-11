"""The public CI signing-key literal is refused on deployed profiles only.

The literal lives in .github/workflows/ci.yml and check-pr.ps1 so both gates
agree on a test value. It is public, so PlatformSettings must refuse to start
with it on a deployed profile (free, scale) while local and development keep
accepting it — the gates themselves run that way.
"""

import pytest

from mytutoros.platform.config import (
    CI_SIGNING_KEY_LITERAL,
    ConfigError,
    PlatformSettings,
)


@pytest.mark.parametrize("profile", ["free", "scale"])
def test_deployed_profile_refuses_the_ci_signing_key_literal(profile):
    with pytest.raises(ConfigError, match="PLATFORM_SIGNING_KEY"):
        PlatformSettings(profile=profile, signing_key=CI_SIGNING_KEY_LITERAL)


@pytest.mark.parametrize("profile", ["local", "development"])
def test_local_profiles_still_start_with_the_ci_signing_key_literal(profile):
    settings = PlatformSettings(profile=profile, signing_key=CI_SIGNING_KEY_LITERAL)
    assert settings.profile == profile
    assert settings.signing_key == CI_SIGNING_KEY_LITERAL


@pytest.mark.parametrize("profile", ["free", "scale"])
def test_deployed_profile_starts_with_a_real_signing_key(profile):
    settings = PlatformSettings(profile=profile, signing_key="a-real-deployed-secret")
    assert settings.signing_key == "a-real-deployed-secret"
