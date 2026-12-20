# Item 522 — quiz card stays locked on "Checking..." when the answer POST fails

Branch: `nguyenhoanhson797/item522-quiz-card-submit-failure`
Base: `origin/main` `1eadaa27c1f64831a0391c9b44ba8234813da944`
Code commit (rebased with `git rebase --onto origin/main 5f838812`): `60f84883f8f180cf262b7e4b7cf0e56d8fe603d3`
Evidence commit: this folder on the same branch.

## Root cause (verified on `origin/main` before the fix)

- `monolith/application/web/features/learner-home/useLearnerChat.ts:365-373` (`submitQuiz`) called
  `setMessages(withQuizAnswers(...))` and stored the answers in `quizzes.submitted`, which locks the
  card and makes it show `Checking...`, then called `send(summary, { quizAnswers })`.
- `send` put the structured answers in `inputs.user_turn` (`useLearnerChat.ts:662`) and POSTed
  `/agent/tasks` (`useLearnerChat.ts:666-670`). When that POST rejects (422 `PlatformApiError`, any
  other 4xx/5xx, or a network failure), `send`'s catch (`useLearnerChat.ts:673-676`) called only
  `fail(caught)` (`useLearnerChat.ts:375-387`), which sets the generic chat error and clears busy.
- `failUngradedQuizzes()` was only called after a turn existed (`finishTurn`, `useLearnerChat.ts:509`).
  A rejected POST creates no turn, so the submitted card was never marked failed.
- `QuizCard.tsx` computed `locked = Boolean(submitted) || disabled` (`:60`) and
  `checking = locked && !disabled && !result && !failed` (`:67`). With answers set, no result and no
  `failed`, the card stayed locked on `Checking...` forever: inputs disabled, Submit hidden, only the
  generic red chat sentence ("The tutor could not answer. Please retry.") shown.
- Item 520 (already on this `origin/main` in backend `policy.py`) adds `user_turn` to the backend
  request model, removing the contract 422 for a normal quiz answer. This frontend fix still owns
  the failure path for any rejected POST (422/4xx/5xx/network) so the card can never stick again.

## What changed

| File | Change |
| --- | --- |
| `monolith/application/web/features/learner-home/quizTurns.ts` | Added pure state helpers: `withQuizSubmitFailed` drops the locked answers on the matching live card and sets `failed: true`; `withQuizSubmitFailedState` removes `quizzes.submitted[id]` and sets `quizzes.failed[id]`; `withQuizSubmittedState` stores answers and clears `failed` when a submit or retry starts; `withUngradedFailedState` extracted from the hook; `withQuizAnswers` clears a prior failure and allows a retry to replace a failed card's answers. |
| `monolith/application/web/features/learner-home/useLearnerChat.ts` | `send`'s catch calls `failQuizSubmit(quizId)` when the failed send carried `quizAnswers` (rolls back optimistic lock in messages + `QuizTurnState`, marks failed, then still calls `fail(caught)` for the chat error); `submitQuiz` clears the previous failure and stores the new answers; `poll`'s catch also calls `failUngradedQuizzes()` so a turn read failure cannot leave a card on Checking either. File stays under the 700-line guard (698 lines). |
| `monolith/application/web/shared/chat/QuizCard.tsx` | A failed, unlocked card shows the existing alert `We could not check these answers.` and the existing `Try again` button label (instead of `Submit`); doc comment updated. With answers cleared the existing `locked` logic leaves the fieldset editable and re-locks on resubmit. |
| `monolith/application/web/shared/chat/quiz.ts` | Comment updates for `ChatQuiz.failed` and `QuizTurnState.failed` (rejected submit or turn ended without a verdict). |
| `monolith/application/web/tests/learner-home/quiz-card.spec.tsx` | New vitest coverage (below); existing tests and assertions unchanged. |

**Locale keys:** none added. Reused existing `We could not check these answers.` and `Try again`,
both already present in all 7 locales (`en`, `zh`, `de`, `fr`, `pl`, `uk`, `vi`); i18n audit shows
2839/2839 used keys in every locale.

### Behavior before / after

- **Before, rejected answer POST:** card locked, inputs disabled, no Submit/Retry, footer
  `Checking...` forever; chat shows generic red error; answer cannot be changed or resent.
- **After, rejected answer POST (422/4xx/5xx/network):** optimistic lock rolled back in both the
  message and `QuizTurnState`; card leaves `Checking...`, shows `role="alert"`
  `We could not check these answers.` and a `Try again` button; previously selected radio/text stay
  in the card's local inputs and are editable; editing then pressing `Try again` clears the failure,
  re-locks into `Checking...`, and sends the edited `inputs.user_turn` payload. On success the
  verdicts, feedback, lesson review links and score render as before; verified behavior on success
  is unchanged.

## Tests added (`tests/learner-home/quiz-card.spec.tsx`)

- `QuizCard` — "unlocks a failed submit, keeps the answers editable and offers Try again": failed card
  without locked answers shows the alert, no `Checking...`, enabled radio/textbox, `Try again` sends
  the edited answers + plain-text summary.
- `useLearnerChat quiz turns` — "rolls back a rejected submit in the quiz turn state, then clears the
  failure on retry": 422 `PlatformApiError` rolls back `quizzes.submitted`, sets `quizzes.failed` and
  card `failed`, clears `answers`, keeps busy false and the chat error; resubmit clears `failed`,
  stores the edited answers and attaches the quiz result.
- `a quiz card after a rejected answer submit` — `it.each` over a 422 `PlatformApiError` and a
  network `TypeError` in a rendered `useLearnerChat` + `QuizCard` harness: after the rejected POST
  the card leaves Checking, shows the alert, keeps selections truthy/editable, `Try again` sends the
  edited payload (`choice_id: "o1"`, `text: "sunlight energy"`, summary `1. Oxygen\n2. sunlight energy`),
  clears the alert into `Checking...` while pending, and on the next POST resolving shows the graded
  state (`Score: 1 of 2 correct`, `Correct`/`Partly correct`, result summary).

## Measured checks (heavy slot, 20 Dec 2026, all hidden spawns)

| Stage | Result | Log |
| --- | --- | --- |
| `npm ci` | exit 0; added 1205 packages, audited 1206 packages in 11m (404/security audit warnings only) | `logs/npm-ci.txt` |
| `npm run typecheck` | exit 0; route types generated, types generated successfully | `logs/typecheck.txt` |
| Targeted vitest (`npm run test:unit -- tests/learner-home tests/tutor tests/learner-player`) | exit 0; **36 test files passed (36), 440 tests passed (440)**, 53.18s. Includes required `tests/learner-home/quiz-card.spec.tsx`, `use-learner-chat.spec.tsx`, `quiz-contract.spec.ts`, `tests/tutor/lesson-quiz-card.spec.tsx`, `tests/tutor/transcript.spec.tsx`, plus every spec in `tests/learner-home` (22 files), `tests/tutor` (9 spec files), `tests/learner-player` (5 spec files) | `logs/vitest-targeted.txt` |
| `npm run lint` | exit 0; 0 errors, 111 warnings (all pre-existing outside the changed files; no warnings in the 4 changed source files) | `logs/lint.txt` |
| `npm run build` | exit 0; production standalone build; embedded `NEXT_PUBLIC_BUILD_COMMIT=60f84883f8f1` matches code HEAD `60f84883f8f1…` | `logs/build.txt` |
| `npm run perf:check` | exit 0; all 9 route rows OK; `scripts/route_budgets.mjs` has zero diff from `origin/main` (constants unchanged) | `logs/perf-check.txt` |
| Static guards | `git diff --check` clean; `feature-boundaries.mjs` 47 known edges / 0 new; `file-size.mjs` 711 files / 0 over 700; `build-tokens.mjs --check` up to date; `i18n_parity.mjs` OK; `i18n_audit.mjs` 2839/2839 used keys in all 7 locales (existing 14-file literal findings only) | `logs/static-checks.txt` |

### Perf budget table (constants unchanged)

| Route | Measured raw production JS | Budget | Result |
| --- | ---: | ---: | --- |
| `/learn/today` | 131 KB | 214 KB | OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 256 KB | 321 KB | OK |
| `/settings/[section]` | 111 KB | 117 KB | OK |
| `/discover` | 45 KB | 45 KB | OK (unchanged at ceiling) |
| `/create/courses/[courseId]/[tab]` (builder) | 260 KB | 1230 KB | OK (≤ 1230 KB) |
| `/learn/courses` | 35 KB | 37 KB | OK |
| `/learn/progress` | 15 KB | 15 KB | OK (unchanged at ceiling) |
| `/learn/planner` | 63 KB | 65 KB | OK |
| `root-app-shell` | 689 KB | 1369 KB | OK |

## Headless render + keyboard proof (`browser-evidence.mjs`, `browser-evidence.json`)

Served production artifact `monolith/application/web/.next/standalone/server.js` on loopback
(pid `20844`, port `49199`; exited and port free after run; server output in
`logs/browser-server.txt`). Route: `/learn/courses/e1/lessons/l1?mode=tutor` at 1440x900 and
390x844. Seed-mocked API: every `/api/v1/**` request fulfilled by Playwright from the fixture in
the script; `MYTUTOROS_API_BASE_URL=http://127.0.0.1:9`; zero fallback/unmatched API calls; no real
backend/DB/Docker/owner data. Chromium launched explicitly with `chromium.launch({ headless: true })`.

Each viewport ran both failure modes: first answer POST fulfills HTTP 422 with
`{code:"validation_error",message:"Validation error",details:{}}`, and first answer POST aborts as a
network failure (`route.abort("failed")`). Then the learner edits and presses `Try again`; the second
POST resolves `{id:"task-retry-1"}`, its events poll returns `content` + `quiz_result`, and the
stored lesson thread refreshes with the grading turn.

| Viewport | Failure mode | Failure state: alert + no Checking + editable + Try again | Edited resubmit payload | Success state: score + verdicts + review links + locked | Keyboard + focus visible | Horizontal overflow | Console/page errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440x900 | 422 `PlatformApiError` | PASS (`We could not check these answers.`, status null, Carbon dioxide checked, `sunlight` editable, Try again enabled) | PASS (`1. Oxygen\n2. sunlight energy`; `o1` + `sunlight energy`) | PASS (`Score: 1 of 2 correct`, `Correct`, `Partly correct`, feedback, 2 review links, inputs disabled, no Submit/Try again) | PASS (8 targets, all 2px outline + box-shadow) | none (`1440/1440`) | 0 unexpected; 0 page errors (raw: 1 intended 422 failed-resource line) |
| 1440x900 | network abort | PASS | PASS | PASS | PASS | none (`1440/1440`) | 0 unexpected; 0 page errors (raw: 1 intended `net::ERR_FAILED` line) |
| 390x844 | 422 `PlatformApiError` | PASS | PASS | PASS | PASS | none (`390/390`) | 0 unexpected; 0 page errors (raw: 1 intended 422 failed-resource line) |
| 390x844 | network abort | PASS | PASS | PASS | PASS | none (`390/390`) | 0 unexpected; 0 page errors (raw: 1 intended `net::ERR_FAILED` line) |

Keyboard path (identical at both widths): press `Tab` repeatedly until the first radio `Oxygen`
focused -> `ArrowDown` selects `Carbon dioxide` -> `Tab` to the textarea -> type `sunlight` -> `Tab`
to `Submit` -> `Enter` (rejected) -> after the failure, `Tab` from the page start to the checked
radio `Carbon dioxide` -> `ArrowUp` selects `Oxygen` -> `Tab` to the textarea -> `Control+A`, type
`sunlight energy` -> `Tab` to `Try again` -> `Enter` (accepted and graded). Every reached target
radio, textarea, `Submit` and `Try again` button reported `focusVisible: true` (solid 2px outline
and box-shadow present). Tab stops recorded in JSON: 12 (or 7 at 390) to the radio group, 21 (12 at
390) after the failure to re-enter it, and 1 step each to textbox/buttons.

### Screenshots (`docs/evidence/item522/screenshots/`)

| File | What it shows |
| --- | --- |
| `quiz-422-failure-1440.png` / `quiz-422-failure-390.png` | 422 failure state in the lesson/tutor page: card alert `We could not check these answers.`, `Carbon dioxide` selected, `sunlight` retained in editable textarea, `Try again` button; no `Checking...` |
| `quiz-422-failure-card-1440.png` / `quiz-422-failure-card-390.png` | Card close-up of the same 422 failure state (alert + editable answers + `Try again`) |
| `quiz-422-success-1440.png` / `quiz-422-success-390.png` | Success after retry: verdicts, feedback, two `Review in the lesson` links, `Score: 1 of 2 correct`, card locked |
| `quiz-422-success-card-1440.png` / `quiz-422-success-card-390.png` | Card close-up of the graded state after resubmit (edited `Oxygen` + `sunlight energy`) |

## RAM samples per stage

Sampled with `(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB`; gate floor 3.0 GB,
and every sample was above it (`logs/ram-samples.txt`):

| Stage | Free physical RAM |
| --- | ---: |
| before `npm ci` | 6.03 GB |
| before `npm run typecheck` | 5.87 GB |
| before targeted vitest | 6.23 GB |
| before `npm run lint` | 6.15 GB |
| before `npm run build` | 6.53 GB |
| before `npm run perf:check` | 6.59 GB |
| before first browser attempt | 6.75 GB |
| before browser rerun 1 / rerun 2 / rerun 3 | 6.98 / 6.95 / 6.96 GB |
| before browser run on standalone server | 6.93 GB |
| after heavy stages / teardown check | 6.93 GB |

(The first three browser attempts failed on fixture selector/shape mistakes in the evidence script
itself — missing `/ui/bootstrap` mock and an `aria-label` selector for a region named by
`aria-labelledby`, then a `:disabled` fieldset check — each fixed in the script and the final
standalone run is green; no product code changed after the build.)

## Limits / deviations

- API is seed-mocked in Playwright as required; no real backend, database, Docker stack or owner
  data was contacted. The browser console raw list contains exactly the deliberate failed answer
  POST resource entries (422 or `net::ERR_FAILED`, matching the scenario); they are recorded as
  expected and excluded from the unexpected-console check. All other console and page errors are 0.
- Local vitest was targeted to the three related directories (`tests/learner-home`, `tests/tutor`,
  `tests/learner-player`: 36 files, 440 tests); the full vitest suite was not run locally and is left
  to CI. Local `lint`/`typecheck`/`build` all ran green.
- Browser proof exercised the lesson/tutor stored quiz card (shared `QuizCard` + `useLearnerChat`
  hook). Home chat and the read dock use the same hook/card and are covered by the targeted vitest
  specs (`agent-home`, `lesson-quiz-card`, `tutor-dock` included in that run), not a separate
  browser drive.
- The production server was started as `.next/standalone/server.js` (the build script packages
  static/public assets into it); `next-env.d.ts` was restored to its committed bytes after build.
- Route budget constants in `monolith/application/web/scripts/route_budgets.mjs` are unchanged;
  `/discover` (45/45 KB) and `/learn/progress` (15/15 KB) did not grow; builder measured 260 KB
  against its 1230 KB budget.
- No new locale strings were added; existing keys reused in all 7 locales. Backend contract item
  520 is untouched. No push/PR/merge from this worker until the evidence commit is in place.

## Teardown verification (heavy stages)

- Spawned server PIDs from evidence runs: `14084`, `2356`, `17216`, `19664`, `20844` — all confirmed
  not running (`Get-Process -Id` empty); ports `57271`, `58267`, `59119`, `52086`, `49199` no longer
  listening.
- No Playwright/Chromium or Next/node process from this work remains; the only node seen at the
  teardown check was the short-lived check command itself.
- Tree: only `docs/evidence/item522/` untracked before the evidence commit; code tree clean at
  `60f84883f8f180cf262b7e4b7cf0e56d8fe603d3`. Heavy stages complete; free RAM 6.93 GB at teardown
  check (final post-CI sample reported in the worker completion message).
