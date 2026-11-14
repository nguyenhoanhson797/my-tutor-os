# Decision draft: rebuild as three repos on the course stack, superseding the beta freeze

Recorded in Context Rail by the owner after `rail ops upgrade` (the store refuses writes until then):

```powershell
rail ops upgrade --confirm "UPGRADE store"
rail approve charter --confirm "APPROVE charter" --confirmer <you>
rail change add decision "Rebuild as three repos on the course stack, superseding the beta freeze" --body-file docs/superpowers/decisions/2026-11-14-three-repo-split.md --tag decision --key decision-three-repo-split-2026-11-14
```

## Context

The roadmap (`docs/18`) freezes feature work until `v0.1.0-beta.1`; the README forbids an agent-runtime
rewrite before the beta gates; `docs/07` recommends a modular monolith; `docs/20` describes the current
engines. The owner has since decided to rebuild MyTutorOS as three repos on the Agent Engineering course
stack, keep DeepTutor's abilities in tiers, launch for 1,000 users with a path to 1M, and set explicit
security goals.

## Choice

Supersede the beta freeze, the README's no-rewrite rule, `docs/07`'s modular-monolith recommendation and
`docs/20`'s engine plan with the approved design
`docs/superpowers/specs/2026-11-14-three-repo-split-design.md` (commit 19bcb25):
`mytutoros-api` (BE), `mytutoros-agent`, `mytutoros-web` (FE), with this repo as the hub (docs, Context
Rail, full-stack deploy). Execution starts with Plan 1
(`docs/superpowers/plans/2026-11-14-be-foundation.md`): contracts and the BE foundation, run
subagent-driven with a fresh review per task.

## Rationale

Owner reasons: course capstone, drop DeepTutor's runtime but keep its abilities, separate ownership,
scale to 1M users, explicit security goals. The monolith keeps running until cutover, so nothing is
lost while the new repos are built.

## Consequences

- Beta-path items that only polish the monolith become low priority; the monolith stays deployable
  until cutover (P7).
- Owner-only steps: approve this decision, run `rail ops upgrade`, re-approve the charter, buy the
  content domain, create the three GitHub repos, rotate the exposed provider key, commit the
  uncommitted web work before FE extraction.
- Evidence for new-repo work names the repo and commit it comes from.

## Review trigger

Revisit if Plan 1 or the Agent foundation plan slips by more than four weeks, or if launch for the
first 1,000 users needs the monolith instead.
