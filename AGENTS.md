> **Context Rail is the source of truth for work.** Every item, check, candidate and result record goes through `rail`; the store in `context-rail/` is authoritative and is not archived. GitHub carries the code; the rail carries the proof.
> **The product is `monolith/application`.** `mytutoros-api/agent/web` and `desktop/` are legacy; see `README.md`.

## Read before you act
Ask the rail rather than parsing its files: `rail overview`, `rail next`, `rail read show <slug>`, `rail why <slug>`, `rail gate`. The CLI's own `--help` and the rail skill cover the rest. Never parse `pack.yaml`, `rail.yaml` or the charter.

## Local product
- `pwsh monolith/runtime/mtos.ps1 start|status|stop`; restart after backend changes. Details: `monolith/application/AGENTS.md`.

## Merging
- GitHub Actions stay off (billing cannot be fixed). The pre-merge gate is local: `pwsh monolith/runtime/mtos.ps1 check-pr <number>`, which the CTO bot runs on every PR.
- **PRs merge only after check-pr passes** on the PR's current head (pass `-ExpectSha <head>` so a moved head is refused). A failed or skipped step is not a pass. Steps, flags and what is not run: `monolith/runtime/README.md`, "Pre-merge check".
