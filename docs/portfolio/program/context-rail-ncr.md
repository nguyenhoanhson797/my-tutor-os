# Context Rail NCR log

Non-conformance reports for the Rail engine, pack, workflow and CLI found during the local
cutover. Add a new `NCR-###` entry whenever a Rail behavior causes a wrong gate, repeated
work, a blocked write or a misleading result. File a `rail loop report` for every S1/S2
finding and link its id here.

Severity: **S1** blocks progress, **S2** causes repeated work or a wrong gate, **S3**
usability/docs. Status: **Open**, **Workaround**, **Proposed**, **Closed**.

| ID | Severity | Area | Status | Summary | Rail report |
|---|---|---|---|---|---|
| NCR-001 | S2 | Check freshness | Workaround | Ignored `__pycache__` files count as untracked inputs | `01M7RRTKSNF28SAHSCXKKP29BS` |
| NCR-002 | S2 | Gate | Open | A done item's check is evaluated against HEAD and goes stale after later work | `01M7RRZM94E1VABB7KEDWJYC9Y` |
| NCR-003 | S1 | Solo review | Workaround | `cto` may not review, `reviewer` is not the lead; only `--actor human` can record a verdict | `01M7QR1PGE2G0HP0HKGZFF6NSH` |
| NCR-004 | S2 | Pack seeding | Workaround | Seeded child tasks have no Check, but `item_done` refuses an empty required set | not filed; pack proposal |
| NCR-005 | S3 | CLI docs | Workaround | Work brief puts `--duration`/`--usage` on `loop candidate`; the result command rejects them, and the help omits the result-body effort block | not filed |
| NCR-006 | S1 | Seat session | Open | A tokenless agent cannot open `portfolio-lead`; `rail seat open` itself requires a session | not filed |
| NCR-007 | S2 | Check binding | Workaround | The candidate and result must name the same commit; a store-only commit can become the latest candidate and make an older result look stale even when the code tree is unchanged | related to NCR-002 |
| NCR-008 | S2 | Check run | Workaround | `check run --worktree` uses the fresh worktree environment; an env failure is recorded as the latest verdict and can hide a good verdict | not filed |
| NCR-009 | S3 | CLI UX | Workaround | `check declare` requires `--expect absent` even though the help says `--expect` is optional on create | not filed |
| NCR-010 | S3 | Result effort | Workaround | `--set duration_s` is refused as engine-owned; the result body leading block is the only documented path, but the CLI help does not say so | related to NCR-005 |
| NCR-011 | S2 | Parallel work | Workaround | Two managers share one checkout/venv; a `uv`/pytest run collided on the venv lock and one check failed, then had to rerun | not filed; process proposal |
| NCR-012 | S3 | Live E2E fixture | Workaround | A repeated local live E2E hit the BE signup rate limit (`429`, `retry_after_seconds: 1936`); the Agent check also failed once while a live E2E ran in the same environment, then passed on a clean rerun | not filed; fixture note |
| NCR-013 | S2 | Check output redaction | Workaround | On Windows, `SESSIONNAME=Console` matches the secret-name regex (`SESSION`), so `rail check run` redacts "Console" in paths: `features/operator/OperatorConsole.tsx` becomes `features/operator/Operator[redacted].tsx` and the verdict validator rejects it as a glob | report `01M7S0NNTMXHH0F2YPS0EZT165` |
| NCR-014 | S2 | Check inputs | Workaround | A tracked path containing `[`/`]` (a Next.js dynamic route segment) is rejected as a glob in `verdict.input_blobs`, so any check with `app/**` can never record a verdict | report `01M7SEWER0485REVFCVYPQ4Y8X` |
| NCR-015 | S2 | Check output | Open | A failed `cmd` verdict keeps no output, so the failing step cannot be reviewed or reproduced; one FE run failed and then passed on the identical tree | report `01M7SEWFGWGNN0DGNS7J9C066J` |
| NCR-016 | S3 | Doctor / effort | Workaround | The `effort_unreported` fix text accepts `usage: {tokens: unknown}`, but the doctor only accepts a numeric usage value, so a truthful "unknown" result still warns | not filed; docs/doctor mismatch |
| NCR-017 | S3 | Budgets | Workaround | The profile attempt allowance (1) is compared with an item's attempt count, so a second partial slice warns `attempts 2 exceed the budget of 1` even when the item budget is 4; the owner split the remaining work into bounded items on 2026-11-19 | not filed; profile/item budget mismatch |
| NCR-018 | S3 | Check freshness | Workaround | A just-run passing verdict reports `freshness: stale` after the check touched its inputs with identical bytes but new mtimes; committing any record refreshes the index stat cache and the same verdict reads fresh | not filed; freshness UX proposal |
| NCR-019 | S3 | Workflow | Workaround | The default workflow refuses `todo -> blocked` (`allowed: doing, dropped`), so a deferred item needs a false `doing` move and two status records | not filed; workflow/CLI proposal |
| NCR-020 | S3 | Check naming | Workaround | A check cannot use its item's slug: declaring `fe-three-service-e2e` fails `CONFLICT: the slug matches 2 documents`, so the check must be renamed with a `-check` suffix | not filed; naming/CLI proposal |
| NCR-021 | S3 | Check inputs | Workaround | `next-env.d.ts` is generated and flips between `.next/types` and `.next/dev/types`; declaring it as an input makes a `check:fast` command that exited 0 produce a verdict with `passed: false` and "the declared inputs changed while the check ran" | not filed; exclude/generated-input proposal |

## NCR-001 - ignored caches counted as untracked check inputs

- Area: `check run`, untracked-input scan.
- Observed: a `cmd` check with `app/**`, `tests/**`, `migrations/**` inputs passed but
  reported `freshness: untracked` because pytest left ignored `__pycache__` files in those
  globs. The scan walks the worktree and does not consult `.gitignore`.
- Expected: ignored build caches do not affect freshness, or a check can declare excludes.
- Impact: three non-live suite runs for the same proof.
- Workaround: the check command deletes `__pycache__` and `.pytest_cache` after pytest, or
  delete the caches after committing the verdict; freshness is recomputed live, so the
  verdict flips to `fresh` without rerunning the suite.
- Proposed: honour `.gitignore` in the untracked scan, or add `exclude` to the check spec.
- Evidence: Agent check `agent-p4-tests`; `git status --ignored` shows `app/**/__pycache__`.
  On 2026-11-19 the BE `be-ui-context-tests` verdict was `untracked` until the caches were
  deleted after the record commit; eight other BE checks flipped from `untracked` to
  `fresh` the same way with no rerun.

## NCR-002 - done item check follows HEAD

- Area: `rail gate`, item-done proof.
- Observed: `be-foundation-and-slice-1` was closed with a fresh check. The next BE item
  changed `app/` and `tests/` in the same checkout, and `rail gate` reported
  `gate_bypassed`: the closed item's check was stale against the new tree.
- Expected: a closed item is judged at its closing commit; later work is proved by that
  item's own checks, or the close check is explicitly rerun at milestone integration.
- Impact: a red gate on a legitimate close and a forced rerun that binds old proof to
  unrelated code.
- Workaround: rerun the closed check only at milestone integration, or keep its inputs
  narrow to the item's code area.
- Proposed: evaluate the closing check at the closing commit; document the milestone
  integration check as the superseding proof.
- Evidence: `rail gate` in `mytutoros-api`; report `01M7RRZM94E1VABB7KEDWJYC9Y`.

## NCR-003 - solo review cannot be recorded by a reviewer

- Area: solo-mode permissions.
- Observed: `rail --actor cto loop review` refuses because the `cto` profile excludes
  `review`; `rail --actor reviewer loop review` refuses because solo mode lets only the
  lead execute; the item-done gate then refuses without a review.
- Expected: a separated reviewer identity can record a review in a solo store, or the
  engine accepts a human-recorded verdict that names the reviewer.
- Impact: every item close needs a human-only step; the owner delegated review recording
  for this program.
- Workaround: the owner records `--actor human loop review` after reading the reviewer note.
- Proposed: a reviewer seat or an explicit review delegation for solo stores.
- Evidence: BE report `01M7QR1PGE2G0HP0HKGZFF6NSH`; `loop review` refusals in BE and Agent.

## NCR-004 - seeded task has no check

- Area: child pack/charter seeding.
- Observed: Agent P4, FE extraction and FE contract client started with no Check. The
  `item_done` gate refuses "no checks were selected; an empty required set never passes".
- Expected: every seeded task carries a runnable default check, or the gate says the task
  is not closeable until a check is declared.
- Impact: a blocked close and a manual check declaration for each item.
- Workaround: the component CTO declares a non-acceptance `cmd` check and runs it.
- Proposed: add a default repo test command to the task preset when the child charter is
  created; require the charter author to replace it with the item's real proof.

## NCR-005 / NCR-010 - result effort flags and body block

- Area: `loop result`, CLI help and work brief.
- Observed: the brief puts `--duration`/`--usage` on `loop candidate`; the worker tried the
  same flags on `loop result`, and the CLI rejects both there. `--set duration_s=...` is
  refused as engine-owned. The gate warning says to put `duration_s` and `usage` in the
  result body's leading block, but the CLI help does not.
- Expected: one documented way to record effort on a result.
- Workaround: record effort on `loop candidate` (`--duration`, `--usage`) and add a leading
  effort block to the result body for new results.
- Proposed: add the flags to `loop result`, or document and validate the result-body effort
  block explicitly in the CLI help.

## NCR-006 - tokenless agent cannot open the master seat

- Area: seat sessions, role-mode store.
- Observed: `rail seat open portfolio-lead --print-env` refuses with `SESSION_REQUIRED`
  ("a tokenless caller may only read; open a seat session to write"), and `--actor human`
  is refused in role mode. `rail seat show portfolio-lead` is outside anonymous reach.
- Expected: the owner can open a session from a terminal/UI and hand the environment to the
  agent without a circular dependency.
- Impact: the master board cannot be updated from the agent shell; child stores carry the
  truth until the owner supplies a token.
- Workaround: the owner runs `rail seat open portfolio-lead --print-env` and writes the
  one-time token to a local file for the agent.
- Proposed: document the human handoff in the portfolio skill, or add a one-time
  `rail seat token --seat portfolio-lead` command that the owner can issue.

## NCR-007 / NCR-008 - commit binding and worktree check

- Area: check verdict binding, `check run --worktree`.
- Observed: NCR-007 - the passing verdict was bound to `1af73ae`, whose application tree is
  identical to the merge `2761180`; the result body named the merge while its structured
  candidate was `1af73ae`, and the gate refused until both were recorded at the same store
  commit. NCR-008 - a clean worktree at `2761180` failed for missing local environment, and
  that failure became the latest verdict, hiding the good one.
- Expected: the candidate and result name the same commit, or both bind to a tree hash; an
  environment probe failure is separate from the gate verdict.
- Workaround: record the candidate and result at the same store commit; run the check last
  on the exact final candidate; do not record environment failures as check verdicts.
- Proposed: NCR-007 - keep the candidate and result on the same commit, or bind both to a
  tree hash. NCR-008 - add a separate `environment` check mode and never let an environment
  probe replace a code verdict.
- Evidence: Agent P4 records `01M7RS703ATB1V0SG2H42NJGMD` (fresh at 1af73ae),
  `01M7RT8DV8GW26R6YN52Q18R6Z` (worktree failure at 2761180), result
  `01M7RTP8P84AMGGHY56B1PNY02` (`candidate_commit: 1af73ae`).

## NCR-009 - create requires `--expect absent`

- Area: `check declare` CLI.
- Observed: the help says `--expect` is optional on create; the command fails with
  "the following arguments are required: --expect" until `--expect absent` is supplied.
- Expected: the help and the parser agree.
- Workaround: pass `--expect absent` on create.
- Proposed: make `--expect` optional on create or correct the help.

## NCR-011 - parallel managers share one checkout and venv

- Area: component worktrees, check execution.
- Observed: two BE workstreams used the same checkout and `.venv`; a `uv`/pytest run hit a
  venv lock collision and one check failed before the rerun passed.
- Expected: each item has its own worktree and environment, so checks do not contend or
  see another item's uncommitted files.
- Impact: a failed check record and a rerun; the candidate tree was not at fault.
- Workaround: one item, one worktree; serialize checks that share an environment.
- Proposed: make the component-manager brief create the worktree before the first edit,
  and add a `--worktree` check example.

## NCR-012 - local live E2E hits the signup rate limit

- Area: BE auth limiter, local three-service E2E fixture.
- Observed: a second live run inside the limiter window failed with `429 rate_limited`
  and `retry_after_seconds: 1936`; the Agent non-live check failed once while a live
  E2E used the same environment, then passed `326 passed` on a clean rerun.
- Expected: the local fixture can be reset between runs, or the E2E documents the reset
  step; checks and live runs do not share a mutable environment.
- Impact: one failed check verdict, one failed live run and a 32-minute wait if the
  limiter is not reset.
- Workaround: delete `mt:rl:signup-ip:127.0.0.1` and `mt:rl:login-ip:127.0.0.1` from
  Redis DB 14 (`docker exec mytutoros-api-redis-1 redis-cli -n 14 DEL ...`) before a
  repeat; serialize live E2E and check runs.
- Proposed: add a documented E2E reset script and a test-only limiter toggle.

## NCR-013 - `SESSIONNAME=Console` redacts paths in check verdicts

- Area: `rail check run`, `runner/run.py` secret redaction, Windows.
- Observed: `SESSIONNAME` is a standard Windows variable with the value `Console`. The
  secret-name regex matches `SESSION`, so the runner replaces every `Console` substring
  in the captured output. A worktree check turned
  `features/operator/OperatorConsole.tsx` into `features/operator/Operator[redacted].tsx`;
  the verdict validator then rejected the path as a glob and recorded no verdict even
  though the check commands passed.
- Expected: only values of variables that actually hold secrets are redacted, and the
  structured `input_blobs` paths used for freshness are never rewritten.
- Impact: a correct `fe-strip-check-fast`/`fe-strip-build` run produced no proof and had
  to be repeated; the item could not close on the candidate.
- Workaround: `Remove-Item Env:SESSIONNAME` and run `rail --no-daemon check run ...` in
  the same shell.
- Proposed: exclude `SESSIONNAME` (and the interactive `SESSION` name) from the
  secret-name regex, or allow-list known-safe system variables; apply redaction to
  human-readable stdout/stderr only, not to `input_blobs` keys.

## NCR-014 - a bracketed tracked path is rejected as a glob

- Area: `check run`, verdict validation (`verdict.input_blobs` plain-path rule).
- Observed: `fe-contract-check-fast` declared `app/**`. Ten tracked files under `app/` have
  bracketed Next.js dynamic segments (`[courseId]`, `[tab]`, `[listingId]`, `[lessonId]`,
  `[enrollmentId]`, `[token]`, `[id]`, `[pathId]`, `[section]`). The runner matched them and
  the validator refused the whole payload:
  `verdict.input_blobs must be a plain path, not a glob:
  'app/(create)/create/courses/[courseId]/[tab]/page.tsx'`. The check had never recorded a
  verdict since it was declared.
- Expected: a path taken from the git index is a plain path even when it contains `[` or
  `]`, which are legal in git and in Next.js routes. The plain-path rule should apply to
  declared globs, or the validator should accept a key that is an exact index entry.
- Impact: two full `npm run check:fast` runs produced no proof; the contract item could not
  close until the declaration changed.
- Workaround: declare the explicit page list the strip checks already use instead of
  `app/**`; the ten route wrappers stay outside the check inputs and are covered by the
  production build and the three-service E2E.
- Proposed: accept an exact index entry regardless of glob characters, or add an `exclude`
  list to the check spec so `app/**` can skip the dynamic route wrappers.
- Evidence: `context-rail/checks/fe-contract-check-fast.md`; `git ls-files` bracketed paths;
  report `01M7SEWER0485REVFCVYPQ4Y8X`.

## NCR-015 - a failed verdict keeps no output

- Area: `check run`, verdict record.
- Observed: `fe-strip-check-fast` recorded `passed=false, exit=1, reason "the command exited
  1"` at commit `83321e8`. The verdict keeps no stdout/stderr, so the failing step could not
  be identified. The identical command then passed twice at the same tree: once as
  `fe-strip-check-fast` through the rail (`01M7SES0NYY43890XVM1C3KTNS`) and once under the
  sibling `fe-contract-check-fast` check (`01M7SDJCR3J9Z8285E5ZEPFKY2`). A manual `build` +
  `typecheck` + `check:fast` also passed.
- Expected: a failed required check is reviewable. Keep a bounded output tail (or a log
  path) on the verdict, and say in the reason when a failure carries no evidence.
- Impact: one unexplained red verdict on a required check and one 10-minute rerun; the gate
  now shows the passing verdict, but the failure cannot be explained away with evidence.
- Workaround: rerun the check and disclose both record ids in the producer result.
- Proposed: store the last N KiB of stdout/stderr on `cmd` verdicts, and mark a verdict
  `unevidenced` when a non-zero exit has no captured output.
- Evidence: failed record `01M7SD1KVC2CCM1VD90ES9K2Z8`; passing records
  `01M7SES0NYY43890XVM1C3KTNS` (`fe-strip-check-fast`), `01M7SDJCR3J9Z8285E5ZEPFKY2`
  (`fe-contract-check-fast`); report `01M7SEWFGWGNN0DGNS7J9C066J`.

## NCR-016 - the effort rule accepts `unknown` in text, not in the doctor

- Area: `rail gate` doctor, `_effort_issues`.
- Observed: two results declare `duration_s: 5100`/`13125` and `usage: {tokens: unknown}`,
  which is exactly what the `effort_unreported` fix text allows when the harness reports no
  token count. The doctor still warns, because it requires at least one numeric usage value.
- Expected: a result that states its duration and marks the token count `unknown` is not
  flagged, or the fix text says a numeric counter is required.
- Impact: a warning on a truthful result and a temptation to invent a token number or
  re-record the result for a cosmetic gap.
- Workaround: leave `tokens: unknown` and accept the warning; the item gate still passes.
- Proposed: treat `usage: {tokens: unknown}` as reported when `duration_s` is present, or
  change the fix text to require a numeric `requests` counter.
- Evidence: doctor `src/context_rail/doctor/checks.py` (`_effort_issues`); results
  `01M7SEX08SF6B613736MJKR1W9` and `01M7SEWZK54WEDAQ27YRXT0RMH`.

## NCR-017 - profile attempt budget warns against item attempts

- Area: `loop candidate` / `loop result` budget warning.
- Observed: the Agent item charter sets `budgets.item.attempts: 4`, while the CTO profile
  sets `budgets: {attempts: 1}`. Recording the second partial slice of the item
  (`01M7T1H7ZGX5EN9JGER2D0RPR5`, attempt 2) printed
  `attempts 2 exceed the budget of 1`. The candidate and check were accepted, the item
  stayed `doing`, and no budget was changed.
- Expected: item attempts are compared with the item budget, or the profile allowance is
  labelled per work cycle and shown separately. A multi-slice item should not warn at
  attempt 2 of 4.
- Impact: a misleading warning on the second and later slices of a long item; it invites an
  agent to stop early or to ask a human to raise a budget that is not actually exhausted.
- Workaround: read the warning, check `budgets.item.attempts` in the charter, continue while
  that budget has room, and note the discrepancy in the result. On 2026-11-19 the owner split
  the remaining BE, Agent and FE scope into bounded follow-on items, each with its own
  attempt budget; the exhausted parent items stay as umbrellas.
- Proposed: compare item attempts with `budgets.item.attempts`; or rename the profile field
  to `attempts_per_cycle` and report both counters. State in the warning which budget it
  evaluated.
- Evidence: `mytutoros-agent/context-rail/charter.md` (`attempts: 4`);
  `context-rail/workspace/cto/profile.md` (`budgets: {attempts: 1}`);
  `mytutoros-agent/context-rail/records/results/default/agent-parity-and-security-p5/01M7T1H7ZGX5EN9JGER2D0RPR5.md`
  (attempt 2, warning quote).

## NCR-018 - a passing verdict reads stale after the check touched its inputs

- Area: `check run` freshness, index stat cache.
- Observed: after committing the 59-path FE pin `dfefbce`,
  `rail check run fe-agent-check-fast` returned `passed: true, freshness: stale`
  (verdict `01M7SZT6C0K9QAMEP74VNQKD76`). The check command touched its inputs with
  identical bytes but new mtimes while the verdict record was untracked. Committing the
  record refreshed the index stat cache and `rail read status` showed the same verdict as
  fresh without rerunning the check. The same pattern appeared earlier with
  `01M7SV3BNWAQCFM79BJK0XBTS7`.
- Expected: a content-identical stat change does not read `stale`; re-hash the input or
  refresh the index stat cache before reporting stale.
- Impact: a misleading result that can trigger a repeat run or a refused gate read. This run
  cost a status re-read and a commit; earlier the same read was reported stale.
- Workaround: commit the record (which refreshes the index) or run
  `git update-index --refresh`, then read `rail read status`; do not rerun the check.
- Proposed: re-hash an input whose content still matches its index OID, or refresh the index
  stat cache after a check command; do not add an `uncommitted` state for this case.
- Evidence: commit `dfefbce`; verdict `01M7SZT6C0K9QAMEP74VNQKD76`; the later
  `chore: record the FE check at the 59-path contract pin` commit; earlier
  `01M7SV3BNWAQCFM79BJK0XBTS7`; efficiency log stat-cache row.

## NCR-019 - a deferred item cannot move from todo to blocked

- Area: default workflow transitions, `rail change move`.
- Observed: after the owner deferred the Agent builder item and the FE proposals item, the
  direct move `todo -> blocked` was refused:
  `transition 'todo' -> 'blocked' is not allowed in workflow 'default'; allowed: doing, dropped`.
  Each item had to be moved to `doing` first and then to `blocked`, recording a false start
  and two status records per item.
- Expected: a `todo` item can be deferred to `blocked` (or the workflow offers a `defer`
  action) without claiming work started.
- Impact: four status records (two per item) and a misleading `doing` event in the history
  of two deferred items; the rail overview briefly showed them as active.
- Workaround: move `todo -> doing -> blocked` with the returned etag; record the owner's
  deferral reason in the resolution.
- Proposed: allow `todo -> blocked`, or add a `rail change defer <item> --reason ...`
  transition that stays out of the active queue.
- Evidence: refusals on `agent-builder-parity-and-proposals` and `fe-agent-proposals`;
  status records `01M7T9V1P5DW93VS5B5CHKW7JC`, `01M7T9VAM5M8P3STAP5S40CERA`,
  `01M7T9V2WEQ8SZTARX0NY7BGZZ`, `01M7T9VB53KG4F1ZZ5AWNEZJHF`.

## NCR-020 - a check cannot use its item's slug

- Area: `check declare`, slug uniqueness across primitives.
- Observed: declaring a check named `fe-three-service-e2e` for the item of the same slug
  failed with `CONFLICT: the slug matches 2 documents`. The check was renamed
  `fe-three-service-e2e-check`, which required a new declaration, a new verdict record and
  a result note.
- Expected: a check and an item can share a slug in different primitives, or the CLI/help
  states the required suffix and derives it from `--for <item>`.
- Impact: one refused declaration and a rename on the first natural check name for an item;
  every item's obvious check name fails the same way.
- Workaround: suffix the check with `-check` and keep `verifies: ['[[<item>]]']`.
- Proposed: namespace slugs by primitive, or add `rail check declare --for <item>` that
  derives a unique slug and the `verifies` link.
- Evidence: refusal on `fe-three-service-e2e`; check `fe-three-service-e2e-check`;
  verdict `01M7TKGFCATNZR95PSSMAS7D9N`.

## NCR-021 - generated files are unstable check inputs

- Area: `check run`, declared inputs and freshness.
- Observed: `next-env.d.ts` is rewritten by Next on every build/typecheck and alternates
  between `import "./.next/types/..."` and `import "./.next/dev/types/..."`. Declared as an
  input, it made a `fe-agent-home-check-fast` run whose command exited 0 produce a verdict
  with `passed: false` and the reason "the declared inputs changed while the check ran:
  next-env.d.ts". Pinning the file to LF did not stop the content flip.
- Expected: a check can exclude generated files, or freshness uses content that generated
  commands do not rewrite (the imported `.next` target is not product source).
- Impact: one false failed check and a near rerun loop; the five FE checks all declared the
  generated file.
- Workaround: remove `next-env.d.ts` from the five FE check inputs and keep the generated
  file out of the proof; record it in `.gitattributes` as LF.
- Proposed: support `exclude` in the check spec, or exclude generated/ignored paths from the
  freshness scan by default.
- Evidence: `fe-agent-home-check-fast` verdict `01M7V00WEG3QG704D879F423KF`; check
  declarations `fe-agent-*-check-fast`, `fe-contract-check-fast`, `fe-strip-*`.
