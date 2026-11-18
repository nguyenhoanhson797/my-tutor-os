# MyTutorOS portfolio

The master project is the hub repository. Its `context-rail/` store uses the built-in
`portfolio` pack. Exactly three components represent the sub-projects:

| Component | Repository | Child store | Master slug |
|---|---|---|---|
| BE — `mytutoros-api` | `C:\Users\LENOVO\Desktop\mytutoros-api` | `../mytutoros-api/context-rail` | `be-api-2` |
| Agent — `mytutoros-agent` | `C:\Users\LENOVO\Desktop\mytutoros-agent` | `../mytutoros-agent/context-rail` | `agent-runtime-2` |
| FE — `mytutoros-web` | `C:\Users\LENOVO\Desktop\mytutoros-web` | `../mytutoros-web/context-rail` | `fe-web-2` |

The `-2` suffix is automatic: the picture already uses `be-api`, `agent-runtime` and
`fe-web` as scope slugs, so the component documents take the next free slug. The titles
are unchanged.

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

The master store now holds the three components, ten slices, four contract notes, the quota
risk, the SSE owner question, the transition decision and the cutover release. `rail next`
returns five slices: the BE and Agent foundations in `integrating`, plus BE parity, the BE
Agent surface and Agent P5 in `planned`.

- BE: Slice 1 candidate `01637a0` (499 tests, two reviews approved) is built; not merged.
- Agent: P4 candidate `d5b54a2` (323 tests, BE E2E, Docker smoke) is built; separate-model
  review pending; not merged.
- FE: placeholder repository `bd9bf05` and store exist; extraction has not started.
- Contracts: BE/Agent/FE contracts are drafted; the Agent SSE reconciliation proposal is
  pending owner approval.
- Child stores: BE, Agent and FE each have a solo charter and their three or four child
  items. The master store declares ten `store` Checks, one per slice. The first task in
  each child store is `doing`.

## Child charters

The master stays a full, human-approved portfolio. The three child stores are `mode: solo`
through `rail init --solo --draft-file`, so the owner is the approval and the child picture
can move without a second ceremony. Checks, review and the item-done gate still apply.

The draft pictures live in `docs/portfolio/child-charters/`. One naming rule matters: a
scope entry and a delivery item with the same title would take the same slug, and every
item command then refuses the slug as ambiguous. The child items already existed when the
picture was written, so the scope notes carry a `-scope` suffix (`project/…-scope.md`) and
the charter's `protected_files` names those paths. The item slugs stay as the master
`store` Checks expect them. Write the picture before the items in a fresh store and the
engine suffixes the later document instead.

## Tooling state

Context Rail 4.1.1 is installed; `rail ops upgrade --dry-run` reports nothing pending and
`rail gate` passes with no errors or warnings. `data/` is untracked local runtime state.
