---
primitive: check
preset: check
schema: 1
mode: cmd
acceptance: true
cmd:
- python
- -c
- import pathlib, yaml; yaml.safe_load(pathlib.Path('.github/workflows/ci.yml').read_text(encoding='utf-8'))
inputs:
- .github/workflows/ci.yml
timeout_s: 120
verifies:
- '[[add-the-root-ci-pipeline]]'
---
# root-ci-workflow
