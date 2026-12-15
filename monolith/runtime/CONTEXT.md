# monolith/runtime — local stack and pre-merge gate contract

**Job:** Windows developer tooling: `mtos.ps1` starts/stops the local stack, and `check-pr.ps1`
runs the local pre-merge gate in an isolated worktree. Detailed user reference remains
`monolith/runtime/README.md`.

## Inputs

- `monolith/runtime/mtos.ps1`
- `monolith/runtime/check-pr.ps1`
- `monolith/runtime/check-pr-decisions.ps1`
- `monolith/runtime/compose.yaml`
- `monolith/runtime/README.md`
- `monolith/runtime/mtos.tests.ps1`
- `monolith/runtime/check-pr-decisions.tests.ps1`

## Rules

- Never print values from `platform.env`; tooling prints variable names only.
- `start` is idempotent and leaves running processes alone; after backend changes run
  `restart` (reloads only API and worker). Do not start API/worker/web by hand: the worker
  needs the agent gateway and the web dev server needs `--webpack`.
- Local ports: web 53000, API 58000, Mailpit 58025, Postgres 55432, Redis 56379, MinIO 59300
  (fallbacks recorded in ignored `monolith/runtime/state/`). Logs go to ignored
  `monolith/runtime/logs/`.
- `check-pr-decisions.ps1` owns path-scope/database/tier classification and is tested by
  `check-pr-decisions.tests.ps1`; do not change classification without updating its tests.
- This is the local stack, not `monolith/deploy/` production and not the desktop app's private
  runtime.

## Check

```powershell
pwsh monolith/runtime/mtos.tests.ps1
pwsh monolith/runtime/check-pr-decisions.tests.ps1
pwsh monolith/runtime/check-pr.ps1 -Ref main    # full gate when needed
```
