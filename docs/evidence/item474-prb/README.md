# Item 474 PR-B evidence — item 483 (builder tabs defer BlockNote / Inspector / Outline / dnd-kit)

Branch: `nguyenhoanhson797/item474-prb-builder-tabs`. Base: `origin/main` @ `d3bd6c37` (PR #521 merged). Commits: `60ba2804` (source split, no route constant touched), `8c1c5197` (tests + boundary baseline), `25a47e47` (builder bar-controls spec, drag-handle key routing).

Status: **pending-once**. Everything below that is marked *pending* needs the heavy slot (npm ci, typecheck, vitest, lint, one production build + `perf:check`, browser proof). This directory holds the source-level record and the exact commands the heavy slot runs; it is not a measurement of the built chunks.

## What changed

Every studio tab used to import `BuilderTab` statically, so `features/studio/canvas/BlockCanvas` (dnd-kit), `BlockLibrary` (dnd-kit), `CanvasBlock` (dnd-kit), `DropZone` (dnd-kit), `OutlineTree`/`OutlineRows` (dnd-kit sortable), `RichTextEditor` (BlockNote), `editors/richText` (BlockNote), `InspectorPanel`, `BlockEditor` and `FloatingFormatBar` were in Course, Settings and Preview's graph too.

| File | After |
|---|---|
| `features/studio/tabs/StudioTabView.tsx` | Course/Settings/Preview stay static; Builder goes through `next/dynamic` (`ssr: false`) with a `role="status"` "Loading…" placeholder (`shared/ui` Skeleton). |
| `features/studio/tabs/BuilderTab.tsx` | Thin tab: one `next/dynamic` import of the workspace, `ssr: false`. Names no builder module. |
| `features/studio/builder/BuilderWorkspace.tsx` | The old BuilderTab body (canvas, palette, inspector, outline, build strip, `?agent=1` handling) — the one module naming the builder's imports. |
| `features/studio/canvas/BlockCanvas.tsx` | Drag outcomes (`paletteDropOp`, `resolveBlockDrag`), `CanvasEmptyState`, `VideoBlockDialog`, `useCanvasSelection`, and `CanvasDnd` behind `next/dynamic`. No dnd-kit import. |
| `features/studio/canvas/CanvasDnd.tsx` | `DndContext`, sensors, the two rails, the canvas column and the format bar (the old canvas body). |
| `features/studio/canvas/dragNodes.ts` | `DragNode` type, so the outcomes do not need dnd-kit. |
| `features/studio/StudioFrame.tsx` + `StudioCourseShell.tsx` | The frame moved; the old path re-exports it (`StudioCourseShell`, `StudioCourseShellProps`, `tabFromPath`). The bar's `LessonSwitcher` and `BuilderBarControls` are `next/dynamic` (`ssr: false`), so only the builder tab fetches them. |

No route budget constant was changed (`scripts/route_budgets.mjs` untouched), no new locale key (the placeholder uses the existing "Loading…"), design tokens only, no `lib/llm-options` import, no file from features/player, features/tutor, features/settings, ProductAppShell, app/(market), i18n/locales, shared/design, shared/ui/antd-compat or docs/evidence/item47* touched.

## Static proof (source graph, run in this phase)

Two throwaway probes measured the studio's import graph: at `d3bd6c37`, and in the worktree after the split. Static edges only (dynamic `import()` cut), package specifiers counted as reached.

| Entry | At `d3bd6c37` | After this branch |
|---|---|---|
| `features/studio/tabs/StudioTabView.tsx` | 68 studio modules, **10** BlockNote/dnd-kit refs (OutlineTree ×2, OutlineRows, BlockLibrary, BlockCanvas, DropZone, CanvasBlock, RichTextEditor ×2 incl. `@blocknote/core/style.css`, richText) | 106 modules, **0** |
| `features/studio/StudioCourseShell.tsx` | 23 modules, 0 | 99 modules, 0 |
| `features/studio/tabs/BuilderTab.tsx` (+ dynamic) | — | 0 static, reaches BlockNote and dnd-kit through its chunk |
| `app/(create)/create/courses/[courseId]/[tab]/page.tsx` | — | 107 modules, 0 |

The same assertion is now a spec (`tests/studio/builder-deferral.spec.tsx`, first block): Course, Settings, Preview, `StudioTabView` (dynamic edges cut) and `StudioCourseShell` reach no BlockNote/dnd-kit file; `BuilderTab` with dynamic edges followed still reaches both; `BlockCanvas.tsx` alone has no dnd-kit edge while `CanvasDnd.tsx` does.

## Tests written (vitest, to run in the heavy slot)

- `tests/studio/builder-deferral.spec.tsx` — source graph (above) plus runtime: mounting `StudioTabView tab="course"|"settings"|"preview"` evaluates no builder module (mocked `CanvasDnd`, `BlockLibrary`, `InspectorPanel`, `OutlineTree`, `RichTextEditor` would record themselves).
- `tests/studio/studio-tabs-deferred.spec.tsx` — the three non-builder tabs still paint the Course details card, the Settings sections and the preview's Markdown body (no "Rich text editor" on the preview), plus the unknown-tab sentence.
- `tests/studio/builder-bar-controls.spec.tsx` — builder tab: canvas + "Lesson" picker + "Focus mode" arrive after the chunk; course tab: same bar, none of them.
- `tests/studio/canvas.spec.tsx`, `editors.spec.tsx`, `floating-format-bar.spec.tsx`, `inline-editing-renders.spec.tsx`, `agent-flag.spec.tsx`, `tests/studio-build/builder-committed-lessons.spec.tsx` — unchanged assertions, now awaited after the dynamic chunk settles (`tests/studio/lazy-canvas.ts`: `canvasSettled`, `stubViewport`). The neighbour-render counts in `inline-editing-renders` are read after the chunk settles and before the keystroke; nothing is dropped or loosened.

## Static checks run here

- `git diff --check` — clean.
- `node ./scripts/feature-boundaries.mjs` — passed (47 known edges, 0 new) after renaming the three baseline entries from `StudioCourseShell.tsx`/`tabs/BuilderTab.tsx` to `StudioFrame.tsx`/`builder/BuilderWorkspace.tsx` (same edges, same reasons).
- `node ./scripts/file-size.mjs` — passed (697 files, 0 baselined >700; largest new file `CanvasDnd.tsx` 279 lines).
- `node --test tests/route-groups.test.ts` — 6/6 pass.
- `node ./scripts/i18n_parity.mjs` — not needed (no locale change). `node ./scripts/build-tokens.mjs --check` — not needed (no token change).

## Pending for the heavy slot (in order)

1. `npm ci`; `npm run typecheck`; `npm run test:node`; targeted `npm run test:unit -- tests/studio tests/product-shell/studio-one-bar.spec.tsx tests/studio-build`; full `npm run test:unit`; `npm run lint`.
   - Watch items: `tests/studio/inspector-panel.spec.tsx` and `properties.spec.tsx` mount the inspector directly (not through the canvas) and were not touched; `canvas.spec.tsx` installs `matchMedia` per file because the shared setup's spy is removed by `restoreAllMocks` between tests and the layout provider reads it on mount.
2. ONE production build + `npm run perf:check`, constants unchanged: builder must stay ≤ 1230 KB (baseline 1207–1211 KB) and every other row green (discover 45/45 with ~31 B slack, progress 15/15 — the split must not add a byte to those rows).
3. Per-tab chunk measurement (`measure-chunks.mjs`, as in `docs/evidence/item474-pra/`): route JS for the builder request path vs the same route with `requestPath: /create/courses/perf-budget/course` (and `settings`, `preview`), naming the BlockNote/ProseMirror/Tiptap (~590.5 KB decoded / 179.7 KB transfer) and dnd-kit chunks and showing they are absent from the non-builder tabs. Target: non-builder tabs ~5× below the 1207–1211 KB builder baseline; builder unchanged (still loads its chunk after hydration).
4. Browser proof at 1440×900 and 390×844: each of the four studio tabs renders, the builder tab after its lazy load (no layout jump beyond the placeholder), and the keyboard path — builder focus shortcut (Ctrl+.), panel toggles from the bar and overflow, the drag handle's Space/arrow reorder — plus tab switching course → builder → settings → preview.
5. Then push, open the PR and watch CI.

## Deviations and risks

- The builder now paints a "Loading…" placeholder for the chunk's first paint instead of the canvas; at 1440 and 390 the height differs from the canvas until the chunk lands. Whether that reads as a layout jump is for the browser proof (item 4).
- The bar's lesson picker and panel controls on the builder tab are `ssr: false`: like the workspace, they paint after hydration on that tab only.
- `CanvasBlock`'s drag handle now calls dnd-kit's `listeners.onKeyDown` before the canvas's own keyboard reorder, so a focus that did not start a dnd-kit drag still reorders (existing spec) and a dnd-kit drag places through the pointer sensor. Both paths can dispatch the same move; no assertion changed.
- `features/studio/canvas/BlockCanvas.tsx` still re-exports `CanvasDnd` (a `next/dynamic` const) from the same module as the outcomes, for import compatibility with the workspace and specs.
