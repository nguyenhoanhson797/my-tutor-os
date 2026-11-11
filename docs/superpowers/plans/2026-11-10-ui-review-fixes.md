# UI Review Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every finding in the 2026-11-10 UI review: broken or misleading screens first, then consistency, then copy and polish, without changing product behavior except where a task says so.

**Architecture:** Most fixes are presentational and run through the existing kit (`@/shared/ui`, `@/shared/ui/antd`) and tokens. One new shared primitive (`PageContainer`) gives every product page the same frame. Navigation fixes stay compiled: labels change in the backend catalog and route grouping changes in `features/app-shell/nav.ts`. Behavior changes are isolated in Task 9 and gated on owner approval.

**Tech Stack:** Next.js 16.4 / React 19, antd 6 through `shared/ui`, Tailwind with generated tokens, i18next (7 locales), FastAPI backend (`mytutoros/platform`), Vitest, pytest, Playwright capture script.

**Spec:** `.ui-audit-redesign/review-2026-11-10/REVIEW.md` (findings) and the screenshots in the same folder. Code locations come from four read-only investigations on 2026-11-10 and are cited per task.

## Before you start (owner decisions)

1. **Release freeze.** Context Rail says feature work is frozen until the baseline is committed (`uncommitted-baseline-blocks-the-release`, `clean-the-baseline-and-create-the-beta-tag`). The owner either (a) schedules this plan after the beta tag, or (b) explicitly allows these UI fixes as an exception. Do not start without one of these.
2. **Tracking.** The CTO files one rail `task` per plan task under the matching phase. Tasks 7 and 8 extend the existing items `build-the-product-settings-page` (P1.3) and `fix-public-creator-profiles-and-dead-legacy-routes` (P1.5) instead of new ones. Each task closes through `rail check` and `rail loop review` against its own candidate commit.
3. **Defaults this plan takes** (change before starting if you disagree):
   - Sub-nav labels: Learn "Paths" becomes **"My Paths"**; Teaching "Paths" becomes **"Path Builder"**.
   - `/learn/planner`, `/goals`, `/plans` highlight **Today**. `/organizations` and `/course-packages` belong to **Account**.
   - `/admin/users` redirects to `/operator`. `/handoff` is hidden in product-only mode.
   - The logo wordmark ("myTutorOS") is brand artwork from the logo-assets plan and is **not changed** here.
   - Course language becomes a Select of the 7 product locales. A stored value outside the list stays as an extra option.

## Global Constraints

- Imports: `antd` only through `@/shared/ui` or `@/shared/ui/antd`. New primitives go in `shared/ui`, are exported from `shared/ui/index.ts`, registered in `shared/ui/registry.ts` and shown at `/design`.
- No raw hex/rgb, `text-[NNpx]`, `dark:`, fixed weights (`font-medium`…), raw radius/shadow, or arbitrary fixed lengths in feature code (DESIGN_SYSTEM.md "Rules"). Never edit `shared/design/generated/**`.
- All copy through `t()`. Every new key goes in all 7 `locales/{en,zh,de,fr,pl,uk,vi}/app.json`. English value = key.
- Presentational tasks must not change fetch, draft, autosave, CSRF, enrollment or DnD behavior (web AGENTS.md rule 9).
- Accessibility: every control keeps an accessible name, and focus stays visible.
- Testing follows `lean-testing`: reuse existing specs, update an assertion when a decided behavior changes, and add a permanent test only for the named failures listed in Tasks 3 and 4.
- Evidence screenshots go to `.ui-audit-redesign/` only, captured on `:3300` at 1440/1024/390 with `nextjs-portal` hidden, using `review-2026-11-10/capture.mjs` (`MT_EMAIL`/`MT_PASSWORD` env vars; never write the password to disk).
- Do not commit other workstreams' uncommitted files. Commit inside `application/` first, then the root pointer, and only when the owner asks.

## Review Focus

1. **Builder states besides "0 modules":** a module with 0 lessons, and lessons present but none selected at <1280 px, where the left rail is hidden behind the "Blocks" button. Add and select controls must be reachable at 390 px. Covered in Task 3.
2. **Every theme and dark mode:** toggles, disabled buttons and empty states must read correctly in `pop`, `friendly`, `mytutor`, `mytutor-contrast`, light and dark. Covered in Task 10 (capture with each theme).
3. **Long localized labels at 390 px:** in `de` and `pl`, the sub-nav fade, course-header buttons and settings headers must not overlap. Covered in Tasks 2 and 4.
4. **A plain learner account** (not operator/admin): nav grouping, the Guardian/Learner-profile pages and the absence of operator links must be right. Covered in Tasks 2 and 6.
5. **Settings with real data** (a provider configured): the merged empty states must not hide a configured list, and "Add model" must enable. Covered in Task 6.

---

### Task 1: Shared page frame (`PageContainer`) and consistent page headers

Fixes: left edge and width drift between pages, mixed title sizes, `/create/paths` header offset.

**Files:**
- Modify: `web/shared/ui/patterns.tsx` (add `PageContainer` next to `PageHeader`, lines 1-50)
- Modify: `web/shared/ui/index.ts`, `web/shared/ui/registry.ts`, the `/design` gallery page
- Modify (wrap content in `PageContainer` and use `PageHeader` for the title):
  - `features/studio/StudioList.tsx:87`
  - `features/studio/paths/PathList.tsx:79`
  - `features/learner-home/AccountPage.tsx:63`
  - `features/learner-home/NotificationsPage.tsx`
  - `features/learner-home/memory/AgentMemoryPage.tsx`
  - `features/market/MarketSearch.tsx:70`
  - `features/platform/identity/WorkspacePage.tsx:75`
  - `features/platform/planner/PlannerPages.tsx:12`
  - `features/learning-path/{PlannerPage.tsx:419,ProgressPage.tsx:73,LearningPathPage.tsx:49}`
  - `features/my-courses/MyCoursesPage.tsx:270`
  - `features/operator/OperatorConsole.tsx:299`
  - the Today page root in `features/learner-home/AgentHomePage.tsx`

**Interfaces:**
- Produces: `PageContainer({ width?: "default" | "narrow", className?, children }): JSX.Element`.
  - `default` renders the existing common recipe `mx-auto w-full max-w-6xl px-4 py-6 lg:px-6`.
  - `narrow` keeps the same outer frame and left edge but limits **inner** content to `max-w-3xl`, left-aligned and not centered, so form pages share the left edge with wide pages.
- Produces: `PageHeader` stays the one page-title component. Its title size stays `Heading level={1} size="2xl"`. Pages that used `text-display` heroes (Account memory, Course packages, Workspaces, Goals) switch to `PageHeader`.

- [ ] **Step 1:** Implement `PageContainer` in `shared/ui/patterns.tsx`. Export it from `index.ts`, register a `PageContainer` contract (`category: "pattern"`, `variants: ["default","narrow"]`) in `registry.ts`, and add a demo to `/design`.
- [ ] **Step 2:** Replace the page wrappers listed above with `PageContainer`, and the hand-built `<h1>` blocks with `PageHeader` (keep each page's existing actions in `actions`). `PathList` gains the padding it lacks.
- [ ] **Step 3:** Add a temporary geometry probe to `capture.mjs`: for every signed-in route, record `h1.getBoundingClientRect().left` and the computed `font-size` into `report.json`.
- [ ] **Step 4:** Verify.
  - Run in `web/`: `npm run typecheck`, `npx eslint <changed files>`, `npx vitest run tests/studio/studio-list.spec.tsx tests/studio/paths.spec.tsx tests/learner-home --maxWorkers=2 --testTimeout=30000`, `npm run architecture:check`.
  - Expected: all exit 0.
  - Then run `node capture.mjs 1440`. Expected: every product page's h1 `left` is identical (±1 px) and every page title has the same font-size.

### Task 2: Navigation grouping, distinct labels and the mobile sub-nav cue

Fixes: wrong top-level tab on Organizations, Course packages and Goals; no active item on Planner; two "Paths"; clipped "TEACH…" at 390 px.

**Files:**
- Modify: `mytutoros/platform/ui/catalog.py:57-58` (Learn paths label "My Paths") and `:80` (Create paths label "Path Builder")
- Modify: `web/features/app-shell/nav.ts:48-49`
  - Add `/organizations` and `/course-packages` to `ACCOUNT_ROUTES`.
  - Add `const SECTION_ALIASES: Record<string, string> = { "/learn/planner": "/learn/today", "/goals": "/learn/today", "/plans": "/learn/today" }`, used by `activeLinkKey`.
- Modify: `web/features/app-shell/SubNav.tsx:29` (render `t(link.label)`) and `:46-54` (add an edge fade with `mask-image`, using a token variable, when `scrollWidth > clientWidth`; keep `overflow-x-auto`)
- Locales: add "My Paths" and "Path Builder", plus the existing section labels if they are missing, in all 7 locales.
- Test: `tests/platform/ui/test_context.py`, `web/tests/product-shell/nav.spec.tsx:162`

**Interfaces:**
- Produces: `activeLinkKey(pathname, candidates)` keeps its signature. For aliased paths it resolves through `SECTION_ALIASES` before matching.

- [ ] **Step 1:** Change the two catalog labels. In `test_context.py`, update any assertion on the old labels.
- [ ] **Step 2:** In `nav.spec.tsx:162`, change the expectation from `null` to the Today key, and add a case for `activeTabFor("/organizations") === "account"`. This is an existing test with a deliberately changed behavior, not a new test family.
- [ ] **Step 3:** Implement the nav.ts and SubNav changes.
- [ ] **Step 4:** Verify.
  - Run from `application/`: `pytest tests/platform/ui/test_context.py -q`.
  - Run in `web/`: `npx vitest run tests/product-shell --maxWorkers=2 --testTimeout=30000`, `npm run i18n:check`.
  - Expected: all pass.
  - Capture `/learn/planner`, `/organizations` and `/learn/today` at 1440 and 390, plus 390 with `locale: "de-DE"`. Expected: Today is highlighted on the planner page, Account is the active tab on organizations, the sub-nav shows a right-edge fade at 390, and no label overlaps.

### Task 3: Studio Builder works on an empty course (P1)

Fixes: "Pick a lesson above…" dead end and no way to add a module or lesson.

**Files:**
- Modify: `web/features/studio/canvas/BlockCanvas.tsx:88-121`. Empty branches:
  - Zero modules: show a kit `EmptyState` with an "Add module" button.
  - A module with zero lessons: keep the existing "Add lesson".
  - Lessons exist but none is selected: show the copy "Choose a lesson in the outline." and a button that opens the outline (at <xl, the same handler as the "Blocks" button at `:194-203`).
- Modify: `web/features/studio/tabs/BuilderTab.tsx:49-76`. The initial left-rail tab is `"structure"` when `draft.content.modules.length === 0`. Otherwise it stays "Block Library".
- Locales: "Start your outline", "Add a module, then add lessons to it.", "Choose a lesson in the outline.", "Open outline".
- Test: `web/tests/studio/canvas.spec.tsx` (existing file; add cases)

**Interfaces:**
- Consumes: the existing draft `dispatch` with `AddModuleOp` (`applyOps.ts:54-58`) and the op shape used at `OutlineTree.tsx:117`. No new API call.

- [ ] **Step 1:** Add two tests to `canvas.spec.tsx`. Named failure: an empty course builder offers no way to add content, which blocks the creator publish journey (P1.1).
  - `it("offers Add module when the course has no modules")`: render with zero modules; expect the button `{ name: "Add module" }`; clicking it dispatches `{ op: "add_module" }`.
  - `it("points to the outline when lessons exist but none is selected")`: expect the text "Choose a lesson in the outline." and the button "Open outline".
- [ ] **Step 2:** Run `npx vitest run tests/studio/canvas.spec.tsx --maxWorkers=2 --testTimeout=30000`. Expected: the 2 new cases FAIL and the existing cases pass.
- [ ] **Step 3:** Implement the BlockCanvas and BuilderTab changes.
- [ ] **Step 4:** Run `npx vitest run tests/studio --maxWorkers=2 --testTimeout=30000`. Expected: PASS.
- [ ] **Step 5:** Live check.
  - On `:3300`, open the empty "Python basic" course: Builder → Add module → Add lesson → the lesson opens on the canvas.
  - Do it at 1440 and 390, and save captures `builder-empty-*.png` and `builder-after-add-*.png`.
  - Then reload: the module and lesson persist (draft save path unchanged).

### Task 4: Course editor header, Course tab, Studio cards and Preview tab

Fixes: equal-weight header buttons, the duplicate Preview action, "Not saved yet" on an untouched draft, the off-style "Upload cover", the free-text Language field, the "Draft"+"Unpublished" double badge, and Preview's empty select and stock art.

**Files:**
- Modify: `web/features/product-shell/StudioShell.tsx:206-271`
  - Remove the Preview header button (the Preview tab at `:181-204` stays).
  - Save is `variant` outline.
  - Publish is primary.
  - The "…" menu is icon-only with `aria-label={t("More actions")}`.
- Modify: `StudioShell.tsx:92-99, 174-178`. The status line shows:
  - "Saved {{time}}" when `savedAt` is set;
  - "Unsaved changes" when the draft has pending ops (read the existing flag from `useCourseDraft`, `features/studio/StudioCourseShell.tsx:133`);
  - otherwise nothing.
  "Draft" stays.
- Modify: `features/studio/tabs/CourseTab.tsx:27-42` ("Upload cover" uses the kit `Button` around the existing file input; the upload handler is unchanged) and `:99-104` (Language becomes `Select` of the 7 product locales with an `Intl.DisplayNames` label; an unknown stored value is kept as an option)
- Modify: `features/studio/StudioList.tsx:153-165` (show one status badge: "Published" or "Draft"; the subtitle falls back to "No description yet") and the same in `PathList.tsx`
- Modify: `features/studio/tabs/PreviewTab.tsx:64,75-84,101` (Select `placeholder={t("Choose a lesson")}`, disabled when there are no lessons; both empties use the kit `EmptyState` with an action that links to Builder)
- Test: `web/tests/product-shell/studio-header.spec.tsx`, `web/tests/studio/studio-list.spec.tsx:110-112`, `web/tests/studio/tabs.spec.tsx`

- [ ] **Step 1:** Update the existing assertions for the decided behavior:
  - `studio-list.spec.tsx:110-112` expects a single "Draft" badge.
  - `studio-header.spec.tsx` expects no "Not saved yet" on a pristine draft and no header Preview button.
  - Add one case to `studio-header.spec.tsx`. Named failure: the header claims unsaved work on a pristine draft. Mount a draft with `savedAt=null` and no pending ops; expect the status text to be exactly "Draft".
- [ ] **Step 2:** Implement the changes.
- [ ] **Step 3:** Run `npx vitest run tests/product-shell tests/studio --maxWorkers=2 --testTimeout=30000` and `npm run i18n:check`. Expected: PASS.
- [ ] **Step 4:** Capture the 4 course tabs plus `/create` and `/create/paths` at 1440 and 390, and at 390 in `de`. Expected: one primary action in the header, buttons don't wrap into the title, and one badge per card.

### Task 5: Settings controls use one style

Fixes: three toggle styles, native selects, thin legacy inputs.

**Files:**
- Modify: `web/components/settings/Toggle.tsx:13-27`. Render the kit `Switch` from `@/shared/ui/antd` (brand when on, token track when off) and keep the current props (`checked`, `onChange`, `label`, `disabled`).
- Replace local toggle rows with `Toggle`:
  - `features/settings/sections/MemorySettingsSection.tsx:347-368`
  - `CapabilitiesSettingsSection.tsx:616`
  - the Tools toggle in `ToolsSettingsSection.tsx` (around `:446`)
  - the Voice toggles in `features/settings/sections/models/VoiceSettingsSection.tsx`
- Replace native `<select>` with the kit `Select`:
  - `DocumentParsingSettingsSection.tsx:919,999`
  - `ArchivedChatsSettingsSection.tsx:198`
  - `DataMigrationSettingsSection.tsx:220,230`
  - `AppearanceSettingsSection.tsx:172`
  - `GuardianSettingsSection.tsx:335`
  - `ImageDescriptionModelSetting.tsx:47`
  - `components/settings/SubagentSettingsEditor.tsx:732-733`
- Replace thin inputs with `fieldClass("md")` or the kit `InputNumber`:
  - `CapabilitiesSettingsSection.tsx:602`
  - `MemorySettingsSection.tsx:333`
  - `VideoLearningSettingsSection.tsx:131,150`
  - `ArchivedChatsSettingsSection.tsx:185,204`

- [ ] **Step 1:** Implement. Values, handlers and save calls are untouched (presentational).
- [ ] **Step 2:** Run `npx vitest run tests/settings tests/settings-*.ts --maxWorkers=2 --testTimeout=30000`, `npx vitest run tests/design --maxWorkers=2 --testTimeout=30000`, `npm run typecheck`, and `npx eslint components/settings features/settings`. Expected: PASS. The design lint rules confirm there are no raw classes.
- [ ] **Step 3:** Capture Tools, Voice, Memory, Capabilities, Knowledge, Archive and Video learning at 1440 in `pop` and `mytutor-contrast`, light and dark. Expected: every toggle reads clearly as on or off in every theme, and every field has the same edge and height.

### Task 6: Settings content, states and copy (part of rail P1.3)

Fixes: triple empty states, enabled "Add model" without a provider, the Claude Code page hanging on "Loading...", agent toggles that contradict detection, the raw `not_configured`, truncated agent inputs, host paths on Data migration, the Invidious fields shown for Native YouTube, the About decoration, the bare "unavailable" pages, and jargon.

**Files:**
- `components/settings/ModelsWorkspace.tsx:211-226,271,374,502`
  - With no provider, render only the callout, and disable "Add model" with `title={t("Add a provider first")}`.
  - With providers but no models, render "No models configured yet." and the detail pane.
  - The search page uses its own noun ("Add a search provider before adding search configurations.").
- `components/settings/SubagentSettingsEditor.tsx:328-359`
  - Add a 12 s `AbortController` timeout to the `Promise.all`.
  - On timeout or error, show an `InlineAlert` with "Retry".
- `SubagentSettingsEditor.tsx`
  - `:484-512, 646-655`: when `options.available === false`, the Enabled switch is disabled and shows the hint "Install the CLI to enable this agent."
  - Map detection codes (`not_configured` → "Not configured", unknown → "Unavailable") in one `detectionLabel(code: string): string`.
  - `:573,589,605,617,717,733,808`: `w-field-narrow` becomes `w-field`.
- `features/settings/sections/DataMigrationSettingsSection.tsx:270,289-290,398-400`
  - Show the path relative to the workspace root returned by `GET /api/settings/workspace/data` (strip the common root on the client; the full path goes in a `title` tooltip).
  - Section labels go through `t()` in sentence case.
  - The title uses the shared `SettingsPageHeader` size.
- `features/settings/sections/VideoLearningSettingsSection.tsx:115-160`: render the Invidious block only when `default_provider === "invidious"`. Title "Video learning".
- `features/settings/sections/AboutSettingsSection.tsx:220-224`: remove the clipped decorative circle.
- `components/settings/SettingsPageContent.tsx:233-243`: for a page hidden by access (learner-only or guardian-only), render the kit `EmptyState` "This page is for learner accounts." / "This page is for guardian accounts.", with a link to General, instead of "This settings page is unavailable."
- `components/settings/SettingsPageContent.tsx:41-45`: give the `Workspace` dynamic import its loader, or delete the unused `Workspace` entry (it is not in `PAGES`).
- Copy:
  - `components/settings/SettingsOverview.tsx:57` becomes "Changes apply when you press Apply."
  - Memory `:140,148,164,171`: "Short-term memory size" and "Long-term memory size per topic" (the help text keeps the technical term).
  - Capabilities `:306`: "Maximum response length (tokens)".
  - Tools: show the display name from the tool manifest, with the id as secondary mono text.
  - Attachments: thousands separators through `InputNumber` `formatter`.
- `components/settings/SettingsMain.tsx:55`: add a small `BrandLogo` beside "Back to app".
- Test: `web/tests/settings/` (existing). Add one case to `settings-store.spec.tsx` or a new `subagent-editor.spec.tsx`. Named failure: the agent page hangs forever when the backend probe stalls. Mock a never-resolving fetch, advance timers 12 s, and expect a Retry button.

- [ ] **Step 1:** Write the timeout test and run it. Expected: FAIL.
- [ ] **Step 2:** Implement all items above.
- [ ] **Step 3:** Run `npx vitest run tests/settings tests/settings-*.ts --maxWorkers=2 --testTimeout=30000`, `npm run i18n:check` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 4:** Live check on `:3300`.
  - LLM, Embedding and Search, first with no provider and then after adding a throwaway provider; delete it afterwards.
  - Agent Claude Code: either it loads, or the Retry alert shows within 12 s.
  - Data migration shows no drive letter in visible text.
  - Video learning shows the Invidious fields only when Invidious is selected.
  - The Guardian page as operator shows the explanatory empty state.

### Task 7: Legacy platform pages on the kit (presentational)

Fixes: flat buttons, thin inputs, native date and file controls, the missing active state in the Goals nav, the missing "Saved goals" empty state, the duplicate "Create organization", baseline-misaligned sign-in links, and the alarming signup hint.

**Files:**
- `features/platform/planner/PlannerPages.tsx:8-9,12,36,47`
  - Remove the local `inputClass`/`buttonClass` and use the kit `Input`, `Select` and `Button`.
  - Dates use the kit `DatePicker` if `shared/ui/antd.ts` exports it; otherwise add `DatePicker` to that bridge and register it.
  - The nav becomes the kit `SegmentedControl` (or `Tabs`) with `aria-current="page"`.
  - Add an `EmptyState` under "Saved goals".
  - Copy "Planning uses deterministic rules, not AI." becomes "Your plan is built from your dates and available time."
- `features/platform/sharing/PackageWorkspace.tsx:83-89`, `OrganizationWorkspace.tsx:44-53`, `GrantManager.tsx:25-28`, `features/platform/admin/AdminWorkspace.tsx:39-44`:
  - Use the kit `Card`, `Field`, `Input`, `Select` and `Button`.
  - `<input type="file">` gets a kit `Button` trigger.
  - Remove `sharing.module.css` rules that become unused.
  - Remove the "Create an organization" card from `OrganizationWorkspace` and link to `/workspaces`, which keeps the only create form.
- `features/platform/identity/AuthPage.tsx:212-217,232,251-267` and `identity.module.css`:
  - Fields use the kit `Input`/`Input.Password` and the submit uses the kit `Button block`.
  - Both footer links render as the kit `Button type="link"` with the same size, so their baselines match.
  - The signup hint becomes "Use at least 12 characters."
- `features/platform/identity/VerifyEmailPage.tsx:44`: drop the in-card `BrandLogo` when rendered inside the product shell.
- Test: existing specs for these features (`tests/platform-client.spec.ts`, auth and identity specs under `web/tests/`). Update only assertions on removed elements.

- [ ] **Step 1:** Implement. Every `platformFetch` call, form field `name`, and payload stays byte-identical. Check with `git diff -U0 | rg platformFetch`: the only lines touched are moves.
- [ ] **Step 2:** Run `npm run typecheck`, `npx eslint features/platform`, `npx vitest run tests --maxWorkers=2 --testTimeout=30000 -t "platform|auth|planner|sharing"` and `npm run i18n:check`. Expected: PASS.
- [ ] **Step 3:** Live check on `:3300`.
  - Sign out, then sign in with the test account. Expected: lands on `/learn/today`.
  - Create a goal (needs an enrollment; if there is none, confirm the empty-state link).
  - Capture all touched routes at 1440 and 390.

### Task 8: Dead legacy routes and the invite screen (rail P1.5)

Fixes: `/admin/users` outside the shell with a false "No users yet", `/handoff` without chrome, and "Accept invitation" shown for an invalid token.

**Files:**
- `web/lib/proxy-policy.ts` (`isProductOnlyAllowed`, `isRetiredPagePath`) and `web/app/(admin)/layout.tsx`:
  - In the product shell, `/admin/users` redirects to `/operator`.
  - `/handoff` is not served in product-only mode.
  - Record the decision in the P1.5 rail item.
- `features/platform/sharing/invites/InviteAcceptPage.tsx:15-60`: after a failed accept, replace the button with a terminal state ("This invitation is invalid or has expired.", plus a "Go to Today" link). Pre-validation needs a backend `GET /invites/{token}`, which does not exist (`mytutoros/platform/sharing/router.py:76` has POST only); that endpoint belongs to Task 9.
- Test: `web/tests/` proxy-policy spec (existing, `lib/proxy-policy` tests). Add the two path cases to the existing table.

- [ ] **Step 1:** Add the path cases and run them. Expected: FAIL.
- [ ] **Step 2:** Implement. Rerun the spec. Expected: PASS.
- [ ] **Step 3:** Live check: `/admin/users` as operator lands on `/operator`, and `/invites/invalid-token-demo` → Accept → terminal state with no button.

### Task 9: Behavior changes (owner approval required, one rail item each)

These change data entry or need backend work, so web AGENTS.md rule 9 requires owner sign-off. Start each one only after approval.

- **9a Pickers instead of typed UUIDs.**
  - "Release ID" (PackageWorkspace, OrganizationWorkspace) uses a Select fed by `GET /catalog/my-listings` (`ExploreWorkspace.tsx:102`) mapped to release ids.
  - "Course ID" (GrantManager) uses the Studio course list the `/create` page already loads.
  - "Account ID" becomes "Account email". Stop and report if no lookup endpoint exists; do not invent one in the web layer.
  - Payloads stay the same ids.
- **9b Availability editor on /goals.** Rows of (date picker, minutes) that serialize to the same `[{date, minutes}]` payload as the current textarea parser (`PlannerPages.tsx:32`).
  - Test: a unit test of the serializer with the textarea's example `2026-11-01,30` → `[{date:"2026-11-01",minutes:30}]`.
  - Named failure: an availability payload drifting from the planner API contract.
- **9c Invite pre-validation.**
  - Backend `GET /invites/{token}` in `mytutoros/platform/sharing/router.py` returns `{state: "valid" | "invalid" | "expired" | "accepted"}`, with a pytest case per state.
  - The web page reads it before showing Accept.
- **9d `/admin/users` data source.** Only if the owner keeps the page: investigate why `list_users()` (`mytutoros/services/auth.py:179-183`) returns none while an operator exists (separate identity stores), and report before changing anything.

### Task 10: Learner and marketplace polish

Fixes the remaining P3 findings.

**Files:**
- `features/learner-home/HomeCards.tsx:59`: use the 2-column grid only when the second card renders; otherwise `grid-cols-1`. Equalize the gap above "Start learning" (`mt-5` → the `gap-section` token).
- `features/learning-path/ProgressPage.tsx`:
  - `:81` `grid-cols-2 xl:grid-cols-4`
  - `:87` use the existing "{{count}} days" key instead of "{{count}} d"
  - `:288-291` `Flame` → `Info`
  - streak dots get weekday initials and `aria-label` dates
- `features/learning-path/PlannerPage.tsx:481 or 553-558`: keep the header "New goal" and remove the empty-card duplicate. `PathList.tsx:127-130` and `StudioList.tsx:132-134`: the empty state keeps its CTA, and the header button is hidden while the list is empty.
- `features/learner-home/NotificationsPage.tsx:86-94`: remove the inline `NotificationBell`. Hide "Mark all as read" when there are no unread items.
- `features/learner-home/AccountPage.tsx:91,128-166`:
  - "Verified" uses `Badge tone="success"`.
  - Export becomes its own row (button, no typed confirmation).
  - "Danger zone" holds only Delete, with "Type DELETE" plus the current password.
  - This is presentational: the same endpoints are called. If Export currently requires the typed word server-side, stop and report.
- `features/learner-home/memory/AgentMemoryPage.tsx:261,344,416-421`: the native select becomes the kit `Select`, and there is one empty state per empty section (not three).
- `features/market/MarketDiscover.tsx`, `FilterSidebar.tsx:71`, `MarketRail.tsx:47,89`:
  - When the catalog total is 0 and no filter is active, hide the filter body and "Clear filters", and show one page-level `EmptyState`.
  - Hide empty rail cards.
  - "Clear filters" shows only when a filter is active.
- Empty-state art: replace bare antd `Empty` with the kit `EmptyState` in `CourseGrid.tsx:35-43`, `MarketSearch.tsx:107-111`, `PathList.tsx:124-131` and `StudioList.tsx:130`.
- `web/shared/ui/control-class.ts:16`: replace `disabled:opacity-50` with a disabled token pair (muted surface fill and muted text, no shadow) so disabled labels stay readable. Check `tests/design/state-contrast.spec.ts`, and if it covers disabled state, extend that table rather than adding a file.
- Test: `tests/learner-home/home-cards.spec.tsx`, `tests/market-discover.spec.tsx`, `tests/learner-home/memory.spec.tsx`. Update the assertions affected by the decided changes only.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Run `npx vitest run tests/learner-home tests/market-*.tsx tests/design --maxWorkers=2 --testTimeout=30000`, `npm run tokens:check` and `npm run i18n:check`. Expected: PASS.
- [ ] **Step 3:** Capture the touched routes at 1440, 1024 and 390.

### Task 11: Full re-review and handoff

- [ ] **Step 1:** In `web/`, run `npm run check:fast`. Expected: exit 0. Paste the summary lines.
- [ ] **Step 2:** Run `MYTUTOROS_NEXT_DIST_DIR=.next-prod npm run build`, then `npm run perf:check`. Expected: exit 0. Delete `.next-prod` afterwards, and restore `tsconfig.json` and `next-env.d.ts` if a dev server rewrote them.
- [ ] **Step 3:** Run `pytest tests/platform/ui -q` from `application/`. Expected: PASS.
- [ ] **Step 4:** Run `capture.mjs` for 1440, 1024 and 390 into `.ui-audit-redesign/review-<date>-after/` with the default theme, plus one 1440 pass each in `friendly`, `mytutor-contrast` and dark mode (Review Focus 2).
  - Review every screenshot against REVIEW.md, and mark each finding Fixed, Deferred (with task or decision) or Won't fix (with the decision record).
  - Expected: 0 console errors on signed-in routes and every h1 left edge equal.
- [ ] **Step 5:** Repeat with a plain learner account (Review Focus 4) and with a seeded account that has an enrollment and a listing, so the 6 routes not captured last time are reviewed.
- [ ] **Step 6:** Per rail item: `rail check run`, `rail loop review`. Report with the evidence-reporting skill (candidate commit, commands, results, acceptance mapping).
