# Item 474 PR-C evidence - item 483 (lesson Guided/Read split, deferred react-markdown, non-blocking /lesson-settings)

Branch: `nguyenhoanhson797/item474-prc-lesson-faces`. Worktree: `D:/orca/workspaces/my-tutor-os/mako`. PR #550.

**Base.** `origin/main` advanced three times during this slot, so the branch was rebased three times. Each rebase used an
explicit fork point, never a bare `git rebase origin/main`:

| Rebase | Command (fork point = the branch's own previous base) | New `origin/main` |
|---|---|---|
| 1 | `git rebase --onto origin/main d3bd6c37 <branch>` | `8da746cdd` (#546 activity drawer) |
| 2 | `git rebase --onto origin/main 8da746cdd <branch>` | `9590e89a7` (#547 quiz-card submit failure) |
| 3 | `git rebase --onto origin/main 9590e89a7 <branch>` | `2a086fb4c` (#549 age-18 / item 504 compliance) |

None conflicted: #547 touched `features/learner-home/*` and `shared/chat/*`, #549 touched `features/platform/legal/*`,
`docs/compliance/*`, `landing/*`, locales and `tests/platform/*` — none of them overlap this branch's eight files. After the last
rebase `git merge-base --is-ancestor origin/main HEAD` exits 0, the tree is clean, and `git diff --name-only origin/main HEAD`
lists exactly the 8 source files below plus `docs/evidence/item474-prc/`.

Rebase 3 landed **after** all measurement, so the numbers describe the same code as the final head. Checked, not assumed: the
eight files (`LessonExperience.tsx`, `BlockView.tsx`, `DeferredMarkdown.tsx`, `LearnerMarkdown.tsx`, `lesson-chunks.test.ts`,
`tests/setup/dynamic.tsx`, `block-view.spec.tsx`, `experience.spec.tsx`) are byte-identical between the measured pre-rebase tree
and the rebased one (`git diff` prints nothing for them), and the production build compiled that same code.

**Commit SHA map.** Rebasing rewrites SHAs, so the same commit appears under several. Every row is the same source bytes:

| Pre-rebase | After rebase 2 | After rebase 3 (final head) | What |
|---|---|---|---|
| `6c822ae34` | `e8df4c5f4` | `e7dd4701d` | perf(lesson): split Guided and Read faces, defer react-markdown, never gate the lesson on /lesson-settings |
| `87a0017c1` | `ad4269604` | `b44495a7b` | fix(lesson): keep keyboard focus on the view switch across a face switch (found by this slot's browser pass), plus the `MarkdownFallback` extraction and two deterministic block-view assertions |
| `266296e39` | `152f2bc55` | `beaa61f51` | docs(evidence): heavy-slot proof (this directory) |
| — | `0bf89f557` | `84d15a695` | docs(evidence): record the rebase in this README |
| — | `1fb6c5e6b` | `10df74a6f` | docs(evidence): record CI results |
| — | `4bfb61970` | `00df99413` | docs(evidence): record the CI retry and the agent-settings flake |

The measurement JSONs record `head: 6c822ae34` because they were written before the commits that recorded those same files; the
build and browser run 4 ran on `87a0017c1`, which is the focus-fix commit on top of it. Both are the code now at `b44495a7b`.

No route budget constant was changed (`scripts/route_budgets.mjs` untouched); no locale key was added (the fallback reuses
"Loading…"); no `lib/llm-options` import; design tokens only.

## What changed

### 1. The lesson never waits for `/lesson-settings`

`features/tutor/LessonExperience.tsx` used to compute `mode = chosen ?? (settings.status === "loading" ? null : settings.view)`
and render a blocking `Loading…` placeholder while null, so **neither face** painted until `GET /lesson-settings` resolved (and
stayed blank on an outage). Now:

```ts
const savedView = settings.status === "loading" ? null : settings.view;
const mode: LessonMode = chosen ?? savedView ?? DEFAULT_VIEW;   // constant, never null
```

Contract:
- an explicit `?mode=lesson|tutor` (`initialMode`) wins at once, before any settings answer, and never saves;
- otherwise **Guided** (`DEFAULT_VIEW = "tutor"`) paints immediately; the lesson is not gated on the settings read;
- when the saved view arrives it selects the face, unless the learner already picked one in this visit (`chosen`);
- a rejected/never-answering/hanging read leaves Guided with no error, no alert and no placeholder;
- saving on an in-page switch, `replaceState` of `?mode=` + `#block-<id>`, and bare outline links for saved views all stay as they were.

The only flash is the one the coordinator approved (option A): a learner whose **saved** view is Read, arriving on a **bare**
link, sees Guided first and Read when the read answers.

### 2. Guided and Read are separate chunks

- `features/tutor/LessonExperience.tsx`: the Read face (`features/player/LessonPlayer` -> `LessonLayout` and its whole player
  graph: `LessonArticle`, `LessonChrome`, `LessonOutlinePanel`, `TutorDock`, `useLessonLayout`…) is `next/dynamic` with
  `ssr: false` and a `role="status"` "Loading…" fallback. The Guided stage stays in the route chunk.
- `LessonSessionProvider` stays **above** both faces and `useLessonSession.tsx` is untouched (item 472 slice 2 still owns the
  read coalescing). Switching faces keeps the store: a quiz answer given on Read is checked on Guided, and the lesson is read
  once (proved in the browser flow).
- `features/tutor/LessonExperience.tsx`: focus now moves to the same Read/Guided radio in the new face after a switch, instead
  of falling to `<body>` when the old face unmounts.

### 3. react-markdown only loads when Markdown is drawn

Before: `shared/blocks/BlockView.tsx` imported `react-markdown` statically, and `BlockView` is on both faces (lesson document,
tutor thread, dock, sheets), so every lesson downloaded it.

After:
- `shared/blocks/LearnerMarkdown.tsx` — the **unchanged** renderer policy (skip raw HTML, allow-list, `unwrapDisallowed`,
  `urlTransform` via `safeUrl`, list-marker classes), alone in its own module;
- `shared/blocks/DeferredMarkdown.tsx` — `React.lazy(() => import('./LearnerMarkdown'))` inside `Suspense`, whose fallback is
  `MarkdownFallback`: the block's own text as plain prose, so the words are on screen at once and only the formatting is late;
- `BlockView.tsx` imports only `{ LazyMarkdown as Markdown }`; it no longer names `react-markdown` anywhere.

Mermaid: **not** a `package.json` dependency (it is in `package-lock` and installed). On `main` it was already reached only by
`void import('mermaid')` inside `BlockView`'s `Diagram` renderer, so there was nothing to defer. Measured: `0` Mermaid chunks in
the lesson route's initial graph and in every flow below. No Mermaid work was invented.

## Route budgets (production build + `npm run perf:check`, constants unchanged)

`logs/perf-check2.txt`, all 9 rows OK, exit 0. Exact bytes in `chunk-metrics.json`.

| Route | Raw KB | Budget KB | Result |
|---|---:|---:|---|
| `/learn/today` | 131 | 214 | OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | **113** | 321 | **OK** |
| `/settings/[section]` | 111 | 117 | OK |
| `/discover` | 45 | 45 | OK (tight) |
| `/create/courses/[courseId]/[tab]` (builder) | 144 | 1230 | OK |
| `/learn/courses` | 35 | 37 | OK |
| `/learn/progress` | 15 | 15 | OK (tight) |
| `/learn/planner` | 63 | 65 | OK |
| `root-app-shell` | 689 | 1369 | OK |

The lesson row fell from **254 KB** (PR2's measured figure, the reference the dispatch quotes) and **312 KB** (main's figure in
the budget comment) to **113 KB** — the Read face's player graph is no longer in the Guided default's first JS.

## Lesson route chunk/transfer measurement (`measure-chunks.mjs`, `chunk-metrics.json`)

Reproduces the `route_budgets.mjs` math (all `<script src>` chunks on the route HTML minus framework and the root app-shell
intersection), then sums transfer and decoded bytes from the served files.

| Reading | Chunks | Raw | gzip | Transfer | Decoded |
|---|---:|---:|---:|---:|---:|
| Whole lesson initial graph (framework + shell + route) | 24 | 1358.0 KB | — | **414.1 KB** | **1358.0 KB** |
| Route-owned only (the budget row) | 6 | 113.0 KB | 38.4 KB | 39.0 KB | 113.3 KB |

Route-owned chunks: `loading-3c75…` 0.9 KB, `3573-4be4…` 9.0 KB, `9276-951e…` 14.1 KB, `1629-2092…` 7.4 KB,
`6360-793d…` 40.2 KB, `page-e029…` 41.7 KB.

**Heavy families in the initial graph: none.**
- `markdownChunksInInitialGraph: []`
- `mermaidChunksInInitialGraph: []`

Family scan of the whole build (runtime markers, not the bare word "mermaid" — that word also appears as a lesson-map content
label in a taxonomy chunk, so `mermaidAPI|sequenceDiagram|flowchart-elk` is the marker used):

| Family | Chunk | Raw | In lesson initial graph |
|---|---|---:|---|
| react-markdown (remark/micromark) | `8214.799b8ca6cf558e8e.js` | 93.8 KB | **no** — requested by the Read face only |
| Mermaid | `3721.6238776248307e20.js` | 344.5 KB | no (unchanged from main) |
| Mermaid | `1ba63609.849520e6ba8a9226.js` | 113.5 KB | no |
| Mermaid | `4004.f3c6b81b2b3ca173.js` | 61.0 KB | no |

Compare the dispatch baseline "Guided still loads react-markdown 94.8 KB decoded": that chunk (93.8 KB raw here) is now absent
from Guided's graph and loads only when a Markdown block mounts, or when the Read face opens.

Two different accountings exist for "lesson transfer": the dispatch baseline (689.8 KB transfer / 2196.1 KB decoded) came from
lane 3's own script, which is not in this repo, so the two totals are **indicative, not like-for-like**. The like-for-like number
is the budget row (254 -> 113 KB, same math). This PR's full-graph reading is 414.1 KB transfer / 1358.0 KB decoded.

## Browser + keyboard evidence (production build, headless Chromium, seeded `/api/**`)

`browser-evidence.mjs`: hidden `next start` on a free loopback port, `chromium.launch({ headless: true })`, every `/api/**`
request fulfilled from Playwright seeds (no backend, database, Docker stack or owner data). Final run: **`failures: []`, 20 flows**,
26 screenshots at **1440x900** and **390x844**, `browser-evidence.json`, logs `logs/browser-evidence4.*` (clean exit).

The first run of the same script (18 flows, on the pre-fix build) reported **12 failures**, and it is kept in
`logs/browser-evidence.txt` rather than discarded, because it is the run that found the focus defect:
`keyboard-1440: focusNotLostToBody` and `keyboard-390: focusNotLostToBody` failed with focus on `<body>` after a face switch.
The other failures in that log (`explicit-lesson: faceIsExplicit`, `saved-saved-lesson: readApplied`, `switch: readBack`,
`switch: savesOnSwitch`, `keyboard-1440: spaceSwitchedToRead`, `settings-fail: noConsoleErrors`, `switch: draftKept`) were in
the first draft of the harness, not verdicts on the feature: they asserted on timing-sensitive conditions, on a face-detection
heuristic, or on console text rather than on the request URL, and `draftKept` asserted behaviour this PR does not claim (see the
observation below). Each was rewritten to assert the intended fact before the final run. I am not claiming they were all
harness bugs — the run mixed both, and the discriminating evidence is the final `failures: []` run on the fixed build, not run 1.

Runs 2 and 3 produced no flow results (aborted on the harness itself) and are not kept or cited.

The first run in this slot (`logs/browser-evidence.txt`, 18 flows, 12 failures) is kept on purpose: it is the run that **found**
the focus bug. Its failures were `keyboard-*: focusNotLostToBody` (focus fell to `<body>` on a face switch), plus three
harness-side expectations that the fixed script tightened/renamed (`explicit-lesson: faceIsExplicit`,
`settings-fail: noConsoleErrors`, `switch: savesOnSwitch`/`readBack`, and the draft assertion that was then reclassified as an
observation rather than a pass/fail). The focus fix and the script corrections are what turned that log into `failures: []`.

| Flow (both widths) | What it proves | Result |
|---|---|---|
| `never` | `/lesson-settings` **never answers**: Guided paints, no Read face, **no** blocking placeholder, no alert, no lesson error, request still held (1 GET), no PUT, no Markdown chunk, no Mermaid chunk | pass |
| `explicit-lesson` | `?mode=lesson` with settings held: Read paints at once, Markdown rendered + list + link, prose fallback gone, Markdown chunk requested, never saves, URL keeps `mode=lesson` | pass |
| `explicit-tutor` | `?mode=tutor` with settings held: Guided at once, **no** Markdown chunk | pass |
| `saved-saved-lesson` | saved `view=lesson` on a bare link: Guided paints then **Read applies**; URL stays bare; Markdown chunk loads | pass |
| `saved-saved-tutor` | saved `view=tutor`: Guided kept, URL stays bare, no Markdown chunk | pass |
| `settings-fail` | `/lesson-settings` returns **500**: Guided stays, no alert, no lesson error, no placeholder; the only browser error is the seeded settings 500 itself | pass |
| `switch` | Read -> Guided -> Read -> Guided: each face correct, URL `replaceState` follows (`mode=tutor` / `mode=lesson`), **3 PUTs** for 3 switches, the quiz answer given on Read is still checked after the round trip, **the lesson was read once**, Markdown present on both Read visits | pass |
| `markdown-fallback` | the Markdown chunk is **held at the network**: Read face paints, plain-prose fallback visible with the words, Markdown list **not** yet rendered, no alert; after release the list renders and the fallback disappears | pass |
| `keyboard` | Read radio focusable, **Space** switches to Read, focus lands on the Read radio in the new face (not `<body>`), Tab moves focus, context sheet opens and **Escape** closes it, `More actions` menu opens and **Escape** closes it, Guided back, no horizontal overflow, no console/page errors | pass |

Every flow also asserts `noHorizontalOverflow`, `noConsoleErrors` (except the intentionally seeded settings 500 above),
`noUnseededCalls`, and `httpStatus === 200`.

Screenshots (`screenshots/`): `guided-never-settings-{1440,390}`, `read-explicit-*`, `guided-explicit-*`, `saved-read-after-guided-*`,
`saved-guided-*`, `settings-failed-guided-*`, `switch-guided-*`, `switch-read-*`, `switch-back-guided-*`,
`read-markdown-held-*`, `read-markdown-released-*`, `keyboard-read-*`, `keyboard-guided-*`.

**Draft observation (not a pass/fail claim).** The unsent composer draft is local state inside `TutorTranscript`, which unmounts
when the Read face shows, so it does not survive a face switch — same behaviour on `main`. What the session store keeps (and what
the `switch` flow proves) is the lesson data, the quiz answer, the tutor thread and notes. Recorded in
`flows["draft-observation-<width>"]` with `draftAfterRoundTrip: ""`.

## Checks (local, hidden spawns only)

| Stage | Result | Log |
|---|---|---|
| `npm ci` | exit 0, added 1205 packages (9 min) | `logs/npm-ci.txt` |
| `npm run typecheck` | exit 0, "Types generated successfully" (run twice: after the feature code and after the focus fix); `next-env.d.ts` restored from git each time | `logs/typecheck.txt`, `logs/typecheck2.txt` |
| `npm run test:node` | **341 tests, 0 fail** — includes `tests/lesson-chunks.test.ts` (12) and `tests/route-groups.test.ts` (6, budgets at published constants) | `logs/test-node.txt` |
| targeted vitest | **16 files / 230 tests passed** (`tests/tutor`, `tests/learner-player`, `tests/shared-blocks`, `tests/platform/blocks.spec.tsx`) | `logs/vitest-targeted2.txt` |
| targeted vitest after the focus fix | **14 files / 197 tests passed** (`tests/tutor`, `tests/learner-player`); `experience.spec.tsx` alone **20/20** | `logs/vitest-focus.txt`, `logs/vitest-focus2.txt` |
| `block-view.spec.tsx` alone | **24/24 passed** | `logs/vitest-blockview3.txt` |
| `npm run lint` | exit 0, **0 errors**, 111 warnings — one of them is the pre-existing `no-img-element` at `BlockView.tsx:360`, which exists verbatim on `origin/main` (verified with `git show origin/main:...`), not introduced here | `logs/lint.txt` |
| production build | `Compiled successfully in 41s` (one build in this slot; an earlier build on the pre-focus code was superseded and not used) | `logs/build.txt`, `logs/build2.txt` |
| `npm run perf:check` | 9/9 rows OK, exit 0 | `logs/perf-check2.txt` |
| `measure-chunks.mjs` | markdown/mermaid absent from the lesson initial graph | `logs/measure-chunks.txt` |
| `browser-evidence.mjs` | `failures: []`, 20 flows, 26 screenshots | `logs/browser-evidence4.txt` |
| pure-node re-check at the end | `lesson-chunks` + `route-groups` 18/18 pass on the final tree | (in-slot output) |

Not run locally, and stated plainly: the **full** `npm run test:unit` suite (CI shards are the broad signal; the specs that
touch this change all ran here and passed), and the combined selection I attempted after the focus fix — that attempt read
**2.71 GB free**, below the 3.0 GB gate, so I killed it before it did work and reported the breach in `logs/ram-samples.txt`
(`GATE-BREACH aborted-vitest-final-free 2.71 GB`). Every changed spec already had a green run on the final code, listed above.

No `scripts/check-pr.ps1` was run. Nothing was merged.

## Tests written or updated

- `tests/tutor/experience.spec.tsx`
  - `paints the Guided default while the saved choice is still loading, then applies it` — pending GET: Guided on screen, no `Loading…`, no Read face; after release the saved Read view applies.
  - `keeps the Guided face when /lesson-settings never answers`.
  - `opens the explicit ?mode= without waiting for /lesson-settings`.
  - `keeps the face the learner picked when the saved view arrives later` (saved Read held in flight; learner switches Read -> Guided; the late answer must not override).
  - `opens the Guided default when the saved choice cannot be read` — plus no alert on the lesson.
  - `leaves Read outline links bare when a saved Read view supplied the face`.
  - `does not load the Read face or its Markdown renderer while Guided is on screen` / `loads the Read face only when the learner opens it` — chunk probes.
  - `keeps keyboard focus on the view switch across a face switch` (new with the fix).
  - The old blocking-contract test (`draws neither view while the saved choice loads`) is **replaced** by the pending-GET test above, which asserts strictly more (it also proves no placeholder and no PUT).
- `tests/shared-blocks/block-view.spec.tsx` — every fixture still asserts its text; raw HTML and tab-encoded link rejection kept; list markers kept; the prose fallback is now asserted on `MarkdownFallback` directly (the timing-based version passed or failed on chunk-arrival speed, not on behaviour).
- `tests/setup/dynamic.tsx` (new) — a `next/dynamic` stand-in with `defer: true`/`resetDeferredChunks()`, so a suite can state which chunks have *not* loaded.
- `tests/lesson-chunks.test.ts` (new, pure node) — source/import-graph guards: no lesson module statically imports `react-markdown`/`mermaid`; `react-markdown` appears only in the lazily imported `LearnerMarkdown`; Mermaid is not a declared dependency and only reached by `void import('mermaid')`; the Read face is `next/dynamic` while `LessonSessionProvider` stays above both faces; `mode` has no `settings.status` branch and no `null`.

No existing assertion was weakened. Two block-view assertions that depended on chunk-arrival timing were rewritten to assert
the same facts deterministically; the fixture text assertion they used to make twice is now made once, on `textContent`.

## RAM samples and gate behaviour

Free physical RAM immediately before each heavy stage (`logs/ram-samples.txt`, GB):

| Stage | Free before |
|---|---:|
| `npm ci` | 6.80 |
| `typecheck` (1st / 2nd) | 5.98 / 6.17 |
| `test:node` | 6.14 |
| targeted vitest (1st / 2nd) | 5.98 / 5.37 |
| block-view reruns | 5.85 / 6.13 |
| `lint` | 6.36 |
| production build (1st / final) | 5.18 / 6.32 |
| `perf:check` (1st / final) | 6.10 / 6.49 |
| `measure-chunks` (three runs) | 6.21 / 6.25 / 6.47 |
| browser run (first / final) | 6.18 / 6.33 |
| vitest after the focus fix | 6.56 / 6.21 |
| **aborted** redundant combined vitest | **2.71 -> breach, killed** |
| retry of the same selection | 4.43 (started), machine dropped to 2.79 mid-run after the harness restart; process stopped |

Two gate deviations, disclosed rather than hidden: (1) an extra vitest run was started while a build was also running, which I
caught and stopped within seconds; (2) the two aborted vitest selections above. No heavy stage ran with free RAM below 3.0 GB
except those two aborted selections, which were stopped before completing meaningful work and are not cited as evidence.

Teardown: own spawned PIDs are listed in `D:/temp/opencode/prc-pids.txt`; each one was checked with `Get-Process -Id` and none is
running at the end of the slot. No other worktree, `D:/temp/qa-desktop`, `D:/temp/opencode/build051`, or owner postgres 47432 was
touched. All heavy children were hidden (`Start-Process -WindowStyle Hidden`, `windowsHide: true`, `headless: true`).

## Deviations and limits

- **Guided-first swap (approved option A).** A bare link whose *saved* view is Read paints Guided, then Read once
  `/lesson-settings` answers. The Read chunk therefore loads after hydration for those learners. The route budget is measured
  on the initial HTML and is unaffected (113/321 KB); the swap is proved in `flows["saved-saved-lesson-*"]`.
- The unsent composer draft does not survive a face switch (local to the Guided transcript; same on `main`). Session-store state
  does survive and is proved.
- The lesson route's full initial graph is 414.1 KB transfer / 1358.0 KB decoded by this PR's accounting; the dispatch baseline
  (689.8 / 2196.1) came from a script not present in the repo, so only the budget row is a like-for-like comparison.
- `BlockView.tsx`'s `no-img-element` lint warning is pre-existing on `main` (checked with `git show origin/main:...`).
- Browser evidence is seeded: no real backend, database or owner data was contacted.
- Full `npm run test:unit` was not run locally (CI shards); the changed specs all passed locally on the final code.
- CI results on the PR head are reported in the PR and the worker report, not baked into this snapshot.

## Self-judge against the CTO "Done" statement

"lesson Guided and Read split with react-markdown/Mermaid deferred and no blocking /lesson-settings wait" —

- **Split**: Read face (and its whole player graph) is a `next/dynamic` chunk; the lesson budget row dropped 254 -> **113 KB** and
  `markdownChunksInInitialGraph` is `[]`. Proven by measurement, by a pure-node import-graph guard, and by vitest chunk probes.
- **react-markdown deferred**: one 93.8 KB chunk, absent from Guided's graph, requested only when Markdown draws
  (`explicit-tutor` requests none; `explicit-lesson` and `saved-lesson` request it). The prose fallback is observed with the chunk
  held at the network.
- **Mermaid**: already dynamic-only on `main` and not a declared dependency; 0 Mermaid chunks in every flow. Nothing invented.
- **No blocking wait**: with the settings read pending forever, rejected 500, and resolved-to-saved-Read, Guided paints first in
  all three, with no placeholder, no alert, no blank page.
- **Accessibility kept**: focus survives a face switch (fixed in this slot), the switch is Space-operable, Escape closes the
  context sheet and the overflow menu, no horizontal overflow at 390.
- **Budgets**: all 9 rows pass with `route_budgets.mjs` unchanged; `/discover` 45/45 and `/learn/progress` 15/15 stay the tight rows
  and did not grow.

## CI on the PR head

The PR is #550, final head `1fb6c5e6b`. All checks passed on that head (**28 pass, 0 fail, 1 expected skip**):

Web build; Web vitest shards 1-4 all pass; Web typecheck, lint, static checks and the "Web checks" aggregate pass; Backend api,
core, services, redis integration and Windows tests pass; Backend platform shards 1-10 and their aggregate pass; Desktop tests
(Windows) pass; Agent pure evals pass; Backend meta checks pass; "Build release images" skips as expected on a PR.

This closes the one gap this slot left open locally: the **full** unit suite was not run on this machine, and CI ran it across the
four vitest shards plus the backend matrix on this head. `mergeStateStatus` is `CLEAN`. Nothing was merged.

One **flake, disclosed**: `Web vitest shard (1)` failed once on this head and passed on the automatic retry. The failing job still
reported 648 tests passed, 0 failed — it exited 1 because `tests/setup/rendered.ts` turns any React `act()` warning into an error,
and one late `setLoad` from `features/settings/sections/agent/EnginesWorkspace.tsx:155` fired after its test finished.
`EnginesWorkspace.tsx` and `tests/agent-settings.spec.tsx` are byte-identical to `origin/main` (empty `git diff`), no file in this
PR is involved, and the same shard passed on the previous head with that same agent-settings code. Not caused by this change, but
the gate is timing-sensitive and that is worth knowing.

## Not verified

- Real owner-data flows and a real backend (seeded browser evidence only).
- Anything after `1fb6c5e6b`: if the branch moves, CI must be watched again.
