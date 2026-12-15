# map/processes — process-card contract

A process card is one real repeated movement that actually runs in this repository. It is not
a folder and not an invented pipeline; only movements with concrete commands and outputs get a
card. There is no numbered stage system (no `01_`, `02_` folders) and no `check.md` per step.
Object nouns live in `map/objects/`; process cards consume and produce them via frontmatter
links.

## Cards

| Card | Movement | State |
|---|---|---|
| `local-stack-start.md` | start/restart/status/stop the local Windows stack via `mtos.ps1` | verified 2026-12-15 |
| `pre-merge-gate.md` | PR head -> isolated worktree -> scoped checks -> PASS/FAIL/TIMEOUT summary | verified 2026-12-15 |
| `ci-checks.md` | GitHub PR/tag/dispatch -> CI jobs -> check results | verified 2026-12-15 |
| `agent-turn.md` | learner request -> agent task -> engine/tools/limits -> events/proposals | verified 2026-12-15 |
| `image-release.md` | tag/dispatch -> production image builds; dormant publish workflow caveat | verified 2026-12-15 |
| `desktop-release.md` | committed desktop tree -> staged runtime -> NSIS installer -> feed artifacts/publish | verified 2026-12-15 |

## Writing a process card

Copy `map/_templates/process.md`; follow `map/_meta/schema.md`. Required sections: one-sentence
lead, `## Input -> Movement -> Output`, `## Why this shape`, `## Steps` (numbered with
`path:line` citations), `## If you change this` (**Hits** / **Does not hit**), `## Surfaces`,
`## See`. `consumes`/`produces` must be inline link lists to existing object cards (checked by
`links.py`). `status: verified` requires `verified`, `commit`, and citations checked against
that commit.

## Rules

- Only real movements; do not add a process for every CI job or every command. Prefer linking
  `map/objects/*/CONTEXT.md` and area `CONTEXT.md` contracts over repeating their rules.
- Keep citations current; when source changes, update the steps and set `stale` if unverified.
- Run `python -I map/_tools/links.py .` after editing. There is no generated index for
  `processes/` (the catalog above is the hand-maintained index; keep it in sync with files).
