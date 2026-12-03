# Agent activity drawer — PR A result (shell, fixture adapter, rows, perf)

Item 79, PR A of the A/B/C plan in `docs/design/79-agent-activity-drawer-ui.md` (§9). Branch
`nguyenhoanhson797/item79-drawer-pr-a`, fresh from `main` at `1208b71a`. PR A only: the shell, the
fixture adapter, the seven row kinds, sub-agent span indentation and the 5,000-event perf test. No
product surface mounts the drawer; PR B and PR C are untouched.

## What is in this PR

- `shared/agent-activity/adapter.ts` — the contract agreed with tutor-ai-agent (spans, opaque
  cursor, server-side `kinds`/`q` with a `total`), coded to unchanged from memo §5.
- `shared/agent-activity/model.ts` — the seven row kinds (`row`, `message`, `input`, `tool`,
  `proposal`, `build.lesson`, `subagent`), the span walk (`parentSpanId`), the page-boundary guard
  (a cut span is depth 1, not a faked parent), and the tree (`mode > session > turn`, with a
  single-turn session collapsing its turn level and a `pruned` banner group). It wraps the existing
  `shared/chat/activity.ts` reducer rather than re-parsing tool/thinking/status/`course_build.*`
  payloads.
- `shared/agent-activity/rowLog.ts` — the O(1) append path the live tail uses, benchmarked below.
- `shared/agent-activity/format.ts`, `window.ts` — locale formatters and the 150-row render window.
- `shared/ui/AgentActivityDrawer.tsx`, together with `shared/agent-activity/ActivityDetail.tsx` and
  `shared/agent-activity/rows/*` — the shell on `OverlayPanel` (its path is the memo's §1), the
  detail pane (full args/result/payload, Copy JSON, no UI-side hiding), and one component per row
  kind. Sub-agent rows reuse the master's components; only indentation and one collapsible
  `sub-agent · <key> · n events` group differ. The drawer is not exported from the `shared/ui`
  barrel: it is a composed surface, not a kit primitive, and a barrel export would put the whole
  activity module into every `@/shared/ui` importer's static graph, against the memo's "no route's
  first load grows" rule. The provider loads it with `next/dynamic` / `ssr: false` by path.
- `shared/agent-activity/AgentActivityProvider.tsx` — `useAgentActivity().openActivity({scope, id,
  mode?, preset?})`, with the drawer loaded `next/dynamic` / `ssr: false`.
- `shared/ui/OverlayPanel.tsx` — two additive props: `size="wide"` (the memo's one addition) and a
  caller-owned `header` with `aria-label`, plus `onEscape` so the drawer closes its detail before the
  panel. Existing callers are unchanged; a spec pins both shapes.
- `shared/design/source/primitives.mjs` — `activityDrawer` (720 px) and `activityDetail` (320 px)
  dimensions, generated into the scale; `shared/ui/styles.ts` registers the two names with `cn`.
- `locales/<lang>/activity.json` — a new `activity` namespace, all seven locales, no `app.json`
  edit. `i18n/init.ts` loads it; the audit script merges it so its keys are checked.
- `app/lab/agent-activity` + `features/agent-activity-lab` — the memo's "lab opener", under the same
  `/lab/*` production gate as `/lab/generative-ui`. This is the only opener in PR A.
- `tests/agent-activity/` — five specs (model/adapter, shell, perf, locales, geometry) and the
  OverlayPanel spec.

## Checks I ran, and their results

Run on this machine, 2026-12-03, against the branch head. No screenshots and no dev server: the CTO
schedules the heavy slots, so the capture/browser step was left out on purpose (see "not verified").

| Check | Result |
|---|---|
| `tsc --noEmit` (whole web project) | 0 errors |
| `eslint` on every touched file | 0 errors, 0 warnings |
| `vitest run tests/agent-activity` (`--maxWorkers=1`) | 45 passed / 45, stable across two runs |
| `npm run tokens:check` | up to date |
| `npm run contracts:check` | clean |
| `feature-boundaries` | 0 new edges |
| `dependency-cruiser` on the touched roots | no violations |
| `file-size` | passed (the model was split under the 700-line limit) |
| `i18n_parity` / `i18n_audit --file shared/agent-activity` | OK; every activity key resolves in all seven locales |

## The 5,000-event budget

The memo (§8) pins ≤ 16 ms per live append over a 5,000-event log with a 1,000-event burst.

A whole-log re-fold per append is O(n): measured at a 39 ms median and a 215 ms worst case on 5,000
rows, so it cannot meet the budget. The live tail therefore appends through `ActivityRowLog`, which
keeps the span maps beside the rows and does O(1) work per event. Measured through that path:
**median 0.035 ms, p99 0.28 ms** over 1,000 appends — ~450× under the memo's number. The spec
asserts p99 ≤ 16 ms and median < 1 ms; a single append can still be caught by a GC pause (17 ms once
on this shared machine), which is why the assertion is a percentile, not the max. An O(n) regression
moves the median into the tens of milliseconds, which the p99 assertion catches.

The render window is 150 rows with a `nextWindowSize` sentinel step, as the memo specifies. No
virtualization library is installed.

## Not verified

- **Screenshots / browser review against the mocks.** Left out on purpose (shared machine, no dev
  server, no captures). The geometry the mocks pin (720 px drawer, 320 px detail, `lg` two-pane) is
  pinned from the token source by `tests/agent-activity/geometry.spec.ts`, not by a pixel diff. The
  design review against `mock-1440.html` / `mock-390.html` still needs a human or a scheduled slot.
- **The real build opener and the build pill** — PR C, by the memo's plan.
- **A real backend adapter** — PR B; this PR ships the fixture only, and no HTTP call is made.

## Pre-existing failures this branch does not fix

- `tests/design/no-raw-design-classes.spec.ts` fails on `main` for two unrelated files:
  `features/my-courses/CreatedCourseCard.tsx:13` (the word "shadow" in a comment) and
  `shared/api/platform.ts:18` (`#252` in a comment read as a hex colour). The branch's own files are
  clean under the same scan.
- `i18n_audit` reports pre-existing literal-text findings across the repo and exits 1; the
  activity module's files add none (`--file shared/agent-activity` is clean).
