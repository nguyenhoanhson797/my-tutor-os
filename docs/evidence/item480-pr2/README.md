# Item 480 / CTO item 473 - PR2 lazy-gated antd and antd-free everyday shell

Pull request: **https://github.com/nguyenhoanhson797/my-tutor-os/pull/512** (base `main`,
head `nguyenhoanhson797/item480-pr2-lazy-gated`). It was merged by the repository owner
(`nguyenhoanhson797`) at `2026-12-16T02:05:43Z` on head
`21b3725fc25f6a819da3d974d8510db69aec996c`, not by this worker. A follow-up PR on the same
branch carries the final test-only stabilization (`3d52bb22`) and this evidence commit.

Code commits: **`ccfd7084`** (initial PR2 lazy gate and compat port),
**`48677202e2dfd67edd0ac6c1e4c9ee80871d049f`** (compat behavior and shell test contracts),
**`0e88baf2ec861f3184c1c43746413daa2ea474cc`** (compat tooltip hover-only default like antd),
**`05e6217710966881c5dbf69b85855fafab4b5d52`**, **`21b3725fc25f6a819da3d974d8510db69aec996c`**
and **`3d52bb221660cba343b985f24660ecb802f96cfc`** (test timing stabilization), followed by
the evidence/README commit. The production build, typecheck, lint, static checks, chunk
measurement and browser runs were made from the product-code tree at `0e88baf2`; `05e62177`,
`21b3725f` and `3d52bb22` change tests only. CI on the PR heads owns the final gate; `check-pr`
was not run locally.

Captured **2026-12-16** on Windows, production build (`Next.js 16.4.6`, 39/39 pages), seed-mocked
`/api` reads, headless Chromium:

- `logs/build.log` - production build exit 0.
- `logs/perf-check.log` - `npm run perf:check` exit 0, all 9 published budget rows green.
- `docs/evidence/item480-pr2/measure-chunks.mjs` output in `chunk-metrics.json` /
  `logs/measure-chunks.out.log` - exit 0, 18 measured routes, one antd runtime chunk present in
  the build and 0 antd chunks on every route's initial graph.
- `browser-evidence.json` / `logs/browser-evidence.out.log` + `screenshots/` - exit 0 on the
  final run (`serverPid 18460`, port `55779`, torn down by the script), 0 failures.
- `logs/typecheck.log` exit 0; `logs/lint.log` exit 0 (0 errors, 110 warnings);
  `logs/static-checks.log` all checks passed; `logs/vitest-targeted.log` 26 files / 240 tests
  passed; `logs/vitest-lesson-layout.log` 18/18 passed; `logs/vitest-agent-home.log` 37/37
  passed; `logs/vitest-agent-settings.log` 33/33 passed; `logs/vitest-full.log` 225 files /
  2509 tests passed (one non-failing unhandled `act` warning from `tests/agent-settings.spec.tsx`
  was then fixed by awaiting the engines workspace read; targeted rerun 33/33 passed; a clean
  full rerun was blocked by free RAM below the 3.0 GB gate and left to the CI shards).

## Scope - what changed in PR2

- `shared/antd/AntdProvider.tsx` is now a thin `React.lazy(() => import("./AntdRuntimeProvider"))`
  gate with `Suspense fallback={null}`; the real antd registry/theme/App implementation moved to
  `shared/antd/AntdRuntimeProvider.tsx`.
- Everyday route groups `(product)`, `(platform)`, `(market)`, `(create)` and `(settings)` mount
  only `ProductAppShell`; they no longer import or mount `AntdProvider`. `(admin)/layout.tsx`
  keeps the lazy `AntdProvider` for real antd surfaces. Root layout never mounts antd.
- Everyday UI controls use the antd-free compatibility layer:
  `shared/ui/antd-compat/{forms,inputs,layout,menu,overlays,select,widgets}.tsx`,
  `shared/ui/antd.ts`, `shared/ui/Select.tsx`, `shared/ui/controls.tsx`,
  `shared/ui/antd-button.tsx`, `shared/ui/antd-modal.tsx` and `shared/ui/x.tsx` (replacing
  `x.ts`). `GalleryPage.tsx` uses the compat `ConfigProvider`; `SettingsMain.tsx` comment updated.
- Compat components keep the DOM/ARIA/token contract the shell and tests rely on: menu roving
  focus/typeahead/submenus/Escape, keyboard tabs, dialog fallbacks, controlled selects,
  Radio/Checkbox/Form/Switch semantics, calendar/month navigation and overlays.
- Removed `dayjs` from the compat `Calendar` and `PlannerPage` (native `Date` arithmetic and
  `YYYY-MM-DD` formatting) so the route budgets stay green without changing budget constants or
  Calendar display/API.
- Tests added/updated:
  - `tests/product-shell/antd-free-shell.spec.tsx` - shell call sites render without antd or
    `AntdProvider` (antd/registry imports throw), keyboard account/language/studio menu behavior.
  - `tests/shared-antd/antd-provider-lazy.spec.tsx` - lazy gate renders no child before the
    runtime resolves and the gate uses dynamic import, not a static antd import.
  - `tests/shared-antd/tabs.spec.tsx` - compat `Tabs` mounts only the active pane until visited
    and drops hidden panes with `destroyOnHidden`.
  - `tests/shared-antd/antd-mounting.spec.ts` - every everyday layout is antd-free; only
    `(admin)` and `shared/antd` may import real antd; compat bridge and `x.tsx` stay antd-free.
  - `tests/route-groups.test.ts` - everyday groups compose `ProductAppShell` without
    `AntdProvider`/`DiscoverShell`; `(admin)` keeps lazy `AntdProvider`; the 8 published route
    budgets and root shell budget constants are asserted unchanged.
  - `tests/settings/antd-scope.spec.tsx`, `tests/shared-antd/antd-provider.spec.tsx`,
    `tests/shared-antd/segmented-control.spec.tsx`, `tests/shared-antd/select-control.spec.tsx`
    updated to the compat/lazy contract without weakening existing assertions.
- `shared/ui/Drawer.tsx` keeps a jsdom fallback when `<dialog>.showModal`/`close` are absent.
- Compat `Tooltip` defaults to hover-only like antd and only shows on keyboard focus when the
  caller passes `trigger={["focus"]}`; the shared `Tooltip` keeps its focus behavior for its own
  callers (and gains an optional `focusTrigger` prop, default true).
- Compat `Tabs` mounts inactive panes only after first visit (matching antd), which also fixes
  the duplicate `Linear Algebra` text in the operator tests while keeping their assertions
  intact; compat controls drop duplicate `title` attributes that broke
  `tests/native-button-title.test.ts`, and Select/Segmented option titles sit on the visible
  label span as before.
- Latent test races exposed by CI timing were stabilized without weakening assertions:
  `tests/learner-player/lesson-layout.spec.tsx` flushes the initial private-note read inside
  `act`; `tests/learner-home/agent-home.spec.tsx` waits for the resumed conversation stage
  before clicking the live `New chat` button; `tests/agent-settings.spec.tsx` awaits the
  mounted engines workspace's initial read (`Built-in` heading) before its synchronous key
  validation flow finishes.

PR2 is strictly slice 2 of item 480. PR3 items (locale/theme split, `DiscoverShell`, anonymous
shell work) are **not** in this branch. No backend file changed.

## Route budgets (raw production JS, no budget raised)

`npm run perf:check` (`logs/perf-check.log`), PR1 baseline from
`docs/evidence/item480-pr1/README.md`:

| Route | PR1 baseline | PR2 after | Budget | Result |
|---|---:|---:|---:|---|
| `/learn/today` | 208 KB | **133 KB** | 214 KB | OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 308 KB | **254 KB** | 321 KB | OK |
| `/settings/[section]` | 114 KB | **111 KB** | 117 KB | OK |
| `/discover` | 45 KB | **45 KB** | 45 KB | OK |
| `/create/courses/[courseId]/[tab]` | 1211 KB | **1207 KB** | 1230 KB | OK |
| `/learn/courses` | 36 KB | **34 KB** | 37 KB | OK |
| `/learn/progress` | 15 KB | **15 KB** | 15 KB | OK |
| `/learn/planner` | 56 KB | **63 KB** | 65 KB | OK |
| `root-app-shell` | 1345 KB | **686 KB** | 1369 KB | OK |

`/learn/planner` grew from 56 to 63 KB because `PlannerPage` now carries the native-date compat
`Calendar` path instead of `dayjs`, and remains under its 65 KB budget with 2 KB headroom.

## Chunk transfer / decoded evidence

From `chunk-metrics.json`: production server started hidden on `127.0.0.1:55641` (`serverPid
5712`, torn down by the script), each route requested with `Accept-Encoding: gzip`, every
`/_next/static/chunks/*.js` referenced by the route HTML fetched and measured (gzip transfer
bytes and decoded bytes). Antd chunk detection scans built chunk files for
`ant-design|@ant-design|cssinjs|@rc-component|rc-field-form|rc-picker|rc-virtual-list`
markers; the only detected antd chunk in the build is **`196.20969d00da2ea77f.js`**
(263,519 bytes raw, marker `ant-design`), reachable only through the lazy `AntdProvider` in
`(admin)`. No measured route loads it.

| Route | PR1 transfer / decoded, antd chunks | PR2 transfer / decoded, antd chunks | Change |
|---|---:|---:|---:|
| `/learn/today` | 656.2 / 2105.5 KB, 2 antd (`231.8 / 713.1 KB`) | **414.7 / 1372.6 KB, 0** | **-241.5 / -732.9 KB**, antd 0 |
| `/learn/courses/perf-budget/lessons/perf-lesson` | not measured in PR1 | 452.8 / 1493.4 KB, 0 | - |
| `/settings/agents` | not measured in PR1 | 410.0 / 1350.0 KB, 0 | - |
| `/settings/general` | not measured in PR1 | 410.0 / 1350.0 KB, 0 | - |
| `/discover` | not measured in PR1 | 388.3 / 1284.7 KB, 0 | - |
| `/create/courses/perf-budget/builder` | not measured in PR1 | 755.3 / 2445.9 KB, 0 | - |
| `/learn/courses` | not measured in PR1 | 384.8 / 1273.5 KB, 0 | - |
| `/learn/progress` | not measured in PR1 | 379.3 / 1254.8 KB, 0 | - |
| `/learn/planner` | not measured in PR1 | 394.7 / 1302.1 KB, 0 | - |
| `/platform-admin` | not measured in PR1 | 417.6 / 1378.7 KB, 0 | - |
| `/signin` | 383.6 / 1268.3 KB, 0 | 383.7 / 1268.5 KB, 0 | +0.1 / +0.2 KB (unchanged) |
| `/signup` | 383.8 / 1268.5 KB, 0 | 383.9 / 1268.7 KB, 0 | +0.1 / +0.2 KB (unchanged) |
| `/verify-email` | 381.5 / 1262.1 KB, 0 | 381.6 / 1262.3 KB, 0 | +0.1 / +0.2 KB (unchanged) |
| `/privacy` | 375.8 / 1248.6 KB, 0 | 375.9 / 1248.8 KB, 0 | +0.1 / +0.2 KB |
| `/terms` | 375.8 / 1248.6 KB, 0 | 375.9 / 1248.8 KB, 0 | +0.1 / +0.2 KB |
| `/licenses` | 378.0 / 1254.5 KB, 0 | 378.1 / 1254.7 KB, 0 | +0.1 / +0.2 KB |
| `/admin/users` | - | 307 redirect -> `/platform-admin`, 0 antd | server redirect |
| `/create/courses` | - | 404 (not a route), 0 antd | - |

The public routes stay effectively unchanged from PR1 (0 antd chunks, 0 session-gate calls on
all except `/signup`'s single page-view handshake, 0 `/ui/context` calls). For the item 480 lane
3 baseline recorded in PR1 README (`/signin`: 638.6 KB transfer / 2020.4 KB decoded, 2 antd
chunks `226.9 / 696.4 KB`, 3 `/auth/session` calls), PR2 keeps PR1's
**383.7 / 1268.5 KB, 0 antd, 0 session calls**. `/admin/users` redirects server-side (307) to
`/platform-admin`; `/platform-admin` lives in `(platform)` and renders compat controls.

## Browser evidence - seed-mocked headless Chromium

Method: production `next start --hostname 127.0.0.1 --port <ephemeral>` spawned by Node with
`windowsHide: true`, `MYTUTOROS_API_BASE_URL=http://127.0.0.1:9`, `chromium.launch({ headless:
true })`. Every `/api/**` request was fulfilled by Playwright from seeds (`seedMode` in
`browser-evidence.json`); no real API, database, Docker stack, owner Postgres (`47432`) or real
owner data was contacted. Viewports: desktop **1440x900** and mobile **390x844**.

### Everyday routes - signed-in shell, both viewports

All 7 routes at both viewports had status 200, exactly one `main#platform-main`, `.mt-product`
shell with section navigation (builder uses its chromeless studio bar and breadcrumb instead),
no horizontal overflow, **0 antd chunk requests**, **0 page errors**, **0 unexpected console
errors**, **0 unseeded API calls**. `/settings/general` logs one expected console resource
error for the seeded `/api/settings` 404 (filtered as expected).

| Route | 1440x900 | 390x844 | Antd chunks | Overflow |
|---|---|---|---|---|
| `/learn/today` | ok | ok | 0 | false |
| `/learn/courses` | ok | ok | 0 | false |
| `/learn/progress` | ok | ok | 0 | false |
| `/learn/planner` | ok | ok | 0 | false |
| `/settings/general` | ok | ok | 0 | false |
| `/discover` | ok | ok | 0 | false |
| `/create/courses/course-1/builder` | ok | ok | 0 | false |

### Public routes - bare layout, both viewports

| Route | Viewport | `main#platform-main` | `.mt-product` | Product nav / topbar | `/auth/session` | `/ui/context` | Antd | Console / page errors | Overflow |
|---|---|---:|---:|---|---:|---:|---:|---|---|
| `/signin` | 1440, 390 | 1 | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/signup` | 1440, 390 | 1 | false | false | 1* | 0 | 0 | 0 / 0 | false |
| `/verify-email` | 1440, 390 | 1 | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/privacy` | 1440, 390 | 1 | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/terms` | 1440, 390 | 1 | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/licenses` | 1440, 390 | 1 | false | false | 0 | 0 | 0 | 0 / 0 | false |

\* `/signup`'s single session read is the existing page-view funnel handshake from PR1; not a
shell gate. Anonymous `/discover` (both viewports): 200, 1 `/auth/session`, 0 `/ui/context`,
0 antd chunks, 0 console/page errors, no overflow; desktop LanguageSwitcher dropdown is visible
and keyboard-operable, mobile hides it as designed.

### Keyboard self-test (both viewports, 1440 and 390)

All focused triggers/menu items observed `outline-style: solid; outline-width: 2px` token focus
rings.

| Check | Observed result |
|---|---|
| Account menu trigger | `button` `aria-label="Account"`, `aria-haspopup="menu"`, `aria-expanded` false -> true, focus ring visible. |
| ArrowDown / ArrowDown | Opens menu, focuses first item **Notifications**, then **Settings**. |
| End / Home | End focuses **Sign out**; Home returns to **Notifications**. |
| Typeahead `s` | Jumps to **Settings**. |
| Language submenu | ArrowUp/arrow to **Language**, ArrowRight opens submenu and focuses **English**, ArrowLeft returns to Language with submenu closed. |
| Escape | Closes menu and returns focus to Account trigger; Enter reopens; Escape closes again. |
| Builder overflow (`More actions`) | ArrowDown opens menu first item **Course details**; End **Create course**; Home **Course details**; typeahead `p` **Preview lesson**; Escape closes and returns focus to More actions. |
| Anonymous `/discover` language switcher | Desktop visible: ArrowDown first **English**, End **Tiếng Việt**, Escape closes/focus Language. Mobile hidden (`ok: true` expected hidden). |
| Antd requests during keyboard runs | 0 on every keyboard scenario; 0 page errors, 0 unexpected console errors. |

## Screenshots (unedited viewport captures, 20 files)

All under `screenshots/`:

| Route / state | 1440x900 | 390x844 |
|---|---|---|
| `/learn/today` | `today-1440.png` | `today-390.png` |
| `/learn/courses` | `courses-1440.png` | `courses-390.png` |
| `/learn/progress` | `progress-1440.png` | `progress-390.png` |
| `/learn/planner` | `planner-1440.png` | `planner-390.png` |
| `/settings/general` | `settings-general-1440.png` | `settings-general-390.png` |
| `/discover` | `discover-1440.png` | `discover-390.png` |
| Builder | `builder-1440.png` | `builder-390.png` |
| Account menu keyboard state | `keyboard-account-menu-1440.png` | `keyboard-account-menu-390.png` |
| Builder overflow menu keyboard state | `keyboard-builder-menu-1440.png` | `keyboard-builder-menu-390.png` |
| Anonymous `/discover` | `anonymous-discover-1440.png` | `anonymous-discover-390.png` |

Visual read by eye of `today-1440/390`, `settings-general-1440`, `builder-1440`,
`discover-1440` and `keyboard-account-menu-1440`: shell, nav rail, menus, cards and builder bar
render intact with no clipping/overflow. The remaining captures were verified by the DOM/geometry
probes above rather than individually inspected by eye.

## Self-judge against PR2 requirements

| Requirement | Verdict | Evidence |
|---|---|---|
| Antd runtime not loaded on everyday routes | **PASS** | `chunk-metrics.json` 0 antd chunks on all 7 everyday routes + public routes; browser evidence 0 antd requests on every signed-in route, public route, keyboard run and anonymous discover; `antd-mounting.spec.ts`. |
| Antd loads only where a heavy surface needs it | **PASS (gated, unit-verified)** | `(admin)/layout.tsx` keeps lazy `AntdProvider`; `antd-provider-lazy.spec.tsx` proves null fallback until dynamic runtime resolves; `/admin/users` redirects 307 before browser render. No live admin page currently uses antd controls, so a browser network load of chunk `196...` is not triggered and was not claimed. |
| Public routes unchanged (no antd, 0 session gate) | **PASS** | Browser table: bare layout, 0 antd, 0 `/ui/context`, 0 session reads except `/signup` 1 handshake; PR1 vs PR2 chunk drift <= 0.2 KB; route-groups/antd-mounting tests. |
| Route budgets green without raising constants | **PASS** | `perf-check.log` all 9 rows OK; budget constants asserted unchanged in `tests/route-groups.test.ts`; `/discover` 45/45 and `/learn/progress` 15/15 at limit but not over. |
| Design and behavior identical at 1440/390, keyboard/a11y | **PASS (visual + DOM probes)** | 14 everyday route/viewport renders, 6 public routes x2, keyboard self-test account/builder/language menu both viewports, 16 screenshots; no overflow, token focus rings, no new UI strings (`i18n:check`). Not a pixel-diff against a pre-PR2 build. |
| No new UI strings, no `lib/llm-options` import | **PASS** | `i18n:check` parity/audit passed; no `llm-options` reference in the diff. |
| New/changed tests cover shell without antd, lazy gate, menu keyboard, budgets | **PASS** | `antd-free-shell.spec.tsx`, `antd-provider-lazy.spec.tsx`, `tabs.spec.tsx`, `antd-mounting.spec.ts`, `route-groups.test.ts`; targeted 26 files / 240 tests passed; full suite 225 files / 2509 tests passed in `logs/vitest-full.log` with one act warning fixed in `agent-settings.spec.tsx` (targeted 33/33 passed); CI 4/4 vitest shards green on the PR head. |
| Item 469 outline files not touched | **PASS (production files)** | None of `LessonChrome`, `LessonLayout`, `BuilderOutline`, `OutlineRows`, `OutlineRow`, `BlockCanvas`, `LessonOutlinePanel`, `LessonContextRail`, `LessonMap`, `lessonLinks`, `StudioShell`, `OutlineTree`, `BuilderTab`, `LessonExperience`, `useDrawerFocus` changed. `PlannerPage.tsx` changed for dayjs removal but is not on that list; `tests/learner-player/lesson-layout.spec.tsx` (an item 469 test file) got a note-flush `act()` helper only, no assertion changed. |
| No backend change, no merge by this worker, `check-pr` not run | **PASS** | Diff is web-only + `docs/evidence/item480-pr2/`; no local `check-pr` run. PR #512 was merged externally by the owner (`nguyenhoanhson797`) at `2026-12-16T02:05:43Z`; this worker did not merge it. |

## Deviations and notes

- Ported only the PR2 portions of the WIP branch `8ab328fcc08499899c6839dfd727911b7ae511e1`;
  PR3 locale/theme split, `DiscoverShell` and anonymous shell work were left out.
- Removed `dayjs` from compat `Calendar` and `PlannerPage` to meet route budgets with native
  `Date` arithmetic/formatting; Calendar props/behavior and display remain intact.
- Compat `Tabs` now mounts each pane only after first visit (like antd) to avoid mounting hidden
  panes up front; this fixed the only two unit-test failures (`operator-console.spec.tsx`,
  `operator-curation.spec.tsx` duplicate `Linear Algebra` text) without weakening assertions.
- Removed duplicate `title` attributes on compat Send/Segmented/Select wrappers to satisfy
  `tests/native-button-title.test.ts`; titles remain on the visible label span.
- `next-env.d.ts` had only a generated line-ending difference and was restored/not committed.
- `shared/ui/Tooltip.tsx` gained an optional `focusTrigger` prop (default true, so its existing
  callers/tests keep focus-triggered hints); compat `Tooltip` passes `trigger.includes("focus")`
  to match antd's hover-only default and stop an out-of-`act` focus state update in the item 469
  canvas test.
- CI stabilization touched latent races outside the item 469 production checklist:
  `tests/learner-player/lesson-layout.spec.tsx` (item 469 test file) now flushes the initial
  note read inside `act`; `tests/learner-home/agent-home.spec.tsx` waits for the resumed
  conversation stage before clicking the live `New chat` button (the button moves from the
  briefing header to the conversation rail during the resume morph, so an earlier node
  reference could detach before the click); `tests/agent-settings.spec.tsx` now awaits the
  engines workspace's initial `Built-in` read so its state update lands inside `act` before
  the test ends. No assertion was weakened.
- Outline overlap note: no item 469 outline/shell/core production file from the forbidden list
  was edited; `PlannerPage.tsx` is the only learning-path file touched (dayjs removal), and
  `tests/learner-player/lesson-layout.spec.tsx` is the one item 469 test file touched. Flag
  both for merge overlap with item 469.
- Hidden-spawn mechanisms: every heavy command used `Start-Process -WindowStyle Hidden` with
  `cmd.exe /c "<command> > log 2>&1"`; Node evidence scripts spawn `next start` with
  `windowsHide: true`; Playwright uses `chromium.launch({ headless: true })`; one production
  build ran at a time; RAM free was checked >= 3.0 GB immediately before `npm ci`, builds and
  browser runs.

### RAM samples (GB free immediately before heavy step)

| Step | Free GB |
|---|---:|
| `npm ci` | 4.80 |
| production build (final) | 4.24 |
| `measure-chunks.mjs` (final) | 4.68 |
| `browser-evidence.mjs` (final) | 4.64 |
| targeted vitest (final) | 4.56 |
| full vitest #4 (`--maxWorkers=4`, final) | 4.48 |
| earlier production build #2 / full vitest #1 / browser runs | 5.98 / 3.60 / 3.52-4.16 |

## Not verified / limits

- `check-pr` was not run locally (PR2 instruction); CI on PR #512 (green on `21b3725f`) and
  on the follow-up PR carrying the last two commits is the gate.
- Full browser rendering against a real backend/database was not run; all `/api/**` reads were
  Playwright seed-mocked and no owner data or owner Postgres `47432` was touched.
- A browser visit that actually loads the real antd runtime chunk `196...` was not exercised:
  `(admin)/users` server-redirects 307 to `/platform-admin` (compat controls), so the only
  proof of the lazy gate is the unit test plus the emitted chunk. No live admin screen currently
  mounts real antd controls.
- Screenshot comparison is visual inspection of representative captures + DOM/overflow probes
  on all routes, not a pixel diff against a pre-PR2 production build.
- Full vitest #4 was run locally with `--maxWorkers=4` to avoid the worker-startup timeouts seen
  in the first full run under memory pressure; CI runs the normal 4-shard matrix. (Earlier
  full-vitest attempts #2/#3 were stopped/reset after code/test stabilization.)
- Pending-once (RAM): a clean full local rerun after the final test-only stabilization
  (`3d52bb22`) was not started because free RAM fell below the 3.0 GB heavy-step gate; the
  prior full run passed all 2509 tests, the stabilized `agent-settings.spec.tsx` passed 33/33
  on its own, and CI's four shards run the full suite on the final head.
- Windows only; CI Linux checks (web build, vitest shards, static, typecheck, lint, backend)
  ran/own final verification on PR #512.
