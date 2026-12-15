# agent — agent exam/map folder contract

**Job:** Entry map for the agent exam: `README.md`, generated `MANIFEST.md`, manifest/export
tools (`tools/`), and drift/secret guards (`tests/`). It is not agent code; the product agent
lives in `monolith/application/mytutoros/platform/agent/`.

## Inputs

- `agent/README.md`
- `agent/MANIFEST.md`
- `agent/tools/manifest.py`
- `agent/tools/export.py`
- `agent/tests/test_manifest.py`

## Rules

- `agent/MANIFEST.md` is generated from `git ls-files` by `agent/tools/manifest.py`; never edit it
  by hand. After adding, moving or removing agent-related paths run
  `python agent/tools/manifest.py --write`, then the test.
- Manifest scope: paths under `monolith/application/` matching agent words (excluding `web/`
  and `assets/`), plus explicit `EXTRA_GLOBS` (docs/exam, specific contracts/blueprint/
  operations docs, evals, `monolith/deploy/compose.agent.local.yaml`, and legacy
  `deploy/selfhost/postgres-init/01-agent-db.sql`). The legacy deploy entry stays until its
  separate archive phase updates this script and regenerates the manifest.
- `export.py` builds the self-contained exam export outside the repo and refuses env files,
  key files and secret values.
- `mytutoros/agents/` and `mytutoros/services/subagent/` are listed as legacy capability code,
  distinct from the live platform agent.
- `map/` and other area `CONTEXT.md` files are outside the manifest scope, but this folder is
  matched by `EXTRA_GLOBS`'s `agent/*`: adding, moving or removing files under `agent/`
  (including this contract) requires regenerating `agent/MANIFEST.md` and running the test.

## Check

From the repository root: `python -m pytest -q agent/tests/test_manifest.py` (or
`python -m pytest agent/tests -q`). CI backend job and `check-pr` both run it.
