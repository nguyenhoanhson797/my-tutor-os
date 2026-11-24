# Context Rail - consolidated defect and cost report

Scope: the Context Rail engine, pack, workflow and CLI as used on this machine for the
three-repository cutover. This is the merged view: every NCR in
[`context-rail-ncr.md`](context-rail-ncr.md), every report actually filed with
`rail loop report`, and the measured cost from [`efficiency-log.md`](efficiency-log.md).

- Engine: `rail --version` -> **context-rail 4.3.0**
- Stores in use: hub (`context-rail/`), `mytutoros-web`, `mytutoros-api`, `mytutoros-agent`
- Work window: 2026-11-18 16:32Z -> 2026-11-20 07:10+07
- Record snapshot: 2026-11-20 08:05+07
- Generated: 2026-11-20, from the files above plus the store records and `git log`

Nothing here was changed in the engine. This document is evidence, not a fix.

Update 2026-11-20: the E2E retrospective added NCR-021 and two filed reports. Section 9
records those actions and the corrective rules adopted; the counts in sections 1-8 include
them.

Audit correction 2026-11-20: record totals are the 08:05+07 store snapshot, not a window
count; the rerun figure is 65 repeat passes (57%) or 78 post-pass verdicts (68%); the commit
split is 137 bookkeeping + 41 product + 1 merge + 1 refactor; NCR-018 is a stat-cache false
stale, not an `uncommitted` state; NCR-021 recorded `passed: false`.

---

## 1. Summary

| Measure | Value |
|---|---|
| NCRs logged | **21**, all in the summary table |
| Filed as `rail loop report` records | **6 of 21** (29%) |
| Report records that exist | 10 - 6 NCR-linked, 2 other reports (#7 human-wait, #8 environment), 2 E2E reports (item + human-wait) |
| Closed NCRs | **0** |
| S1 (blocks progress) | 2 - NCR-003, NCR-006 (NCR-006 still **Open**) |
| S2 (repeated work / wrong gate) | 9 |
| S3 (usability / docs) | 10 |
| Check declarations / verdicts executed | 44 declaration records / **115** verdicts at 08:05; 32 checks actually ran (**3.59 verdicts each**) |
| Rail records present at the 08:05 snapshot | 349 (250 after 16:32Z, 243 through 07:10+07; 99 earlier) |
| Commits since 2026-11-19 00:00 (4 repos, 08:05 snapshot) | 180, of which **137 are bookkeeping** (76%) |
| Explicitly timed rerun waste | **at least 1 h 12 m**, plus two untimed lost runs |

**One line:** the engine is not broken, but its proof semantics force re-buying the same
evidence, and the ceremony around that proof is now the dominant cost of the program.
**68% of all verdicts executed (78 of 115) ran after that check had already passed**; 65 of
those were repeat passes.

---

## 2. How the cost was measured, and what is estimated

Measured at the 08:05+07 snapshot:

- `check.verdict` records: **115**; `check.declared` records: 44. That is 2.61 verdicts per
  declaration record, not per check: **32 distinct checks ran** (3.59 verdicts each), and
  the 44 records include 10 hub `store-*` declarations that never ran plus duplicate
  declarations.
- Records by kind across the four stores: verdict 115, status.changed 53, check.declared 44,
  doc.created 43, candidate.recorded 39, action.executed 17, report.filed 10. These are
  whole-store totals; 99 records predate the work window.
- Commit prefixes since 2026-11-19 00:00, at the same snapshot: `chore` 96 + `chore(web)` 14
  + `docs` 27 = **137 bookkeeping**; `feat` 19 + `fix` 15 + `test` 7 = **41 product change**;
  plus 1 merge and 1 refactor = **180**. The four repos have 184 commits since the 16:32Z
  window start, so 180 is a since-midnight count, not a window count.
- Timed incidents in the efficiency log: 15 min (NCR-001), 7.5 min (NCR-012), 20 min
  (NCR-014, two runs), 20 min (worktree freshness, two runs), 10 min (NCR-015) = **72.5 min**
  floor, before the untimed lost runs in NCR-013 (one lost, one recurrence).

Estimated, not measured:

- There is no start/finish field on `check.verdict`, so no wall-clock attribution exists.
  The 40/35/25 split below is reconstructed from the incident list and record counts, not
  from timers.
- The overnight gap 2026-11-19 02:45 -> 07:51 (5 h 06 m, zero file writes) is excluded from
  every cost figure.

| Bucket | Share of the slow hours | Evidence |
|---|---|---|
| Check / test design | 40% | the BE and Agent suites pinned separately; one tree shift fans out to a full rerun set |
| Context Rail | 35% | 3.59 verdicts per check that ran (2.61 per declaration record); 19 of 21 NCRs are engine/pack/CLI defects |
| Agent decisions | 25% | reran whole suites at a moving tree; treated `next-env.d.ts` as a check input; committed in 4-hour blocks |

---

## 3. Status and severity

### By status

| Status | Count | IDs |
|---|---|---|
| Open | 3 | NCR-002, NCR-006, NCR-015 |
| Workaround | 18 | all others |
| Proposed | 0 | proposals are written inside each entry, never as a status |
| Closed | 0 | |

### By severity

| Severity | Count | IDs |
|---|---|---|
| S1 | 2 | NCR-003, NCR-006 |
| S2 | 9 | NCR-001, 002, 004, 007, 008, 011, 013, 014, 015 |
| S3 | 10 | NCR-005, 009, 010, 012, 016, 017, 018, 019, 020, 021 |

### Filing coverage

The NCR log's own header requires "a `rail loop report` for every S1/S2 finding". Actual
coverage:

| NCR | Severity | Filed report |
|---|---|---|
| NCR-001 | S2 | `01M7RRTKSNF28SAHSCXKKP29BS` |
| NCR-002 | S2 | `01M7RRZM94E1VABB7KEDWJYC9Y` |
| NCR-003 | S1 | `01M7QR1PGE2G0HP0HKGZFF6NSH` |
| NCR-004 | S2 | not filed |
| NCR-007 | S2 | not filed |
| NCR-008 | S2 | not filed |
| NCR-011 | S2 | not filed |
| NCR-013 | S2 | `01M7S0NNTMXHH0F2YPS0EZT165` |
| NCR-014 | S2 | `01M7SEWER0485REVFCVYPQ4Y8X` |
| NCR-015 | S2 | `01M7SEWFGWGNN0DGNS7J9C066J` |
| NCR-006 | **S1** | **not filed** |

So: 6 of the 11 classified S1/S2 findings were filed, and the only still-Open S1 was not.
The markdown table is therefore not a complete record - for 15 of its 21 rows it is the
*only* record.

---

## 4. Defects, grouped by root cause

### 4.1 Proof follows the checkout, not the item that earned it

This is the largest class and the source of most repeated runs.

**NCR-002 (S2, Open) - a done item's check follows HEAD**
A closed item was judged at its closing commit and was fresh. The next item changed `app/`
and `tests/` in the same checkout, and `rail gate` reported `gate_bypassed` on the closed
item. The only printed fix is to rerun the old check against the new tree, which rebinds
closed proof to unrelated later code.
Cost: a red gate on a legitimate close and a forced rerun.
Report: `01M7RRZM94E1VABB7KEDWJYC9Y`.

**NCR-007 (S2) - the candidate, not the code tree, decides which proof counts**
The passing verdict was bound to store commit `1af73ae`, whose application tree is identical
to the merge `2761180`; the result body named the merge while its structured candidate was
`1af73ae`. The gate refused until the candidate and result were recorded at the same store
commit. A store-only commit becomes the latest candidate and can make an older result look
stale even when the code tree is unchanged.
Evidence: `01M7RS703ATB1V0SG2H42NJGMD` (fresh at `1af73ae`),
`01M7RT8DV8GW26R6YN52Q18R6Z` (worktree failure at `2761180`), result
`01M7RTP8P84AMGGHY56B1PNY02` (`candidate_commit: 1af73ae`).

**NCR-008 (S2) - `check run --worktree` records an environment failure as the verdict**
A clean worktree at `2761180` failed for a missing local environment, and that failure
became the latest verdict, hiding the good one. An environment probe is not a gate verdict.

**NCR-018 (S3) - a passing verdict reads `stale` after the check touched its inputs**
`check run` returned `passed: true, freshness: stale` (verdict `01M7SZT6C0K9QAMEP74VNQKD76`)
after the check command touched its inputs with identical bytes but new mtimes. The verdict
record was still untracked at that moment; committing the record refreshed the index stat
cache and the same verdict read fresh with no rerun. The record's own commit status is not
part of `freshness()`: this is the stat-cache false positive recorded in the efficiency log,
not an `uncommitted` state.

**NCR-001 (S2) - ignored caches count as untracked check inputs**
A `cmd` check with `app/**`, `tests/**`, `migrations/**` inputs passed but reported
`freshness: untracked` because pytest left ignored `__pycache__` files inside the globs.
The untracked scan walks the worktree and does not consult `.gitignore`.
Cost: three non-live suite runs for one proof, ~15 min.
Workaround in force: check commands delete `__pycache__` and `.pytest_cache` after pytest.
Report: `01M7RRTKSNF28SAHSCXKKP29BS`.

**NCR-021 (S3) - generated files are unstable check inputs**
`next-env.d.ts` is rewritten by Next on every build and typecheck, alternating between
`import "./.next/types/..."` and `import "./.next/dev/types/..."`. Declared as an input, it
made a `fe-agent-home-check-fast` run whose command exited 0 produce a verdict with
`passed: false` and the reason "the declared inputs changed while the check ran:
next-env.d.ts" (verdict `01M7V00WEG3QG704D879F423KF`). Pinning the file to LF did not stop
the content flip, and all five FE checks had declared it. Workaround in force: remove
`next-env.d.ts` from the five FE check inputs.
Proposal: support `exclude` in the check spec, or keep generated paths out of the freshness
scan by default.

**Combined effect:** 115 verdicts for 32 checks that ran (3.59 each; 65 repeat passes). Every
one of the above produces a verdict that is correct but unreadable, and the rail cannot
distinguish "the code changed" from "the stat cache is cold" from "a cache appeared" from
"a generator rewrote a file during the run".

**Proposal (highest value):** bind a verdict to the tree hash it ran on and evaluate a
closed item at its closing commit; keep the candidate and result on the same commit; re-hash
or refresh the index stat cache before reporting `stale`; honour `.gitignore` or add
`exclude` to the check spec.

### 4.2 One validator, one namespace, three false rejections

**NCR-013 (S2) - `SESSIONNAME=Console` redacts paths in verdicts (Windows)**
The secret-name regex matches `SESSION`, and `SESSIONNAME` is a standard Windows variable
with the value `Console`. The runner rewrote `features/operator/OperatorConsole.tsx` to
`features/operator/Operator[redacted].tsx`, then the validator rejected the path as a glob
and recorded no verdict although the check had passed.
Cost: one lost run, one repeat, and an item that could not close on its candidate.
Workaround: `Remove-Item Env:SESSIONNAME` plus `rail --no-daemon`.
Report: `01M7S0NNTMXHH0F2YPS0EZT165`.

**NCR-014 (S2) - a bracketed tracked path is rejected as a glob**
`fe-contract-check-fast` declared `app/**`. Ten tracked Next.js dynamic-route files contain
`[`/`]`, so the validator refused the whole payload:
`verdict.input_blobs must be a plain path, not a glob: 'app/(create)/create/courses/[courseId]/[tab]/page.tsx'`.
The check had never recorded a verdict since declaration.
Cost: two full `check:fast` runs, ~20 min, no proof.
Report: `01M7SEWER0485REVFCVYPQ4Y8X`.

**NCR-020 (S3) - a check cannot use its item's slug**
Declaring `fe-three-service-e2e` for the item of the same slug fails
`CONFLICT: the slug matches 2 documents`. Every item's natural check name fails the same
way, so the convention is now `-check`.

**Proposal:** accept an exact index entry regardless of glob characters; scope redaction to
human-readable stdout/stderr only and never rewrite `input_blobs`; allow-list
`SESSIONNAME`/`SESSION`; namespace slugs per primitive, or add
`rail check declare --for <item>` that derives a unique slug and the `verifies` link.

### 4.3 A failed check cannot be reviewed

**NCR-015 (S2, Open) - a failed verdict keeps no output**
`fe-strip-check-fast` recorded `passed=false, exit=1, reason "the command exited 1"` at
`83321e8` with no stdout/stderr. The identical command then passed twice at the same tree:
once as `fe-strip-check-fast` through the rail (`01M7SES0NYY43890XVM1C3KTNS`), and once
under the sibling `fe-contract-check-fast` check (`01M7SDJCR3J9Z8285E5ZEPFKY2`). A manual
`build` + `typecheck` + `check:fast` also passed.
Cost: one unexplained red verdict on a required check and a 10-minute rerun.
Evidence: failed `01M7SD1KVC2CCM1VD90ES9K2Z8`; passing `01M7SES0NYY43890XVM1C3KTNS`
(`fe-strip-check-fast`), `01M7SDJCR3J9Z8285E5ZEPFKY2` (`fe-contract-check-fast`).
Report: `01M7SEWFGWGNN0DGNS7J9C066J`.
Proposal: keep a bounded output tail (or a log path) on `cmd` verdicts and mark a verdict
`unevidenced` when a non-zero exit has no captured output.

**Why this is S2 and not S3:** the release gate cannot distinguish a flake from a real
failure, so the only honest options are "rerun until green" or "waive" - both unacceptable
at a gate.

### 4.4 Solo mode cannot satisfy its own review gate

**NCR-003 (S1) - solo review cannot be recorded by a reviewer**
`--actor cto loop review` refuses (`profile cto may not use review`);
`--actor reviewer loop review` refuses (`solo mode allows the lead to execute`); the
item-done gate then refuses without a review. Only `--actor human` works.
Impact: every item close needs a human step. The owner delegated review recording for this
program, which is a standing exception, not a fix.
Report: `01M7QR1PGE2G0HP0HKGZFF6NSH`.

**NCR-006 (S1, Open) - a tokenless agent cannot open the master seat**
`rail seat open portfolio-lead --print-env` refuses with `SESSION_REQUIRED`, and
`--actor human` is refused in role mode; `rail seat show portfolio-lead` is outside
anonymous reach. The master board therefore cannot be updated from the agent shell, and the
child stores carry the truth.
Workaround: the owner opens the seat from a terminal and hands over a one-time token file.
**This is the only unfiled S1.**

### 4.5 The pack seeds work that cannot close

**NCR-004 (S2) - a seeded task has no check**
Agent P4, FE extraction and FE contract client all started with no Check, while `item_done`
refuses "no checks were selected; an empty required set never passes".
Cost: one blocked transition and a manual declaration per item.
Proposal: add a default non-acceptance `cmd` check to the task preset at seed time, and
require the charter author to replace it.

**NCR-019 (S3) - a deferred `todo` item cannot move to `blocked`**
Allowed transitions are `doing, dropped`. Deferring two items needed a false `doing` move
and two status records each, leaving a fake start in history and briefly showing them as
active.
Evidence: `01M7T9V1P5DW93VS5B5CHKW7JC`, `01M7T9VAM5M8P3STAP5S40CERA`,
`01M7T9V2WEQ8SZTARX0NY7BGZZ`, `01M7T9VB53KG4F1ZZ5AWNEZJHF`.
Proposal: allow `todo -> blocked`, or add `rail change defer --reason`.

**NCR-017 (S3) - the profile attempt budget warns against item attempts**
The item charter allows 4 attempts; the CTO profile allows 1 per cycle. Recording attempt 2
printed `attempts 2 exceed the budget of 1`, which invites an agent to stop early or ask a
human to raise a budget that is not exhausted.
Consequence in this program: the owner split the remaining BE, Agent and FE scope into nine
bounded follow-on items instead of raising budgets. **A misleading warning changed the shape
of the plan.**

### 4.6 CLI and docs disagree with the parser

| NCR | Symptom | Cost |
|---|---|---|
| NCR-005 / NCR-010 | The brief puts `--duration`/`--usage` on `loop candidate`, but the worker tried them on `loop result`; the CLI rejects both there. `--set duration_s` is refused as engine-owned. The only documented path for a result is a leading effort block in the body, which the CLI help does not mention. | One failed command, a manual round trip, and effort recorded as `unknown` early on |
| NCR-009 | `check declare` requires `--expect absent` although the help says `--expect` is optional on create | A failed declaration |
| NCR-016 | The `effort_unreported` fix text accepts `usage: {tokens: unknown}`, but the doctor requires a numeric usage value, so a truthful result still warns | Two cosmetic warnings on completed results, and pressure to invent a token count |

Proposal: make the brief, the help, the parser and the doctor agree on one way to record
effort; accept `tokens: unknown` when `duration_s` is present.

### 4.7 Shared environment, contended proofs

**NCR-011 (S2) - two managers share one checkout and `.venv`**
A `uv`/pytest run collided on the venv lock; one check failed and had to be rerun. A
running check can also see another item's uncommitted files and fail for the wrong reason.
Applied fix: one item, one worktree; serialize checks that share an environment.

**NCR-012 (S3) - the local live E2E hits the signup rate limit**
A second live run failed with `429 rate_limited`, `retry_after_seconds: 1936`; the Agent
suite failed once while a live E2E used the same fixture, then passed `326 passed` in 449 s.
Workaround: delete `mt:rl:signup-ip:127.0.0.1` and `mt:rl:login-ip:127.0.0.1` from Redis
DB 14; serialize live E2E and check runs. Proposal: a documented reset script and a
test-only limiter toggle.

---

## 5. The filed reports

Eight existed at the 07:10 snapshot; two more were filed on 2026-11-20 with the E2E
retrospective (section 9.2), making ten. All ten are JSON records in the stores; there is no
rendered page for them.

| # | id | store | target | item | impact |
|---|---|---|---|---|---|
| 1 | `01M7RRTKSNF28SAHSCXKKP29BS` | `mytutoros-agent` | engine - freshness vs ignored caches | agent-foundation-p4 | medium |
| 2 | `01M7RRZM94E1VABB7KEDWJYC9Y` | `mytutoros-api` | gate - done item follows HEAD | be-foundation-and-slice-1 | high |
| 3 | `01M7QR1PGE2G0HP0HKGZFF6NSH` | `mytutoros-api` | human-wait - solo review gate | be-foundation-and-slice-1 | high |
| 4 | `01M7S0NNTMXHH0F2YPS0EZT165` | `mytutoros-web` | engine - secret redaction of paths | fe-extraction-and-strip | high |
| 5 | `01M7SEWER0485REVFCVYPQ4Y8X` | `mytutoros-web` | engine - plain-path validator | fe-contract-client | high |
| 6 | `01M7SEWFGWGNN0DGNS7J9C066J` | `mytutoros-web` | engine - failed verdict keeps no output | fe-extraction-and-strip | medium |
| 7 | `01M7SMBYJFKSDA4V63ZZEERWPG` | `mytutoros-web` | human-wait - acceptance exceeds frozen contracts | fe-agent-ui | high |
| 8 | `01M7RPRA7SGT2FGZS558ZH719J` | `mytutoros-agent` | environment - new API has no `/mcp` | agent-foundation-p4 | low |

Records 7 and 8 are **not** NCR-table entries:

- **7** says `fe-agent-ui` cannot be delivered against the pinned contracts: the BE OpenAPI
  (39 paths at the time) has no limits, memory, proposal or question routes, and the Agent
  OpenAPI (12 paths) exposes only threads, runs and job events. Recommendation was to split
  the item into a contract-backed slice now and questions/proposals/memory/limits after BE
  P3 and Agent P5. That needs a human acceptance change; the CTO does not author or loosen
  acceptance. **Still unresolved.**
- **8** says `/agent/ready` returned 503 with `be_mcp: failed` because the new API answered
  `POST /mcp -> 404`; `/agent/health` was ok. Low impact, resolved later when the MCP router
  landed.

Each report carries `what_happened`, `expected`, `observed`, `impact`, `evidence[]` and a
`fingerprint`. Read one with:

```powershell
Get-Content mytutoros-api\context-rail\records\2026-11\01M7RRZM94E1VABB7KEDWJYC9Y.json -Raw | ConvertFrom-Json
```

---

## 6. Document hygiene defects in the NCR log itself

Not engine defects, but they reduce the log's value as evidence:

1. **21 NCRs, 19 headings.** NCR-005/010 and NCR-007/008 share one section each, so
   `grep '^## NCR-'` returns 19 lines for 21 ids and a reader looking for NCR-008 lands on a
   combined entry. (NCR-021 was also missing from the summary table until 2026-11-20 08:04;
   that gap is now closed.)
2. **Status vocabulary is unused.** Nothing is `Proposed` or `Closed`; the proposals live in
   prose inside each entry. There is no way to ask "which of these are fixed".
3. **Filing rule not followed.** 15 of 21 have no report record, including the only Open S1.
4. **Mostly no dates on NCRs.** The summary table has no date column and most entries carry
   no date; a few mention one in prose or evidence, so severity-vs-time and "how long has
   this been open" cannot be answered consistently from the file.
5. **No cost field.** Cost lives in a separate efficiency log keyed by prose, so the two
   documents have to be joined by hand.

---

## 7. What to fix first, ranked by return

| Rank | Change | Removes | Evidence |
|---|---|---|---|
| 1 | Evaluate a closed item's check at its closing commit; keep the candidate and result on the same commit; re-hash or refresh the index stat cache before reporting `stale` | NCR-002, 007, 018 - the rerun fan-out, the candidate binding and the stat-cache false stale | 3.59 verdicts per check that ran; 65 repeat passes |
| 2 | Honour `.gitignore` and exclude generated paths in the freshness scan (or add `exclude` to the check spec) | NCR-001, NCR-021 - 3 runs per Python suite and a false failed FE check after a legitimate build | 15 min for NCR-001; NCR-021 had no rerun |
| 3 | Accept exact index entries containing `[`/`]`, and never redact `input_blobs` | NCR-013, 014 - two 10-minute runs with no proof | 40 min across two items |
| 4 | Keep a bounded output tail on failed `cmd` verdicts | NCR-015 - an unreviewable red gate | 10 min + an unexplained gate entry |
| 5 | Make solo mode able to record a separated review, and let the owner issue a seat token without a terminal round trip | NCR-003, 006 - a human step per item and a dead master board | every item close |
| 6 | Default check in the task preset; allow `todo -> blocked` | NCR-004, 019 - a blocked close and false start records | per seeded item |
| 7 | Make brief, help, parser and doctor agree on effort | NCR-005, 010, 016 - failed commands and honest `unknown` flagged | 3 entries |

Rank 1 and 2 target the largest rerun classes. The 72.5 min timed log understates them
because NCR-007's two full-suite runs were not timed.

---

## 8. What this report does not claim

- No engine change was made, so nothing here is verified fixed.
- The percentages in sections 2 and 9 are reconstructions. Until `check.verdict` carries
  start/finish, no cost figure is instrumented.
- The 5 h 06 m overnight gap is idle machine time and is excluded from all costs.
- Report 7 (fe-agent-ui vs frozen contracts) is an open product-scope question for the
  owner, not an engine bug, and it remains the one item that cannot be closed by any
  amount of tooling work.

---

## 9. 2026-11-20 E2E retrospective and corrective actions

The three-service E2E eventually passed twice per check run (4/4 each; the check command
runs the suite twice with `--runs 2`) on web `2b057e6`, api `2c24ef6`, agent `8e30f2a`, but
the route exposed a sequencing failure: four product defects and several harness defects
were discovered one run at a time, after the component slices were already "done".

### 9.1 Attribution

| Cause | E2E-specific share | What it covers |
|---|---:|---|
| Agent orchestration | 45% | full suite treated as last milestone; one-fix-one-rerun; state and provider not preflighted; repeated serial check runs |
| Code / test design | 35% | missing `ui/context`, sign-in context lifecycle, cross-workspace listing enrollment; specs written against an imagined builder; no state reset; tight timeouts |
| Context Rail | 20% | cache/generated-file freshness, per-slice rerun fan-out, NCR-002 gate semantics |

The program-wide reconstructed split in section 2 remains 40% check/test design, 35% Rail,
25% agent decisions; the 45/35/20 split above is also a reconstruction, not an instrumented
measurement. The difference is scope: section 2 covers all four stores over two days; this
table covers the E2E loop only.

### 9.2 New NCR and reports

- **NCR-021 (S3)** - `next-env.d.ts` is generated and flips between `.next/types` and
  `.next/dev/types`; declared as an input it made a `check:fast` command that exited 0
  produce a verdict with `passed: false` and "the declared inputs changed while the check
  ran". Workaround applied: removed from the five FE check inputs and pinned LF in
  `.gitattributes`. Proposal: support `exclude` in the check spec or ignore generated paths
  in freshness.
- Report `01M7V7J5KMBM3CNWJYAKJ49NSM` (item): the retrospective, root cause and applied
  actions on `fe-three-service-e2e`.
- Report `01M7V7J6B3ZD805HDYFVH8539C` (human-wait): valid provider key, rollback fallback,
  backup/restore and release approval.

### 9.3 Actions applied

| Action | Evidence |
|---|---|
| Walking-skeleton smoke gate: `--smoke` runs preflight plus one real sign-in/shell render | check `fe-three-service-smoke`, verdict `01M7V7FZ9P7KM9DEH4X0DK67QH`, passed/fresh |
| Provider key preflight rejects 401/403 before the suite starts | `scripts/three-service-e2e.mjs` |
| Dedicated `mytutoros_api_e2e` / `mytutoros_agent_e2e` schemas reset by default | `scripts/e2e/reset_databases.py`; explicit URLs disable the reset |
| Warm first-use dev routes; bounded cold-compile and sign-in retries | harness + `tests/e2e/three-service/fixtures.ts` |
| Remove generated `next-env.d.ts` from five FE check inputs; pin LF | check declarations; `.gitattributes` |
| Public listing enrollment and durable enrollment authorized by the BE | `2293a91`, check `be-public-listing-enrollment-tests` |

### 9.4 Rules adopted

1. Walking skeleton green before slice work; smoke target under three minutes.
2. Stop and triage at the first E2E failure: product / harness / environment / Rail, then
   batch fixes and rerun once.
3. Three-run cap without a new class of fix; then reassess or ask the owner.
4. Human inputs first: provider key, rollback policy, release authority.
5. Narrow checks and milestone batching; exclude generated and cached files.
6. Timebox and escalate after three attempts or two hours.

### 9.5 Remaining human inputs

1. A valid `E2E_PROVIDER_KEY`, or an explicit waiver of provider-on.
2. The rollback fallback: the extracted FE needs bearer `/api/v1/auth/token`; `monolith-final`
   exposes cookie `/api/auth/login`, so the fallback is the monolith's own web stack, still
   to be exercised.
3. Backup/restore and deletion-ledger replay on the real local MinIO.
4. Release approval and tag.

The readable retrospective is
[`2026-11-19-e2e-retrospective.md`](2026-11-19-e2e-retrospective.md). No engine change was
made; the Rail items above remain proposals for the owner.

---

## Appendix A - source files

| File | Role |
|---|---|
| `docs/portfolio/program/context-rail-ncr.md` | 21 NCR entries (20 at the 07:10 snapshot plus NCR-021 in section 9) |
| `docs/portfolio/program/efficiency-log.md` | per-incident cost and corrective action |
| `docs/portfolio/program/process-adjustments.md` | applied process changes and pack proposals |
| `docs/portfolio/program/2026-11-19-local-cutover.md` | program scope, milestones, operating rules |
| `*/context-rail/records/2026-11/*.json` | records and verdicts as of section 1; 10 filed reports (8 at the snapshot plus 2 in section 9) |

## Appendix B - how the numbers were produced

```powershell
rail --version
git log --pretty='%s' --since='2026-11-19 00:00'            # 180 commits, 137 bookkeeping, 41 product
# records by kind, across the four stores
Get-ChildItem */context-rail/records/2026-11 -File |
  ForEach-Object { (Get-Content $_ -Raw | ConvertFrom-Json).kind } |
  Group-Object | Sort-Object Count -Descending
# filed reports
Get-ChildItem */context-rail/records/2026-11 -File |
  ForEach-Object { $j = Get-Content $_ -Raw | ConvertFrom-Json
                   if ($j.kind -eq 'report.filed') { $j.id, $j.data.target_class } }
```

Counts are of the store records present on disk at the 08:05+07 snapshot; a record committed
after this file was written is not included. The work window starts at 16:32Z, so records
before that point are counted in the store total but not in the window total.
