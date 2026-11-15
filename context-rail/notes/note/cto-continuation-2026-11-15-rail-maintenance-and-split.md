---
primitive: note
preset: note
title: CTO continuation 2026-11-15 Rail maintenance and split
tags: []
created: '2026-11-15T01:06:19Z'
updated: '2026-11-15T06:00:26Z'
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
- Task 5 quota/lock/stream candidate `4e9125ddbd8ab4003ccc65783ebb928e0bd5ce22` was rejected by separated reviewer `1bd6edf0-837d-49e7-b752-a5042a2fed7e`: Spec not compliant, Task quality Changes required. Ten Important findings concern reservation/rebuild races, durable retry/cleanup ownership, cancellation, concurrent and mismatched settlement, lost global refunds, full/partial cache loss, stream expiry and strict limits status. The related fallback also omitted the starting research cap.
- At that exact clean candidate/tree `32120e09de0c2d6ffbc9c3daa955992dcda62429`, the controller's bounded real Redis/Postgres probes reproduced every Important scenario and the fallback failure, including uncertain post-commit cancellation. Python `3.12.14`, schema `0001_agent_foundation`; both baseline processes exited 1. The second run generalized commit barriers without changing expected outcomes. Only guarded disposable test state and synthetic identities were used; no product-provider call.
- High risk `quota-truth-and-global-breaker-risk`, owner CTO, is recorded in `01M7ES5PPF5JAYTB97HW7GZA8W`. No Task 5 acceptance or dependent Task 6 implementation is allowed before corrected evidence and scoped re-review.
- Controller rulings RA14/15/16 clarify seeded TTL versus data retention, reservation-created UTC hour/day attribution, and durable anonymous global spend aggregates. The latter must survive personal-usage purge without retaining user identifiers. These choices are gateway-recorded decisions and reflected in Contract 02 section 7.3. They authorize only the small model/new-migration, related fallback and guarded-fixture scope extension, not larger budgets, dependencies or permissions.
- Original implementer `4338bdd8-4ea4-4445-9526-16f440150e73` returned DONE_WITH_CONCERNS at `e666620beb9ba71dc379bcdf292c64351f6fcb4a`, tree `fdc12523400a36bc2846531b077bbcc524f28e52`. The controller read its complete fix report and confirmed clean identity/scope. Reported covering and non-live checks pass; future interop/operations/capacity concerns remain. The minimal new-model export is accepted as necessary scope wiring, acknowledging it was not explicitly assigned.
- Fresh unchanged controller probes pass at this fix, but new read-only transactions allow their commit hooks to fire before the usage write. A mutation-gated supplement preserves every assertion and verifies physical usage commits. It exits 1: post-write cancellation leaves reserved usage/cache/global charge, and a generic post-commit error leaves durable charge while deleting its cache entry. Logs expose sync-bind ArgumentError and failed-session InvalidRequestError. No provider invocation or probe error occurred.
- Scoped re-review of `4e9125d..e666620` is running with resumed reviewer `1bd6edf0-837d-49e7-b752-a5042a2fed7e`, using both receipts. Task 5 remains incomplete, original Important 3 and new generic uncertainty breakage are not waved through, and Task 6 remains blocked. Summary precision remains deferred to Task 7/final review. Risk body has the latest evidence.

Evidence: `C:\Users\LENOVO\Desktop\mytutoros-agent\.superpowers\sdd\2026-11-14-agent-foundation\progress.md`, task reports and review packages.

### BE

Repository: `C:\Users\LENOVO\Desktop\mytutoros-api`, branch `feat/be-courses-learning`, foundation base `351bc61421c1c0426c9951b31ebf100d440f0871`.

- Corrected Slice-1 plan, Contract 01 amendments and RA11 async-extra ruling are tracked in hub `bf81266`; the decision document is tracked, not waiting on another staging attempt.
- Contract 03 candidate `246baec4c6f12c93d7aac74a8a40b1fc41d73b55` passed its separated SDD task review for the exact operation set, views, privacy, headers, outbox and deferrals. Three minor documentation observations remain for final reconciliation.
- The review's future-behavior unknowns map to producing Tasks 2–12. In particular, the brief explicitly prescribes attempt digest input `["attempt", idempotency_key]`, raw progress/upgrade prefixes, and advisory lock before enrollment row lock. These requirements still need implementation evidence.
- Task 2 models/migration candidate `9d23b5540ef37dbf0b71e30fad859361d8c9f645` passed separated SDD review by `990ae321-f38e-4369-bcd7-f2b32452f89b`, with no task-scoped findings. Exact HEAD and clean status were checked before packaging. The report records guarded migration rehearsal, unchanged metadata parity, real 256-character persistence, ORM/SQL immutability, final strict-warning tests, lint/format and OpenAPI. The authorized `.gitignore` line is included; no different-model governance approval is claimed.
- Task 3 content-registry/projection candidate `c5abba26b154e648bcf583b82d20f912b8ed6262` passed separated SDD review by `692a8796-c854-4cf4-a819-6b703fda9796`, with no findings. The controller confirmed candidate/path equality and clean status, then ran fresh scoped lint, format and unchanged registry tests: exit 0, `44 passed in 0.18s` with warnings treated as errors. Task-level acceptance does not satisfy the different-model requirement.
- Task 4 transactional outbox candidate `94c7d7adaaf8c33f0ff37432fee7b8d871929499` passed separated implementation review: Spec COMPLIANT, Task quality NEEDS EVIDENCE, only mandatory-check provenance. No product-code defect was found. A real two-connection SKIP LOCKED probe confirmed distinct publication/committed attempts; its initial scratch cleanup warnings and clean rerun remain preserved.
- The controller reran unchanged lint, formatting and the strict-warning non-live suite at exact tree `ba2002d386af05325c1db831d43802eb4c02b28d`. Before/after candidate, clean status and input identities match. All exited 0; `373 passed in 167.82s`. Retained effective and isolated Ruff settings explicitly include S112/BLE001, resolving the configuration concern without overrides. Original pre-commit transcripts remain unauthenticated; fresh receipts supply the missing proof.
- The bounded controller evidence re-review cleared the sole P2. Task 4 is accepted in the SDD sequence, not as Rail or different-model approval. Evidence: `task-4-review-8ea244c3-controller.md`.
- BE Task 5 worker `14e18bd9-f2cd-43c5-9093-1bda5e61f0fd` returned DONE at `50a50de30a7f0723f35fdd9c4573fb8e7af3ab0b`, tree `bb2452cade49111a515504f9fec3196e0837d7f5`, from base `94c7d7adaaf8c33f0ff37432fee7b8d871929499`. Its complete report records lint/format and strict-warning non-live checks as passing, with earlier failures and fixes visible. These are reported results, not acceptance.
- The controller bound the clean candidate before and after a guarded real two-connection draft mutation probe. One write committed revision 2 and preserved its content; an overlapping stale revision 1 returned `412 revision_conflict` with the durable current revision. The initial scratch-only AttributeError and corrected clean run are both retained; no product source changed.
- Both fixture directories contain the exact same 17 names, and every original/copy SHA-256 pair matches. The full candidate diff is packaged as `review-5-50a50de.txt`; candidate-bound supplemental evidence is in `task-5-controller-pre-review-evidence.md`.
- Fresh separated reviewer `c2b75ed5-19ae-4b6a-b2a8-d2276b7f2ddd` is reviewing spec and task quality read-only. Fresh mandatory lint/format/non-live checks run under the controller's sole validation turn; their retained result is pending. Task 5 and dependent Task 6 are not accepted or dispatched.

Evidence: `C:\Users\LENOVO\Desktop\mytutoros-api\.superpowers\sdd\2026-11-14-be-courses-learning\progress.md`, task reports and review packages.

## Next and release limits

The controller's unchanged BE Task 5 check job (PID 22564) owns the sole database-validation turn. Agent Task 5 has a read-only scoped re-review and BE Task 5 has its initial read-only review. No implementation writer, Agent Task 6 or BE Task 6 is active. On completion, retain the candidate/input receipt, evaluate both review verdicts and resume the original Agent implementer for remaining quota findings. Keep suites serialized and continue the approved plans without task-by-task permission prompts.

Earlier reported implementation and review identities matched `LTN/gemini-4-hydrogen`; more recent implementation/review runtime models remain unknown. Earlier separated verdicts are recorded; the Agent Task 5 fix re-review and BE Task 5 review are pending. The configured Sonnet preference is not runtime identity proof. A separate session or configuration is not proof of the charter's required different-model reviewer. That governance requirement remains unsatisfied, and no Rail review or completion has been fabricated.

Factory's supported project-local custom droids and task-model routing were inspected. The GenerateDroid scaffold failed with HTTP 402 / `no_active_subscription`. A read-only view of safe configuration fields confirmed existing BYOK Sonnet and Opus models. No credentials were emitted or written.

Project-local definitions pin `split-task-reviewer` to `custom:claude-sonnet-5-5` and `split-final-reviewer` to `custom:claude-opus-5-5`, with only Read/LS/Grep/Glob and no MCP servers. Both model references passed the installed CLI's non-interactive `--list-tools` lookup with exit 0, and Task accepted the custom task-reviewer invocation. This proves local lookup and callable registration, not which provider/model executed. Actual runtime identity remains to be verified before the review can satisfy governance. The definitions remain local/ignored under the unchanged `.factory/` rule. No account setting, global routing, credential or subscription was changed.

Never reuse monolith Checks or unrelated hub commits as proof of an external-repo candidate. Final branch checks, different-model review, live interoperability, release prerequisites and human release approval still remain.

Owner-only prerequisites include GitHub repository creation/push/PR authorization, rotation of the exposed provider key, the second domain, data-terms review, a named red-teamer and production setup. No publish, push, merge, tag, deployment, secret rotation or external-platform write was performed.

Prior tracking checkpoints `f09461b` and `51797f9` record RA14/15/16, the initial risk, outbox acceptance and actual-commit cleanup failures. Fresh compiled overview/status/gate confirm approved unchanged protected hashes, two active Items, zero gate errors and one cached graph warning. An anonymous `rail next` read refused with `VALIDATION_FAILED` because it needs an item; naming the existing CTO role produced the expected queue. No authority was bypassed. Only owned note/risk updates and their gateway audit records are eligible for this checkpoint.
