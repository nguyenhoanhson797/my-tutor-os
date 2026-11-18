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
- Child stores: the BE, Agent and FE stores are scaffolded and empty. Their first child
  items and the per-slice `store` Checks are the next write.

## Known local Context Rail issue

`rail gate` currently fails in the local 4.0.0 working tree with
`'types.SimpleNamespace' object has no attribute 'policy'`: `doctor/checks.py` builds a
read-only context without `policy`, while `store/approval.py` reads it in
`_eligible_records()`. A read-only diagnostic with that context patched reports 0 errors
and 0 warnings for this store, so the failure is in the engine, not in the portfolio
records. `rail read status`, `rail next` and `rail overview` work.
