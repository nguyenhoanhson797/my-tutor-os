# Testing flake register

Companion to the flaky-test policy in `docs/testing-strategy.md` section (d).
This register holds the **record-first** entries that section requires: one row
per observed flake or bound-kill without a code cause, recorded **before** any
decision about it.

Rules (from section (d), restated so this file stands alone):

- A record states the test, the date, the head, and the run. A later rerun-pass
  does not erase the record; rerun evidence is appended to the row instead.
- **Quarantine threshold:** three or more flakes of one test within 30 days, or
  two bound-kills of one step class, triggers a quarantine review by QA and
  devops, with a named owner recorded.
- **Quarantine form** (only once the threshold is met): a skip or
  expected-failure carrying its reason, date, owner, and tracking reference,
  with an **expiry of at most 30 days**. An expired quarantine reverts to
  failing unless renewed with new evidence.
- Every row below carries a **review-by date**: record date + 30 days. Review
  means: gather rerun evidence, then either fix the cause, escalate to
  quarantine if the threshold is met, or renew the record with new evidence.
- No weakened assertions to cure flakes. A timeout increase requires recorded
  load evidence.

Status vocabulary: `recorded` = occurrence logged, threshold not met, no
skip/xfail anywhere. `quarantined` = threshold met, skip/xfail in place with
expiry. Nothing in the seeded baseline is quarantined.

## Seeded baseline

Source: nightly whole-tree run **48953256323** (2026-12-13; 10807 executed /
10684 passed / 17 failed / 0 errors / 106 skipped), classified in
`triage-d1ii-2026-12-13.md` (D1(ii) triage, item 240 successor). The nightly
head SHA was not captured in `junit.xml`; `da2345ee` is the triage
cross-check main for file existence at classification time.

| # | Test | Date | Head | Run | Owner | Tracking reference | Review by | Status |
|---|---|---|---|---|---|---|---|---|
| 1 | `monolith/application/tests/multi_user/test_calendar.py::test_automation_projection_and_cancellation_enforce_owner_and_workspace` | 2026-12-13 | `da2345ee` (cross-check) | nightly 48953256323 | tutor-devops | triage-d1ii row 7; `failures-extract.txt` | 2027-01-12 | recorded |
| 2 | `monolith/application/tests/runtime/test_api_import_memory_boundary.py::test_api_import_keeps_optional_heavy_dependencies_cold` | 2026-12-13 | `da2345ee` (cross-check) | nightly 48953256323 | tutor-devops | triage-d1ii row 15; `failures-extract.txt` | 2027-01-12 | recorded |
| 3 | `monolith/application/tests/runtime/test_macos_command_launcher.py::test_macos_command_launcher_forwards_home_and_arguments` | 2026-12-13 | `da2345ee` (cross-check) | nightly 48953256323 | tutor-devops | triage-d1ii row 16; `failures-extract.txt` | 2027-01-12 | recorded |
| 4 | `monolith/application/tests/scripts/test_pre_commit_hook.py::test_hook_stops_when_repo_hygiene_fails` | 2026-12-13 | `da2345ee` (cross-check) | nightly 48953256323 | tutor-devops | triage-d1ii row 17; `failures-extract.txt` | 2027-01-12 | recorded |
| 5 | `monolith/application/web/tests/agent-settings.spec.tsx` — suite-level unhandled `act()` error from `features/settings/sections/agent/EnginesWorkspace.tsx:155`, attributed to a different test each run | 2026-12-20 | `4bfb61970` | PR #550 run 50639092747 job 156254968965; run 50638001055 job 156251501613 | tutor-devops | PR #550 CI comment `7888660700`; `logs/` in #550 | 2027-01-19 | recorded |
| 6 | `monolith/application/web/tests/learner-home/agent-home.spec.tsx` — bare `findByText` waits on streaming home-chat turns, attributed to a different test each run | 2026-12-20 | `7b1b13c0` | runs 50644660792, 50638678566, 50602564049, 50138133340 (attempt-1 shard job lists) | tutor-ui (fix) / tutor-devops (register) | 4 failures in 300 attempt-1 shard jobs = 1.33%; 4 of 80 runs = 5.0% | 2027-01-19 | recorded |

### Row notes

1. **calendar** — infrastructure crash, no behaviour assertion reached:
   `RuntimeError: Event loop is closed` in the cron service
   `_changed`/change_notifier during `add_job` (0.106s). Rerun evidence
   2026-12-13 (D1 multi_user slice, #410): standalone pass and file-scope pass;
   not reproduced outside the whole-tree run. Next step: rerun evidence before
   any skip decision.
2. **runtime import-memory probe** — probe subprocess produced no JSON stdout
   (`JSONDecodeError` at `json.loads` of empty output, 2.35s);
   env/load-dependent subprocess boundary probe. Next step: diagnose probe
   stderr in the migration slice before any skip.
3. **runtime macos launcher** — `PermissionError` executing the copied
   `start_mytutoros.command` (file exists at `monolith/application/`) in Linux
   CI tmp; exec-bit/portability of the copied launcher, the forwarding oracle
   itself unreached. Next step: invocation portability (`sh`/chmod) preserving
   the oracle, in the migration slice.
4. **scripts pre-commit hook** — hook stub never ran: `calls` file missing in
   tmp repo fixture; hook-discovery/env dependent. Next step: rerun evidence
   before any skip.
5. **agent-settings suite-level `act()`** — observed **twice on PR #550**, both times as Vitest
   "Unhandled Errors", never as a failed assertion: run 50638001055 job 156251501613 and run
   50639092747 job 156254968965. Each time the suite reported **648 tests passed, 0 failed**
   (59 files passed) and exited 1 only because `tests/setup/rendered.ts:115` turns any React
   `act()` warning into an error. Stack: `dispatchSetState` from
   `features/settings/sections/agent/EnginesWorkspace.tsx:155` — a `setLoad` in an async effect
   that lands after its test finished. Why this is a flake and not this branch's regression:
   the attributed test **differed between the two runs** ("sends the typed endpoint with the
   provider and model" vs "shows the catalog default as the placeholder when nothing is
   inherited"), which is what an error raised after its test ended looks like;
   `EnginesWorkspace.tsx` and `tests/agent-settings.spec.tsx` are **byte-identical to `origin/main`**
   (`git diff` empty) and no file in #550 is imported by either; the same shard **passed twice**
   on the same code in #550 (run 50637155970 job 156248875333, and run 50638001055 job
   156253569467 after retry), and both failures sat on heads whose only change since a green run
   was documentation; the failing run's own `tests/agent-settings.spec.tsx` line still printed
   `✓ (34 tests)`. Related but **not** the same failure:
   `tutor-devops/item533-docs-mail-live-state` run 50638678566 failed shard 1 with a genuine
   assertion in `tests/learner-home/agent-home.spec.tsx` ("starts a new chat with a fresh
   conversation id and brings the cards back") — different file, different symptom, recorded so
   the two are not conflated. Next step: reproduce under load, then give the async effect a
   cancellation guard (or make the act guard scope-aware) rather than loosening the guard.
6. **learner-home agent-home bare `findByText` waits** — the recurrence is at **file level, not per
   test**, which is why this is one row and not four: no single test meets the "three flakes of one
   test in 30 days" threshold. Four failures, each a different arm of
   `tests/learner-home/agent-home.spec.tsx`, each on a head whose only change since a green run was
   unrelated: "posts a home chat turn from a starter prompt and docks the day to" (run 50644660792 @
   `7b1b13c0`), "starts a new chat with a fresh conversation id and brings the cards back" (run
   50638678566 @ `1f5f82ee`), "lists a new chat under History once its first turn has finished" (run
   50602564049 @ `ad6a3c61`), "moves focus to the composer after New chat" (run 50138133340 @
   `88934ff0`). Rate measured by QA over the attempt-1 job lists: **4 agent-home failures / 300
   attempt-1 shard jobs = 1.33%**, and **4 of 80 push runs = 5.0%**. Method note that matters more than
   the number: the default jobs API cannot establish this rate, because attempt 2 replaces attempt 1
   there and the failures vanish — the denominator has to come from
   `actions/runs/{id}/attempts/1/jobs`. Mechanism: the failing waits are bare `findByText` calls
   against testing-library's **1 s default** (this file has 81 `findBy*` and only 3 with an explicit
   timeout), while the neighbouring waits in the same spec pass `{ timeout: 5000 }` (`:559-564`); under
   shard contention a streaming home-chat turn does not settle inside 1 s, so whichever assertion is
   waiting at that moment fails. That is a suite-level load race of the same shape as row 5, and the
   two are kept separate on purpose: different file, different mechanism, no merged counts — remove
   the four arms and `EnginesWorkspace` still fails, and the reverse. Next step: **harden, do not
   quarantine** — give those waits the same explicit 5000 ms the neighbouring arms already use. The
   timeout-increase rule (needs recorded load evidence) is satisfied by the 4-in-300 measurement
   above. Do **not** raise the global 15 s `testTimeout`, and do not skip anything: the home-chat path
   is where the drawer and turn-flow regressions surface first. Caveat carried from QA against our own
   recommendation: a 5 s wait only hides the race if the turn genuinely settles — if an arm is ever
   seen failing at 5 s, that is a **product slowness signal** and comes back to QA rather than raising
   the number again.

## Appending rows

Add a row (or extend one) whenever a flake or bound-kill without a code cause
is observed: test node id, date, head SHA, run link/id, owner, tracking
reference (issue/PR/triage), and review-by = date + 30 days. Update the status
when the threshold is met or the cause is fixed; never delete a row — close it
with the fixing evidence instead.
