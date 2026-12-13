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

## Appending rows

Add a row (or extend one) whenever a flake or bound-kill without a code cause
is observed: test node id, date, head SHA, run link/id, owner, tracking
reference (issue/PR/triage), and review-by = date + 30 days. Update the status
when the threshold is met or the cause is fixed; never delete a row — close it
with the fixing evidence instead.
