# Learn left menu and course/path edit mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Learn's section row into a left menu on large screens (tabs on tablet, an icon-above-label row on mobile), drop the Teaching group, and make authoring an edit mode inside My Courses and My Paths.

**Architecture:** One `<nav>` restyled by CSS per width. `ShellNav.teaching` is replaced by `canAuthor`. My Courses and My Paths merge the learner's items with the Studio reads (list membership means "can edit"), add Create and Edit buttons, and the old `/create` list pages become redirects. Studio course and path editor routes are unchanged.

**Tech Stack:** Next 16 (read `node_modules/next/dist/docs` before touching page APIs), React 19, Tailwind with generated tokens, `@/shared/ui` kit, vitest + Testing Library, lucide-react.

**Spec:** `docs/superpowers/specs/2026-11-11-learn-sidebar-and-edit-mode-design.md` (approved 2026-11-11, including its "My calls"). Read it first; this plan only records decisions the spec leaves to the implementer.

## Global Constraints

All paths are under `application/web` unless stated. Run commands from there.

- **No commits** and no push. The owner has not asked for one.
- Large screen starts at **1024 px** (`lg`). Left column width **240 px**. Tablet **768-1023 px** keeps the **44 px** tab row. Under **768 px** icon sits **above** the label in a taller row.
- Exactly one `<nav aria-label={t("Section navigation")}>` and one set of links in the DOM at every width.
- Icons from lucide-react, `aria-hidden`; the label is always rendered and stays the accessible name. Today = calendar-check, My Courses = library, My Paths = route, Progress = trending-up, Organization = building, fallback = a generic icon.
- `web/AGENTS.md` hard rules: import `antd` only through `@/shared/ui` / `@/shared/ui/antd`, no raw hex/rgb or `text-[NNpx]` or `dark:`; never edit `shared/design/generated/**` (edit `shared/design/source/primitives.mjs`, run `npm run tokens:build`); all copy through `t()` with the key added to all seven locales (`locales/{en,zh,de,fr,pl,uk,vi}/app.json`); the shell owns scrolling (no second page scroll container).
- Capability stays compiled: authoring is on only when the context has a `create` mode. Never derive it from a role name.
- Editable means "present in the Studio list read" (`listCourses`, `listPaths`). Do not add a flag or per-item fetch.
- Files LF only. After editing run `git ls-files --eol <file>` on each touched file; `w/crlf` is a failure.
- Locale JSON is edited by many hands: change it with a text-anchored node script under `D:\temp`, never inline `node -e` with regex.
- Tests follow `lean-testing`: each new test names the failure it protects. Run vitest as `node node_modules\vitest\vitest.mjs run <paths> --maxWorkers=2 --testTimeout=30000`. One heavy job (vitest, tsc, eslint) at a time.
- Do not touch `web/package.json`, unrelated uncommitted work, or `.ui-audit/`. Evidence goes under `.ui-audit-redesign/`. A dev server rewrites `tsconfig.json` and `next-env.d.ts`; restore with `git checkout -- tsconfig.json next-env.d.ts` when finished.

## Review Focus

The inputs most likely to bite a real user that the spec implies but does not spell out. Each has a test in the owning task.

1. A learner whose context has no `create` mode: no Create button, no Studio requests at all, and `?new=1` opens nothing. (Task 4)
2. The Studio read fails or is slow while enrollments load: learner cards still render and the page shows no error for the failed authoring read. (Task 4)
3. Five items at 390 px and six or more at 768 px: labels never truncate on mobile; the tablet row scrolls sideways instead of wrapping. (Task 2, plus the visual pass in Task 7)
4. Old links: `/create`, `/create?new=1`, `/create/paths`, and a bookmarked `/create/courses/<id>/builder` keep working. (Task 6)
5. Highlight: `/create/paths/<id>` marks My Paths, and `/organizations` marks Organization and keeps the menu visible. (Task 1)

---

### Task 1: Tokens and the nav model

**Files:**
- Modify: `shared/design/source/primitives.mjs:160-170` (add `sidebarWidth: "240px"` and `subnavHeightMobile: "56px"` next to `topbarHeight` / `subnavHeight`); regenerate with `npm run tokens:build`
- Modify: `features/app-shell/nav.ts`
- Modify tests: `tests/product-shell/nav.spec.tsx` (lines 33, 42, 56, 103, 114, 118, 149), `tests/ui-context/absence.spec.tsx` (68, 76-81)

**Interfaces:**
- Produces: `ShellNav.canAuthor: boolean` (replaces `teaching: NavLink[]`, which is removed everywhere); `export function canAuthor(context: UiContextView | null): boolean` (true when `context.modes` has `key === "create"`), defined once in the file dependency-cruiser allows next to the other context helpers and exported for pages; CSS vars `--layout-sidebar-width` (240px) and `--layout-subnav-height-mobile` (56px).

- [ ] **Step 1:** Add the two tokens in `primitives.mjs` and run `npm run tokens:build`; run `npm run tokens:check` (exit 0).
- [ ] **Step 2:** In `nav.ts`: remove `teaching` from `ShellNav`, `navFromContext` and `anonymousNav`; add `canAuthor` (anonymous = false); define and export `canAuthor(context)`.
- [ ] **Step 3:** In `nav.ts` aliases: `SECTION_ALIASES` gains `/create/paths` to `/learn/paths` and `/create` to `/learn/courses`, with `/create/paths` listed first so the longer prefix wins. Remove `/organizations` from `ACCOUNT_ROUTES` so `activeTabFor("/organizations")` is `"learn"`. Update the file's header comment (no Teaching group).
- [ ] **Step 4:** Update the specs: `nav.teaching` assertions become `canAuthor` assertions (true with a create mode, false without, false anonymous); the row `["/organizations", "account"]` becomes `["/organizations", "learn"]`; `activeLinkKey` cases use `nav.learn` only. Add cases: `activeLinkKey("/create/paths/abc", nav.learn)` is the My Paths key; `activeLinkKey("/organizations", nav.learn)` is the Organization key. (Review Focus 5.)
- [ ] **Step 5:** Run `node node_modules\vitest\vitest.mjs run tests/product-shell/nav.spec.tsx tests/ui-context/absence.spec.tsx` (pass). `npm run typecheck` will fail on `SubNav` until Task 2; that is expected.

### Task 2: One responsive nav element and the shell layout

**Files:**
- Create: `features/app-shell/navIcons.ts`
- Modify: `features/app-shell/SubNav.tsx`, `features/app-shell/AppShell.tsx`
- Modify tests: `tests/product-shell/top-nav.spec.tsx` (the `SubNav` describe, lines 168-196), `tests/platform/shell.spec.tsx` (78-94)

**Interfaces:**
- Produces: `sectionIcon(linkKey: string): LucideIcon` (the section key is the part after `learn:` in `NavLink.key`; unknown keys get the generic icon); `hasSubNav(nav: ShellNav): boolean` now `nav.activeTab === "learn" && nav.learn.length > 1`; `SubNav({ nav }: { nav: ShellNav })` keeps its name and props.
- Consumes: Task 1 `ShellNav` and tokens.

- [ ] **Step 1:** Create `navIcons.ts` with the icon map and fallback.
- [ ] **Step 2:** Rewrite `SubNav` as one `<nav>`: no Teaching separator or label. Per link: icon + label, `aria-current="page"` on the active one (existing brand-soft active recipe). Width behavior: from `lg`, a vertical 240 px column (`--layout-sidebar-width`) with a right border, its own `overflow-y-auto`; below `lg`, the horizontal row at `--layout-subnav-height` with icon left of label and sideways scroll; below `md`, items share the width evenly, icon above a short label, row height `--layout-subnav-height-mobile`. Keep the end-fade only for the horizontal modes.
- [ ] **Step 3:** In `AppShell`, wrap the nav and `main` in a body container that is a column below `lg` and a row from `lg`; `main` keeps `min-h-0 flex-1 overflow-y-auto`. `--layout-chrome-height` must be topbar + `--layout-subnav-height-mobile` under `md`, topbar + `--layout-subnav-height` from `md` to `lg`, and topbar only from `lg` (use responsive arbitrary-property classes instead of the single inline style); when `ownHeader` or no section row it stays topbar only, as today. The studio (`ownHeader`) renders no menu.
- [ ] **Step 4:** Update the `SubNav` specs: it lists only Learn's sections, marks the current page with `aria-current`, renders exactly one `navigation` named "Section navigation", every link has an `svg[aria-hidden="true"]` and its visible label text, and there is no "Teaching" text. Add a class-contract test: the nav element carries the `lg:` column classes and the `max-md:`/`md:` row classes, proving one element serves all three widths (the failure: a duplicated or width-specific second nav). Update `shell.spec.tsx` the same way (Teaching assertions become absence assertions).
- [ ] **Step 5:** Run those specs, `tests/design` (the raw-class audit must stay green; if it flags the new arbitrary classes, switch to token-backed utilities rather than allow-listing), then `npm run typecheck` and `npx eslint features/app-shell` (exit 0).

### Task 3: Authored-data hooks and the merge rule

**Files:**
- Create: `features/studio/links.ts`, `features/studio/useAuthoredCourses.ts`, `features/studio/paths/useAuthoredPaths.ts`, `features/my-courses/mergeCourses.ts`
- Test: `tests/my-courses/merge-courses.spec.ts`

**Interfaces:**
- Produces:
  - `courseEditHref(courseId: string): string` = `/create/courses/${encodeURIComponent(courseId)}/builder`; `pathEditHref(pathId: string): string` = `/create/paths/${encodeURIComponent(pathId)}`.
  - `interface AuthoredCourse { course: StudioCourse; latestRelease: ReleaseSummary | null; listing: ListingView | null }`; `useAuthoredCourses(enabled: boolean): { items: AuthoredCourse[]; status: "idle" | "loading" | "ready" | "error"; reload: () => void }`. `enabled === false` makes no request and stays `"idle"`. Its loading logic is the `load` function of `StudioList` (courses, then my listings, then each course's releases, newest via `releases/latest`), moved, not rewritten.
  - `useAuthoredPaths(enabled: boolean): { paths: PathSummary[]; listings: PathListingView[]; status: same union; reload: () => void }`, the `load` of `PathList` moved the same way.
  - `type CourseRow = { kind: "enrollment"; enrollment: EnrollmentSummaryView; editHref: string | null } | { kind: "created"; authored: AuthoredCourse; editHref: string }`; `mergeCourseRows(enrollments: EnrollmentSummaryView[], authored: AuthoredCourse[]): CourseRow[]`: enrollments keep their order, each carrying `editHref` when `authored` contains a course with the same id as `enrollment.course_id`; then authored courses with no enrollment, in their order.
- Consumes: `StudioCourse`, `ListingView`, `listCourses`, `listReleases`, `listMyListings` from `features/studio/api`.

- [ ] **Step 1:** Write `merge-courses.spec.ts` with these cases (names are the failures): "a course both enrolled and created appears once, as the enrollment row with an Edit target"; "an authored course with no enrollment is appended after all enrollments"; "an enrollment for a course the user cannot edit has editHref null"; "empty authored list returns the enrollments unchanged"; "two enrollments of the same course id both get the Edit target and no created row duplicates it".
- [ ] **Step 2:** Implement `links.ts` and `mergeCourses.ts`; run the spec (pass).
- [ ] **Step 3:** Extract the two hooks from `StudioList.tsx` and `PathList.tsx` (leave those components importing the hooks for now so existing tests keep passing until Task 6).
- [ ] **Step 4:** Run `tests/studio` (still green) and `npm run typecheck`.

### Task 4: My Courses, one mixed list

**Files:**
- Create: `features/my-courses/CreatedCourseCard.tsx`
- Modify: `features/my-courses/MyCoursesPage.tsx`, `features/my-courses/CourseOverviewPage.tsx:47-52,120-126`
- Test: `tests/my-courses/my-courses-page.spec.tsx` (create, or extend the existing my-courses spec if one exists)

**Interfaces:**
- Consumes: Task 1 `canAuthor`, Task 3 hooks and `mergeCourseRows`, `useUiContext()` from `features/platform/ui-context`, `CreateCourseDialog` (props `open`, `agentAvailable`, `onCancel`).
- Produces: `CreatedCourseCard({ authored }: { authored: AuthoredCourse }): JSX.Element` showing title, description, Draft or Published badge, listing state and module count as `StudioList` shows them today, plus an Edit link to `courseEditHref`. `EnrollmentCard` gains `editHref?: string | null` and renders an Edit link next to Resume when set.

- [ ] **Step 1:** Write the page spec (mock `platformFetch` / the api modules as the sibling specs do) with: "a learner without a create mode sees no Create course button and the Studio endpoints are never called, and `?new=1` opens no dialog"; "an author sees Create course, an enrolled-and-owned course renders one card with Edit pointing at its builder, and a created-only course renders a Draft badge and Edit"; "`?new=1` opens the create dialog once and removes the flag from the URL"; "when the Studio read fails the enrollment cards still render and no error alert about courses is shown". (Review Focus 1, 2.)
- [ ] **Step 2:** In `MyCoursesPage`: read `useUiContext()`; `const authoring = canAuthor(context)`; `useAuthoredCourses(authoring)`; build the list with `mergeCourseRows`. Rename the first tab to "All" (key `all`); it renders enrollment and created rows; the Completed tab keeps completed enrollments, with Edit where `editHref` exists. Header `actions`: primary kit Button "Create course" (Plus icon) only when `authoring`, opening `CreateCourseDialog` with `agentAvailable={false}`. Copy the one-shot `?new=1` effect from `StudioList` (open the dialog only when `authoring`, then `history.replaceState`). A failed authored read leaves `items` empty and shows nothing.
- [ ] **Step 3:** `CourseOverviewPage`: use `courseEditHref`, relabel the button "Edit".
- [ ] **Step 4:** Run the page spec, `tests/learner-home`, `tests/learner-path`, `npx eslint features/my-courses features/studio`.

### Task 5: My Paths, one mixed list

**Files:**
- Modify: `features/learning-path/FollowedPaths.tsx`, `features/learning-path/LearningPathPage.tsx`
- Test: the existing FollowedPaths / learning-path spec (find with `rg -l FollowedPaths tests`), plus new cases

**Interfaces:**
- Produces: `FollowedPaths({ authored, listings }: { authored?: AuthoredPath[]; listings?: PathListingView[] })` where `AuthoredPath` is `PathSummary` from `features/studio/paths/api` (import with an alias; the file already uses the market `PathSummary`). The card heading becomes "Your paths". Rows: followed paths as today; a followed path whose id is in `authored` gets an Edit link to `pathEditHref`; authored paths that are not followed are appended as rows with title (links to the editor), description, course-count and visibility badges, a Listed badge when `livePathListing(listings, id)` is set, and Edit.
- The "not following any" empty state shows only when there are no followed and no authored paths. Deleting a path stays in `PathEditor`, which already has it.

- [ ] **Step 1:** Add spec cases: "an authored path that is not followed appears as a row with Edit"; "a followed path the user also authored appears once, with Edit"; "with no followed and no authored paths the empty message shows".
- [ ] **Step 2:** In `LearningPathPage`: `useUiContext` + `canAuthor`; `useAuthoredPaths(authoring)`; header action primary "Create path" (only when `authoring`) opening `CreatePathDialog`; pass `authored` and `listings` down.
- [ ] **Step 3:** Run the specs and `npx eslint features/learning-path`.

### Task 6: Redirects, back links, dead code

**Files:**
- Modify: `app/(create)/create/page.tsx`, `app/(create)/create/paths/page.tsx`, `features/product-shell/StudioShell.tsx:128-135,256`, `features/studio/paths/PathEditor.tsx:270,317`, `features/market/CreateCTA.tsx:26`
- Delete: `features/studio/StudioList.tsx`, `features/studio/paths/PathList.tsx`
- Modify tests: `tests/product-shell/studio-header.spec.tsx`, `tests/studio/studio-list.spec.tsx`, `tests/studio/paths.spec.tsx`
- Test: `tests/studio/create-redirects.spec.tsx`

**Interfaces:**
- `app/(create)/create/page.tsx` default export `async function StudioPage({ searchParams }: { searchParams: Promise<{ new?: string }> })` calls `redirect("/learn/courses?new=1")` when `new === "1"`, else `redirect("/learn/courses")`; `create/paths/page.tsx` calls `redirect("/learn/paths")` (same `redirect` from `next/navigation` that `app/page.tsx` uses).

- [ ] **Step 1:** Write `create-redirects.spec.tsx` (mock `next/navigation` `redirect` to record its argument): "/create redirects to /learn/courses", "/create?new=1 redirects to /learn/courses?new=1", "/create/paths redirects to /learn/paths". (Review Focus 4.)
- [ ] **Step 2:** Implement the two pages; run the spec.
- [ ] **Step 3:** Back links: `StudioShell` back link goes to `/learn/courses` with label and tooltip "Back to My Courses"; its menu action `new-course` pushes `/learn/courses?new=1`; `PathEditor` back link and its post-delete `router.push` go to `/learn/paths`, label "Back to My Paths"; `CreateCTA` href becomes `/learn/courses?new=1`.
- [ ] **Step 4:** Remove `StudioList.tsx` and `PathList.tsx` after `rg -n "StudioList|PathList" --glob "!node_modules"` shows only tests; migrate their specs' still-relevant behavior (create-dialog opening, listing badges) into the Task 4/5 specs and delete what is now covered; update `studio-header.spec.tsx` to the new label and target.
- [ ] **Step 5:** `npm run typecheck`, `npm run architecture:check`, `node node_modules\vitest\vitest.mjs run tests/studio tests/product-shell tests/market-discover.spec.tsx tests/platform` (pass).

### Task 7: Copy, full check, visual pass

**Files:**
- Modify: `locales/{en,zh,de,fr,pl,uk,vi}/app.json` (script under `D:\temp`)
- Modify: `.ui-audit-redesign/review-2026-11-11-fixes/open-ui.mjs` (sample data), evidence under `.ui-audit-redesign/review-2026-11-11-fixes/`

- [ ] **Step 1:** Add the new keys to all seven locales with correct translations: "All", "Edit", "Back to My Courses", "Back to My Paths", "Your paths", plus anything `npm run i18n:check` still reports. Remove keys that are now unused ("Teaching", "Back to studio", "Back to paths"), keeping the German glossary ("Betreuungspersonen" for caregivers) untouched. `npm run i18n:check` exit 0.
- [ ] **Step 2:** Run `npm run check:fast` once and keep the log under `.ui-audit-redesign/fix-2026-11-10/` (exit 0; lint 0 errors).
- [ ] **Step 3:** Extend the preview's sample data for the new lists: `GET /api/v1/courses` (one created-only draft plus the sample enrolled course), per-course releases (none for the draft), `GET /api/v1/catalog/listings` for my listings, `/paths` (one created path), `/paths/following`. Mark everything "Sample".
- [ ] **Step 4:** Capture `/learn/today`, `/learn/courses`, `/learn/paths`, `/learn/progress` at 1440, 1024 and 390 (add a `WIDTH` env to the script's `SHOT` mode), view each image, and check: left menu at 1440, tabs with icons at 1024, icon-above-label at 390, no Teaching group, Create and Edit visible, agent home still fits the viewport with no double scroll. Fix anything wrong and re-capture.
- [ ] **Step 5:** `git ls-files --eol` on every touched file (no `w/crlf`); `git checkout -- tsconfig.json next-env.d.ts`; confirm no dev server of ours is left running unless the owner is using the preview.
