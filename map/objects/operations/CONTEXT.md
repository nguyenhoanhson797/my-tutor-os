# map/objects/operations — operations cluster

**Scope:** factory/operations nouns that developers and releases depend on: local runtime,
pre-merge gate, production deploy stack, CI workflows and desktop release packaging/config.
All current cards are verified against source at `082f7c78a35cabfe23d40d2889c2cab756c7deed` on 2026-12-15.

## Cards

| Card | Noun | State |
|---|---|---|
| `local-runtime.md` | Windows local dev stack tooling (`monolith/runtime/`) | verified 2026-12-15 |
| `pre-merge-gate.md` | local pre-merge gate (`check-pr.ps1`) | verified 2026-12-15 |
| `deploy-stack.md` | production Compose/Caddy/Dockerfiles/scripts | verified 2026-12-15 |
| `ci-workflows.md` | GitHub Actions workflows and audit contract | verified 2026-12-15 |
| `desktop-release.md` | desktop packaging config, installer and update feed | verified 2026-12-15 |

## Rules

- Operations cards are nouns; the movements live in `map/processes/` (`local-stack-start`,
  `pre-merge-gate`, `ci-checks`, `image-release`, `desktop-release`). Link to process cards in
  prose where useful; do not duplicate the movement steps here.
- Cite the owning file (`path:line`); keep the exact command names/paths. If a check is only
  manual or missing (relay tests, deploy-checks manual-only, landing manual), say so rather than
  implying CI runs it.
- Note path-freeze hazards: runtime/deploy/CI/desktop paths are referrers for one another and
  for product build configs. Update cards and regenerate
  `python -I map/_tools/index.py map/objects/operations` after source changes.
