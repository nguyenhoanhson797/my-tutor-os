# MyTutorOS portfolio

The master project is the hub repository. Its `context-rail/` store uses the built-in
`portfolio` pack. Exactly three components represent the sub-projects:

| Component | Repository | Child store | Master slug |
|---|---|---|---|
| BE — `mytutoros-api` | `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-api` | `mytutoros-api/context-rail` | `be-api-2` |
| Agent — `mytutoros-agent` | `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-agent` | `mytutoros-agent/context-rail` | `agent-runtime-2` |
| FE — `mytutoros-web` | `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-web` | `mytutoros-web/context-rail` | `fe-web-2` |

The `-2` suffix is automatic: the picture already uses `be-api`, `agent-runtime` and
`fe-web` as scope slugs, so the component documents take the next free slug. The titles
are unchanged.

The three child repositories are nested under the hub (`master > BE | FE | Agent`). They
remain separate git repositories with their own child stores; the hub ignores their
working trees and coordinates them through the `store` Checks above.

The old `basic` store was preserved at `context-rail-basic/` because it contains four
`milestone` documents the portfolio pack does not declare. Read it explicitly:

```powershell
rail --store context-rail-basic overview
rail --store context-rail-basic read status
```

The master picture is in `project/`; the shared interfaces are `contract` notes; the
component and slice records are in `items/`; the cutover is a `release` that depends on the
verified slices. Each slice will carry a `store` Check against its child store and the
child item that proves it.

Source of truth for the split: `docs/superpowers/specs/2026-11-14-three-repo-split-design.md`.
The recorded decision proposal is `docs/superpowers/decisions/2026-11-14-three-repo-split.md`.

## Operating rules

- Portfolio-lead coordinates components; each component has a `component-cto` seat.
- Cross-repo truth lives in the child stores and `store` Checks, not in chat or prose.
- A slice moves to `verified` only when its completed slice result exists and the current
  `store` Check passes fresh.
- The release gate requires the human; cutover is not a task the agents can approve.
- The monolith stays deployable until the release gate passes.

## Current state

- BE: Slice 1 candidate `01637a0` is merged into `main` at `8261bc3`; 499 tests, the guarded
  migration, ruff, format and OpenAPI export pass on the merge commit. The child item is
  `doing` until the owner records the separated-review verdict that solo mode requires.
- Agent: P4 candidate `d5b54a2` was rejected by a separated review for a recreated
  deterministic-thread fencing path and an erasure retry gap. Both are fixed in `196b09d`
  with regression tests; the strict non-live suite now passes (`325 passed, 2 deselected`)
  and ruff/format are clean. A fresh separated review is pending.
- FE: `application/web` history is extracted into `feat/fe-extraction` at `c7eb063`
  (920 files); the DeepTutor/admin/runtime strip is `4b50dca` (137 files, 18.5k deletions).
  `npm run check:fast` (252 node tests, 1599 vitest tests) and `npm run build` pass on that
  commit, and the draft-ops fixtures now live in the child repository. The item is blocked
  only on the owner-only `monolith-final` tag.
- Contracts: the BE OpenAPI document from the merge commit is published at
  `docs/portfolio/contracts/be-openapi.json` (SHA-256 in the folder README).
- Child stores: the three nested solo charters point `project.scope` at the `-scope`
  documents, so a delivery item no longer inherits the scope-done gate.

## Child charters

The master stays a full, human-approved portfolio. The three child stores are `mode: solo`
through `rail init --solo --draft-file`, so the owner is the approval and the child picture
can move without a second ceremony. Checks, review and the item-done gate still apply.

The draft pictures live in `docs/portfolio/child-charters/`. One naming rule matters: a
scope entry and a delivery item with the same title would take the same slug, and every
item command then refuses the slug as ambiguous. The child items already existed when the
picture was written, so the scope notes carry a `-scope` suffix (`project/…-scope.md`) and
the charter's `project.scope` and `protected_files` name those paths. The item slugs stay
as the master `store` Checks expect them. Write the picture before the items in a fresh
store and the engine suffixes the later document instead.

Solo mode also exposes one engine gap: the `cto` profile cannot record a `review`, and the
`reviewer` profile is not a lead, so a separated review can only be recorded by
`--actor human`. A report is filed on the BE item; the owner records the verdict after
reading the reviewer's note.

## Tooling state

Context Rail 4.1.1 is installed; `rail ops upgrade` reports no changes and
`rail ops adapters render` writes nothing. `rail gate` passes with no errors or warnings.
The child repositories are nested under the hub and ignored by the hub's git index;
`data/` remains untracked local runtime state.
