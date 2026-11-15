---
primitive: note
preset: note
title: CTO continuation 2026-11-15 Rail maintenance and split
tags: []
created: '2026-11-15T01:06:19Z'
updated: '2026-11-15T04:21:51Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
# CTO continuation: Rail maintenance and three-repo implementation

## Approved maintenance

The owner authorized the runtime-neutral upgrade. It completed through `rail --actor human ops upgrade --confirm "UPGRADE store"`; record `01M7EBBDCYX5B0HZMRS23D58JQ` preserves the changes. Customized profiles were preserved except for removed runtime keys.

The owner explicitly selected confirmer `LENOVO`, `APPROVE charter`, and `APPROVE pack:basic` in chat. Those human decisions were recorded against snapshot digest `e894319c4b01cd8e73d5e846a3bcb20e04e647ac6dfee29d34b94b1fa00632e4`. Pack approval: `01M7EBG1VW448MHGMZP1ZKQTQ2`. Charter approval: `01M7EBG6H7QXSHSBM1TV5CXA5F`.

The retired CTO review-checklist reference was removed through an etag-checked gateway update, record `01M7EBHGQ52S6DKKW36Q4JQPJ9`. No permission, budget, acceptance Check, charter, selected pack, or release gate was widened or weakened.

## Governance checkpoint on 2026-11-15

`rail --actor cto gate` exited 0 after legacy report triage: zero errors and one warning, the cached 30-second code-graph extraction timeout. `rail --actor cto read status` exited 0: charter approved, protected hashes unchanged, two active Items and two blocked legacy Items.

The supported retry `rail --actor cto ops codegraph setup` was refused with `PERMISSION_DENIED`: the CTO profile does not allow `codegraph setup`. The cached graph is still unavailable. I did not retry as an unnamed or human actor or widen the profile. The warning needs an authorized operator; it does not block the independent implementation tasks.

I read both legacy reports through the compiled surface. Each records two failed Droid dispatches, no candidate and no verification evidence. I acknowledged them through `rail loop triage --report <id> --acknowledge`, with explicit idempotency keys:

- Engine report `01M75RRTVRMJG31S3RNSQC8AC6`: acknowledgement `01M7EKH1SDZ8RY874GVH8RCBFZ`.
- Adapter/deployment report `01M75RTN2J5GZZXY6ZSD74354P`: acknowledgement `01M7EKH32GMQEH39AJ2JGQJZSA`.

Both records have action `acknowledged`, no generated fix Items, proposals or engine issues. This clears the untriaged-report warnings; it does not turn the failed dispatches into successes. The original reports are immutable and unchanged.

The owner-approved split design supersedes continued feature work on the archived monolith runtime. Keep its two closeout Items blocked rather than marking them done. Unblock still requires an archived-monolith candidate and separated review, or an explicit archival disposition.

## Adapter export remains blocked

The earlier `rail --actor cto ops adapters render` refused with `CONFLICT`. The seeded `workspace/profiles/implementer/skills/lean-testing.md` and customized `workspace/skills/lean-testing.md` share a name and slug but differ in policy. The project policy explicitly has no mandatory test-first gate and remains authoritative.

The public update and rename handlers require unique slugs and expose no scoped selector for these copies. No manual store, SQLite, adapter or installed-source repair has been performed. Rendering awaits a supported repair or explicit authorization for an upstream fix. Verified runtime reads and independent BE/Agent implementation can continue.

## Split implementation checkpoint

The only active Rail Items are `agent-foundation-in-mytutoros-agent` and `be-courses-and-learning-in-mytutoros-api`. They remain doing. Task-level SDD results below are not Rail completions, milestone exits or release acceptance.

### Agent

Repository: `C:\Users\LENOVO\Desktop\mytutoros-agent`, branch `feat/agent-foundation`.

- Scaffold and shared middleware/configuration task reviews were accepted at `27eff43` and `81bc602`.
- Async persistence and LangGraph lifecycle landed at `e1bef3f`; UTC-month correction `dc4629f` addressed the review's Important datetime finding. A read-only controller re-review and the existing partition/LangGraph integration case cleared this scoped fix. Deferred minor observations remain in the SDD ledger.
- Authentication/client candidate `f2d6f15d19266ccd4a4cefe611fd5b0cd4ae76e3` received approval from separated reviewer `1ca8db1f-e21d-4571-8e62-11b815c0be37`, but the controller has not accepted it. Focused probes at that exact candidate reproduced four Important failures: failed JWKS attempts bypass the required cooldown, service tokens inside the allowed iat skew are refused, non-finite cost caps escape validation, and a propagated 401 loses its Bearer challenge.
- Fix round 1/5 candidate `4029032705e5fea20fb9b3982141acac4a0d5c59` passed scoped SDD re-review by `078b6da3-f17d-49f9-9cd3-9e34a70efef4`: all four findings addressed, no new Critical/Important breakage. The unchanged originally failing probe passed independently from a fresh process at this exact candidate. Task 4 is accepted in the SDD sequence, with lifecycle, cancelled-refresh state and live-interoperability observations retained for final review. Quota/fencing/stream work is ready next.
- Its implementer report records the final strict-warning non-live suite, lint/format and clean-env OpenAPI checks as passing, and preserves the earlier failures and resolutions. Real BE JWKS/introspect/delegation/finish integration was not run against a live BE process. Limits/usage client calls were checked against contract-based MockTransport fixtures; those BE routes belong to later work.
- Task 5 quota/lock/stream candidate `4e9125ddbd8ab4003ccc65783ebb928e0bd5ce22` is in separated spec/quality review with `1bd6edf0-837d-49e7-b752-a5042a2fed7e`, launched through the pinned custom task reviewer. The controller read the complete report and confirmed exact HEAD, clean tracked tree and six owned paths. Final strict-warning non-live checks are reported passing; the concurrent-rebuild failure/fix, initial lint issues and first full-suite timeout remain visible. No Task 5 acceptance is claimed. The report identifies live BE mocks and ephemeral global Redis counters after a flush as concerns for review.

Evidence: `C:\Users\LENOVO\Desktop\mytutoros-agent\.superpowers\sdd\2026-11-14-agent-foundation\progress.md`, task reports and review packages.

### BE

Repository: `C:\Users\LENOVO\Desktop\mytutoros-api`, branch `feat/be-courses-learning`, foundation base `351bc61421c1c0426c9951b31ebf100d440f0871`.

- Corrected Slice-1 plan, Contract 01 amendments and RA11 async-extra ruling are tracked in hub `bf81266`; the decision document is tracked, not waiting on another staging attempt.
- Contract 03 candidate `246baec4c6f12c93d7aac74a8a40b1fc41d73b55` passed its separated SDD task review for the exact operation set, views, privacy, headers, outbox and deferrals. Three minor documentation observations remain for final reconciliation.
- The review's future-behavior unknowns map to producing Tasks 2–12. In particular, the brief explicitly prescribes attempt digest input `["attempt", idempotency_key]`, raw progress/upgrade prefixes, and advisory lock before enrollment row lock. These requirements still need implementation evidence.
- Task 2 models/migration candidate `9d23b5540ef37dbf0b71e30fad859361d8c9f645` passed separated SDD review by `990ae321-f38e-4369-bcd7-f2b32452f89b`, with no task-scoped findings. Exact HEAD and clean status were checked before packaging. The report records guarded migration rehearsal, unchanged metadata parity, real 256-character persistence, ORM/SQL immutability, final strict-warning tests, lint/format and OpenAPI. The authorized `.gitignore` line is included; no different-model governance approval is claimed.
- Task 3 content-registry/projection candidate `c5abba26b154e648bcf583b82d20f912b8ed6262` passed separated SDD review by `692a8796-c854-4cf4-a819-6b703fda9796`, with no findings. The controller confirmed candidate/path equality and clean status, then ran fresh scoped lint, format and unchanged registry tests: exit 0, `44 passed in 0.18s` with warnings treated as errors. Task-level acceptance does not satisfy the different-model requirement.
- Task 4 transactional outbox is being implemented by `fd31204f-b320-4170-bb22-d15c92f2f4f0` from the independently reconfirmed clean base `c5abba26b154e648bcf583b82d20f912b8ed6262`. Scope is the service/test pair, with no independent transaction commit or outbox consumer. No accepted candidate exists yet.

Evidence: `C:\Users\LENOVO\Desktop\mytutoros-api\.superpowers\sdd\2026-11-14-be-courses-learning\progress.md`, task reports and review packages.

## Next and release limits

BE Task 4 implementer `fd31204f-b320-4170-bb22-d15c92f2f4f0` owns the sole implementation/database-validation turn. Agent Task 5 is in read-only review. Keep suites serialized, clear blocking review findings before dependent tasks, and continue the approved plans without task-by-task permission prompts.

Earlier reported implementation and review identities matched `LTN/gemini-4-hydrogen`; Agent Task 5 reports its runtime model unknown. Its new review has a configured Sonnet preference, but actual identity and verdict are still pending. A separate session or configuration is not proof of the charter's required different-model reviewer. That governance requirement remains unsatisfied, and no Rail review or completion has been fabricated.

Factory's supported project-local custom droids and task-model routing were inspected. The GenerateDroid scaffold failed with HTTP 402 / `no_active_subscription`. A read-only view of safe configuration fields confirmed existing BYOK Sonnet and Opus models. No credentials were emitted or written.

Project-local definitions pin `split-task-reviewer` to `custom:claude-sonnet-5-5` and `split-final-reviewer` to `custom:claude-opus-5-5`, with only Read/LS/Grep/Glob and no MCP servers. Both model references passed the installed CLI's non-interactive `--list-tools` lookup with exit 0, and Task accepted the custom task-reviewer invocation. This proves local lookup and callable registration, not which provider/model executed. Actual runtime identity remains to be verified before the review can satisfy governance. The definitions remain local/ignored under the unchanged `.factory/` rule. No account setting, global routing, credential or subscription was changed.

Never reuse monolith Checks or unrelated hub commits as proof of an external-repo candidate. Final branch checks, different-model review, live interoperability, release prerequisites and human release approval still remain.

Owner-only prerequisites include GitHub repository creation/push/PR authorization, rotation of the exposed provider key, the second domain, data-terms review, a named red-teamer and production setup. No publish, push, merge, tag, deployment, secret rotation or external-platform write was performed.

The prior tracking checkpoint was committed locally as `2405c86672b75708e3332c28bede0beb16153584`, staging only the CTO note and five generated Rail records.
