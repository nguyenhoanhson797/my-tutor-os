---
primitive: check
preset: check
schema: 1
mode: cmd
acceptance: true
cmd:
- python
- -m
- pytest
- application/tests/platform/test_integration_profiles.py
- -q
- --no-header
inputs:
- application/mytutoros/platform/integrations/profiles.py
- application/mytutoros/platform/integrations/health.py
- application/mytutoros/platform/config.py
- application/mytutoros/platform/app.py
- application/tests/platform/test_integration_profiles.py
timeout_s: 300
verifies:
- '[[formalize-integration-adapters-and-deployment-profiles]]'
---
# integration-profile-tests
