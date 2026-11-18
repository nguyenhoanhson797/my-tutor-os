---
primitive: record
preset: decision
title: Portfolio transition and store archive
tags:
- decision
id: 01M7KYX81QPNKBN3ER0RFXE9GB
kind: decision
at: '2026-11-17T05:15:37Z'
actor: portfolio-lead
about: []
data: {}
digest: 2e873963ddd5376041203a4c5efc0e74c82d0bd4000d82a243016f0b7075b903
---
# Decision — portfolio transition and store archive

## Context

The hub store was a `basic` store with 61 monolith and beta items, including four
`milestone` documents. The built-in `portfolio` pack does not declare `milestone`, so the
engine's pack-switch migration refuses an in-place conversion. The old store also carries a
charter approval mismatch from the pack change.

## Choice

- Preserve the old store at `context-rail-basic/`; its 61 items and records remain readable
  with `rail --store context-rail-basic ...` and are not edited or deleted.
- Create a fresh `portfolio` store at `context-rail/` as the master project.
- Register exactly three components: BE (`mytutoros-api`), Agent (`mytutoros-agent`) and
  FE (`mytutoros-web`). Cross-repo deliverables are slices under those components.
- Keep shared interfaces as contract notes and the cutover as a release that depends on
  the verified slices.
- The monolith remains deployable until the release gate passes; the portfolio does not
  claim parity before then.

## Consequences

- The default `rail` command now sees the portfolio; the old store needs an explicit
  `--store context-rail-basic`.
- The portfolio is role-mode. The first human grant creates the `portfolio-lead` seat;
  component CTO seats are granted from it.
- The old beta plan is archived, not dropped. Recover any of its items by reading the old
  store and adding a new slice with evidence, rather than resurrecting the old store.
