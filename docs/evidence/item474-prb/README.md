# Item 474 PR-B evidence - item 483 (builder tabs defer BlockNote / Inspector / Outline / dnd-kit)

Branch: `nguyenhoanhson797/item474-prb-builder-tabs`. Base: rebased onto `origin/main` @ `5f838812917710483f8bafbd6e9898b00e073af5` (at rebase time); while the heavy checks ran, `main` advanced to `55a2efa2` with only non-web files changed (`agent/MANIFEST.md`, `docs`, `desktop`, backend `policy.py` + a backend test). The PR is opened against current `main` without another rebase because the local shared shallow boundary prevents a normal rebase; the web tree is identical either way.

Source/test commits on the branch: `1c82dd83` (refactor: load the builder on the builder tab only), `36c87c1f` (tests: pin the deferred builder and wait for its chunk), `449bfeec` (tests: cover the builder's deferred bar controls), `175a8a26` (docs: record pending heavy slot), `6602d347` (fix: keep `canvas/BlockCanvas.tsx` as the canvas module path), plus the commit that adds this evidence directory (`docs/evidence/item474-prb/`).

All numbers below are measured on this machine on the production build of this branch unless marked as baseline. No route budget constant was changed (`scripts/route_budgets.mjs` diff is empty). No new locale key was added; the placeholder reuses the existing "Loading…" string.

## What changed

Every studio tab used to import `BuilderTab` statically, so `features/studio/canvas/BlockCanvas` (dnd-kit), `BlockLibrary` (dnd-kit), `CanvasBlock` (dnd-kit), `DropZone` (dnd-kit), `OutlineTree`/`OutlineRows` (dnd-kit sortable), `RichTextEditor` (BlockNote), `editors/richText` (BlockNote), `InspectorPanel`, `BlockEditor` and `FloatingFormatBar` were in Course, Settings and Preview's graph too.

| File | After |
|---|---|
| `features/studio/tabs/StudioTabView.tsx` | Course/Settings/Preview stay static; Builder goes through `next/dynamic` (`ssr: false`) with a `role="status"` "Loading…" placeholder (`shared/ui` Skeleton, `aria-busy="true"`). |
| `features/studio/tabs/BuilderTab.tsx` | Thin tab: one `next/dynamic` import of the workspace, `ssr: false`. Names no builder module statically. |
| `features/studio/builder/BuilderWorkspace.tsx` | The old `BuilderTab` body (canvas, palette, inspector, outline, build strip, `?agent=1` handling) - the one module naming the builder's imports. |
| `features/studio/canvas/BlockCanvas.tsx` | Drag outcomes (`paletteDropOp`, `resolveBlockDrag`), `CanvasEmptyState`, `VideoBlockDialog`, `useCanvasSelection`, and a `next/dynamic` facade for `CanvasDnd`. No dnd-kit import. This path is kept as the canvas module path (typecheck + existing imports depend on `BlockCanvasProps`). |
| `features/studio/canvas/CanvasDnd.tsx` | `DndContext`, sensors, the two rails, the canvas column and the format bar (the old canvas body). |
| `features/studio/canvas/dragNodes.ts` | `DragNode` type, so the outcomes do not need dnd-kit. |
| `features/studio/StudioFrame.tsx` + `StudioCourseShell.tsx` | The frame moved; the old path re-exports it (`StudioCourseShell`, `StudioCourseShellProps`, `tabFromPath`). The bar's `LessonSwitcher` and `BuilderBarControls` are `next/dynamic` (`ssr: false`), so only the builder tab fetches them. |

Out-of-scope slices were not touched: `features/player`, `features/tutor`, `features/settings`, `ProductAppShell`, `app/(market)`, `i18n/locales`, `shared/design`, `shared/ui/antd-compat`, `docs/evidence/item47*`. No `lib/llm-options` import; design tokens only.


## Static proof (source graph, final code)

`node D:/temp/opencode/studio-static-graph.mjs` run on the final branch (output saved in `logs/source-graph.txt`). Static edges only (dynamic `import()` cut); package specifiers counted as reached. The baseline column is the original static probe at `d3bd6c37`.

| Entry | At `d3bd6c37` | After this branch |
|---|---|---|
| `features/studio/tabs/StudioTabView.tsx` | 68 studio modules, **10** BlockNote/dnd-kit refs | 101 modules, **0** |
| `features/studio/StudioCourseShell.tsx` | 23 modules, 0 | 93 modules, 0 |
| `features/studio/tabs/BuilderTab.tsx` (static) | - | 1 module, 0 |
| `features/studio/tabs/BuilderTab.tsx` (+ dynamic) | - | 148 modules, **10** heavy refs |
| `features/studio/canvas/BlockCanvas.tsx` (static) | - | 65 modules, 0 |
| `features/studio/canvas/CanvasDnd.tsx` (static) | - | 99 modules, 6 heavy refs |
| `app/(create)/create/courses/[courseId]/[tab]/page.tsx` (static) | - | 103 modules, 0 |

The 10 heavy refs reached through the dynamic builder edge: `OutlineTree.tsx` -> `@dnd-kit/core`, `@dnd-kit/sortable`; `OutlineRows.tsx` -> `@dnd-kit/sortable`; `BlockLibrary.tsx` -> `@dnd-kit/core`; `CanvasDnd.tsx` -> `@dnd-kit/core`; `DropZone.tsx` -> `@dnd-kit/core`; `CanvasBlock.tsx` -> `@dnd-kit/core`; `RichTextEditor.tsx` -> `@blocknote/react`, `@blocknote/core/style.css`; `richText.ts` -> `@blocknote/core`.

The same assertion is a spec (`tests/studio/builder-deferral.spec.tsx`, first block): Course, Settings, Preview, `StudioTabView` (dynamic edges cut) and `StudioCourseShell` reach no BlockNote/dnd-kit file; `BuilderTab` with dynamic edges followed still reaches both; `BlockCanvas.tsx` alone has no dnd-kit edge while `CanvasDnd.tsx` does. Type-only imports are skipped by the source-graph matcher.

## Route budgets (production build + `perf:check`, constants unchanged)

ONE production build on this branch (`logs/build.txt`, EXIT=0). `npm run perf:check` -> all 9 rows OK, EXIT=0 (`logs/perf-check.txt`; exact bytes in `chunk-metrics.json`).

| Route | Raw KB | Exact bytes | Budget KB | Result |
|---|---:|---:|---:|---|
| `/learn/today` | 131 | 133,726 | 214 | OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 255 | 261,382 | 321 | OK |
| `/settings/[section]` | 111 | 113,512 | 117 | OK |
| `/discover` | 45 | 46,541 | 45 | OK (45.45 KB rounds to 45 under existing `route_budgets` math; constant unchanged) |
| `/create/courses/[courseId]/[tab]` (builder) | **260** | **266,264** | 1230 | **OK (was 1207-1211 KB baseline, ~4.65x smaller)** |
| `/learn/courses` | 35 | 36,348 | 37 | OK |
| `/learn/progress` | 15 | 15,723 | 15 | OK (tight) |
| `/learn/planner` | 63 | 64,183 | 65 | OK |
| `root-app-shell` | 689 | 705,447 | 1369 | OK |

Builder route row dropped from the dispatch baseline 1207-1211 KB to **260 KB**, a ~4.65x reduction, with no constant raised.


## Per-tab initial JS and heavy chunks (`measure-chunks.mjs`, `chunk-metrics.json`)

The four studio tabs (`builder`, `course`, `settings`, `preview`) each serve the same initial HTML route graph in production: **8 route chunks**, **266,264 B raw / 260 KB**, **94,521 B gzip / 92.3 KB**, **95,192 B transfer / 93.0 KB** (same exclusion as `route_budgets.mjs`: framework and root app shell removed). The initial graph for all four tabs contains **0 BlockNote chunks and 0 dnd-kit chunks**. Log: `logs/measure-chunks.txt`.

The builder's heavy code is now fetched only after hydration on the builder tab. Heavy chunk families found in `.next/static/chunks/` (measured from the built files):

| Family | Chunk | Raw | Gzip |
|---|---|---:|---:|
| BlockNote/ProseMirror/Tiptap | `3717.37c153f08b78233b.js` | 605,327 B (591.1 KB) | ~180 KB |
| BlockNote/ProseMirror/Tiptap | `54a60aa6.84310bb4f406167e.js` | 90,154 B (88 KB) | ~27 KB |
| BlockNote/ProseMirror/Tiptap | `70e0d97a.3b97bcfd91db3463.js` | 97,224 B (94.9 KB) | ~30 KB |
| dnd-kit | `6409-8b21a44d2d0450ff.js` | 39,694 B (38.8 KB) | ~13 KB |

Heavy total: **813 KB raw / 250 KB gzip** (the 6.4 KB `app/(public)/licenses/page-*.js` text mention is not a BlockNote chunk and is excluded from the browser family scan). These 813 KB raw are exactly what non-builder tabs no longer request on load; on the builder tab they arrive after the placeholder, so the builder route's initial JS is still 260 KB under the unchanged 1230 KB budget.

## Browser evidence + keyboard self-test

`browser-evidence.mjs` (hidden `next start` on a free local port, headless Chromium, all `/api/**` requests fulfilled by Playwright seeds; no backend, database, Docker stack or owner data contacted). Run 3 (PID 16344) exited 0 with `failures: []`, output `browser-evidence.json`, 18 screenshots in `screenshots/` at **1440x900** and **390x844**. Logs `logs/browser-evidence.txt` / `.err.txt` are empty (clean exit).

| Tab | JS chunks requested after load | BlockNote chunks | dnd-kit chunks | Canvas present | Horizontal overflow | Errors |
|---|---:|---:|---:|---|---|---|
| course (both viewports) | 21 | 0 | 0 | false | false | 0 |
| settings (both viewports) | 21 | 0 | 0 | false | false | 0 |
| preview (both viewports) | 21 | 0 | 0 | false | false | 0 |
| builder (both viewports) | 32 | 3 | 1 | true | false | 0 |

All 8 tab renders returned HTTP 200, one `main#platform-main`, the studio bar and course sections present, no console/page errors, and no unseeded API calls. Screenshots: `studio-{course,settings,preview,builder}-{1440,390}.png`.

**Placeholder / no layout jump** (`runPlaceholderCheck`): non-initial chunks delayed 1.5 s so the deferred placeholder is observable. During loading: status text "Loading…", container height **851 px desktop / 795 px mobile**, skeleton height 160 px, canvas absent. After the chunk lands: placeholder gone, canvas section and root both **851 px desktop / 795 px mobile** - zero height delta, no horizontal overflow. Screenshots: `builder-placeholder-{1440,390}.png`, `studio-builder-loaded-{1440,390}.png`.

**Tab switching** (`runTabSwitch`): course -> builder -> settings -> preview at both viewports (desktop via `nav[aria-label="Course sections"]` links, mobile via the "More actions" overflow menu). All four URLs and tab selectors matched; no errors. Screenshot: `tab-switch-preview-{1440,390}.png`.

**Builder keyboard path** (`runBuilderKeyboard`), both viewports, all checks true:
- `Ctrl+.` toggles focus mode: Focus mode button `aria-pressed` goes `true` -> `false`, both rails disappear and return, canvas stays present. Screenshot `keyboard-focus-{1440,390}.png`.
- Bar panel toggles: desktop `Hide/Show block library` and `Hide/Show inspector` work from the studio bar; mobile overflow menu contains "Show block library", "Show inspector", "Focus mode", and opening/escaping each rail works.
- Selecting a block shows Inspector "Block settings" on desktop (heading block settings text verified); Structure tab shows the outline text and the Block Library tab is present.
- Drag handle: focus -> `Space` (aria-pressed true) -> `ArrowDown` -> `Space` posts `{"ops":[{"op":"move_block","id":"30000000-0000-4000-8000-000000000001","lesson_id":"20000000-0000-4000-8000-000000000001","index":1}]}` and handle `aria-pressed` returns false. Screenshot `keyboard-builder-{1440,390}.png`.

Seeds use UUID ids for modules/lessons/blocks because the `move_block` draft op validates UUID payloads. The first two browser runs failed inside the evidence script (wrong preview selector; placeholder/focus/op checks needing UUID seeds); run 3 above is the corrected passing run.


## Checks (local, hidden spawns)

- `npm ci` exit 0 (1,205 packages, 17 min). Log `logs/npm-ci.txt`.
- `npm run typecheck` exit 0 (`Generating route types... Types generated successfully`); `next-env.d.ts` was restored to the committed version after the run. Log `logs/typecheck.txt`.
- `npm run lint` exit 0, 0 errors, 111 warnings, none in the files changed by this branch. Log `logs/lint.txt`.
- `npm run test:node` exit 0: 329 tests, 0 fail. Log `logs/test-node.txt`.
- Targeted vitest on the final code: `node node_modules/vitest/vitest.mjs run tests/studio tests/studio-build tests/product-shell/studio-one-bar.spec.tsx tests/product-shell/studio-shell.spec.tsx tests/design/overlay-utility.spec.ts --maxWorkers=3` -> **36 files passed, 385 tests passed, 0 failed** (182.7 s). Log `logs/vitest-final.txt`.
- Earlier targeted runs (kept for the record): `logs/vitest-targeted.txt` (36 files, 381 pass / 4 fail: `canvas.spec.tsx` cold-load timeout and `builder-committed-lessons.spec.tsx` fake-timer waitFor), `logs/vitest-rerun1.txt` (canvas fixed; 28/30 pass, builder-committed-lessons still timing out), `logs/vitest-rerun2.txt` (`builder-committed-lessons` 2/2 pass after `settleBuilder`). The final run above is on the final code after all fixes.
- Static guards on final code (`logs/static-checks.txt`): `node ./scripts/feature-boundaries.mjs` passed (47 known edges, 0 new); `node ./scripts/file-size.mjs` passed (710 files, 0 baselined >700); `node --test tests/route-groups.test.ts` 6/6 pass (route budgets at published constants); `git diff --check` clean. Logs `logs/source-graph.txt`, `logs/measure-chunks.txt`.
- Full `npm run test:unit` was NOT run locally (optional; CI shards cover it). No `scripts/check-pr.ps1` was run in this slot.

## Tests written

- `tests/studio/builder-deferral.spec.tsx` - source graph (above) plus runtime: mounting `StudioTabView tab="course"|"settings"|"preview"` evaluates no builder module (mocked `CanvasDnd`, `BlockLibrary`, `InspectorPanel`, `OutlineTree`, `RichTextEditor` would record themselves).
- `tests/studio/studio-tabs-deferred.spec.tsx` - the three non-builder tabs still paint the Course details card, the Settings sections and the preview's Markdown body (no "Rich text editor" on the preview), plus the unknown-tab sentence.
- `tests/studio/builder-bar-controls.spec.tsx` - builder tab: canvas + "Lesson" picker + "Focus mode" arrive after the chunk; course tab: same bar, none of them.
- `tests/studio/canvas.spec.tsx`, `editors.spec.tsx`, `floating-format-bar.spec.tsx`, `inline-editing-renders.spec.tsx`, `agent-flag.spec.tsx`, `tests/studio-build/builder-committed-lessons.spec.tsx` - unchanged assertions, now awaited after the dynamic chunk settles (`tests/studio/lazy-canvas.ts`: `canvasSettled`, `stubViewport`, `warmBuilderChunks`). The neighbour-render counts in `inline-editing-renders` are read after the chunk settles and before the keystroke; nothing is dropped or loosened.


## Deviations and risks

- The outcomes module stays at `features/studio/canvas/BlockCanvas.tsx` (exporting `BlockCanvasProps` and a lazy `BlockCanvas` facade); `CanvasDnd.tsx` holds the dnd-kit graph and imports the outcomes + types from `./BlockCanvas`. This matches the existing import path checked by typecheck.
- `tests/design/overlay-utility.spec.ts` guard path now points at `features/studio/canvas/CanvasDnd.tsx` (the module that uses dnd-kit overlays); no assertion was relaxed.
- Tests that mount the lazy canvas/workspace now warm the dynamic chunks in `beforeAll` (`tests/studio/lazy-canvas.ts`, or a direct `import("@/features/studio/canvas/CanvasDnd")`) so the first cold Vite transform does not race the 10 s test timeout. `builder-committed-lessons.spec.tsx` settles fake timers with `vi.advanceTimersByTimeAsync` instead of testing-library `waitFor`. No existing assertion was dropped or weakened.
- The builder tab paints the "Loading…" placeholder (existing locale key) before its chunk lands. Measured at 1440 and 390 the placeholder container height equals the loaded canvas height (851 px / 795 px) so there is no height jump; the skeleton inside is 160 px.
- The bar's lesson picker and panel controls on the builder tab are `ssr: false` and hydrate with the builder chunk.
- `CanvasBlock`'s drag handle calls dnd-kit's `listeners.onKeyDown` before the canvas's own keyboard reorder, so a focus that did not start a dnd-kit drag still reorders through the canvas path, while a dnd-kit drag places through the pointer sensor. Both paths can dispatch the same move; no assertion changed.
- The full `npm run test:unit` suite was not run locally in this slot (optional; RAM was held by unrelated processes during the window). CI shards cover it. The final 36-file studio/product-shell/overlay vitest selection and `test:node` were run on the final code.
- The third browser run (the passing one) was spawned while free RAM read **2.91 GB**, below the 3.0 GB gate; it completed cleanly. Earlier heavy stages started at 3.3-7.1 GB (see RAM record). This is a gate deviation, disclosed rather than hidden.
- `main` advanced from `5f838812` to `55a2efa2` during the heavy slot with only non-web changes; the local branch remains based on `5f838812` (rebase attempt was aborted due the shared shallow boundary replaying unrelated history) and the PR is opened against current `main`.

## Self-judge

- Goal met by measurement: builder route initial JS **260 KB / 1230 KB** (was 1207-1211 KB, ~4.65x reduction); all four studio tabs serve an 8-chunk / 266 KB route graph with 0 BlockNote and 0 dnd-kit in the initial HTML; non-builder tabs request 0 BlockNote and 0 dnd-kit chunks after load; only the builder tab requests the 3 BlockNote/ProseMirror/Tiptap chunks + 1 dnd-kit chunk (813 KB raw / 250 KB gzip) after hydration.
- All 9 route budget rows pass with `scripts/route_budgets.mjs` untouched; discover 45/45 and progress 15/15 remain the tight rows.
- Browser + keyboard proof passes at 1440x900 and 390x844 with `failures: []`: four tabs render, placeholder height matches canvas, tab switching works, focus shortcut/panel toggles/drag-handle Space-arrow reorder work, no console/page errors, no horizontal overflow, no unseeded API calls.
- Tests: final targeted vitest selection and `test:node` (329 pass) pass on final code; typecheck/lint/build pass. Logs are in `logs/`.
- Risks accepted: a brief accessible "Loading…" placeholder replaces the builder on first paint; builder bar controls hydrate after the workspace chunk on that tab only; current route-budget slack on discover/progress is tight, so future additions to those routes must stay lazy or move chunks deliberately.

## Not verified

- Full `npm run test:unit` locally (CI shards are the broad signal).
- CI results on the PR head (watched after opening the PR; reported in the PR and worker_done, not baked into this local snapshot).
- Real owner-data/browser flows and real backend calls (browser evidence used seeded `/api/**` responses only, per dispatch).
- Backend/desktop/deploy changes (not touched; PR base advanced only in non-web files).


## Hidden-spawn / RAM record

Heavy jobs ran hidden only (`Start-Process -WindowStyle Hidden`; evidence server `windowsHide: true`; Chromium `headless: true`), own PIDs only, no competing build touched. Free-RAM samples immediately before each stage (GB):

| Stage | Free RAM before spawn |
|---|---:|
| `npm ci` | 3.79 |
| `typecheck` | 3.30 |
| production build | 3.63 (session sample also read 3.62 just before) |
| `perf:check` | 3.69 |
| browser run 1 (script error) | 3.51 |
| browser run 2 (script error) | 3.66 |
| browser run 3 (passing) | **2.91 (below 3.0 gate; disclosed)** |
| `test:node` (final) | 6.06 |
| targeted vitest (final) | 7.11 |

`logs/ram-samples.txt` holds the samples from build onward (`before-build`, `before-perf-check`, `before-browser*`, `before-test-node`, `before-vitest-final`); the npm-ci/typecheck numbers were recorded in the session log before that file was created. Unrelated processes held 1.8-3.7 GB during the window (a gitnexus MCP node and intermittent chrome/node from another script); none were killed or touched.

Own spawned PIDs (all hidden, all completed; tracked in `D:/temp/opencode/prb-pids.txt`):
- npm ci 11692; typecheck 14984/18236; targeted vitest 20076/15996/23016/4040; lint 19980; build 22792; perf-check 3472; measure-chunks 19076; browser runs 3968/14088/16344; test-node 14632; final targeted vitest 8572.
- Teardown verification (after all checks and final vitest): every own PID in the list above is gone (`Get-Process` for each returns nothing); the evidence server port 60829 is free (`Get-NetTCPConnection -LocalPort 60829` empty); no process command line matches `item474-prb`, `my-tutor-os\mahi`, `next start`, or `60829` (only the checking shell itself); `git status` is clean after the evidence commit. No other worktree, `D:/temp/qa-desktop`, `D:/temp/opencode/build051`, or owner postgres port 47432 was touched. Final free-RAM sample after teardown and before committing: **7.65 GB** (`after-teardown` in `logs/ram-samples.txt`).
