# monolith/application/tests — test suite contract

**Job:** Pytest suite for the product and its path guards. Tests read real application-root
configs, Dockerfiles, compose files, nested workflows and docs; they are live referrers for
those paths, not just checks.

## Inputs

- `monolith/application/tests/platform`
- `monolith/application/tests/i18n`
- `monolith/application/tests/api`
- `monolith/application/tests/core`
- `monolith/application/tests/services`
- `monolith/application/tests/scripts`
- `monolith/application/pyproject.toml`
- `.github/workflows/ci.yml`
- `.github/workflows/nightly-whole-tree.yml`

## Scope

- PR CI (`ci.yml`) runs `tests/platform` as six file shards plus `tests/i18n` in `backend-meta`
  (item 477; the required `Backend platform tests` context is the `backend-gate` aggregator),
  `tests/api` in
  `backend-api`, `tests/core` in `backend-core`, the bounded `tests/services/partners` +
  `tests/services/workspace` subset in `backend-services`, and the Windows-only security arms
  `tests/platform/security/test_windows_secret_acls.py` +
  `tests/platform/security/test_marginnote4_db_path_containment.py` in `backend-windows`; these
  split jobs and lanes are not required checks yet while branch protection is untouched.
- `nightly-whole-tree.yml` runs the whole `monolith/application/tests` tree report-only; it is
  schedule/dispatch, not a PR check.
- Local pre-merge defaults to offline `tests/platform`; the whole tree takes hours on a loaded
  host and must be named explicitly (`-PytestPath monolith/application/tests`).
- Path guards include `tests/test_release_workflow_guards.py` (reads nested
  `monolith/application/.github/workflows/{docker-release,pypi-release}.yml`) and packaging/
  compose docs tests; do not rename the paths they read.

## Check

CI sets `PYTHONPATH=monolith/application`, services and env vars, then runs e.g.
`pytest -q monolith/application/tests/platform`. Local:
`pwsh monolith/runtime/mtos.ps1 check-pr <PR>`. Whole tree only when needed:
`pytest -q monolith/application/tests` (hours; prefer `-PytestPath` scoping).
