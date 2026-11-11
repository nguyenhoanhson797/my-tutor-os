# Learn left menu and course/path edit mode

Status: draft for owner approval (2026-11-11). Not committed. Nothing built.

## Intent

Learn has five places to go (Today, My Courses, My Paths, Progress, Organization), shown today as a
row of text tabs under the top bar, followed by a separate "Teaching" group (Studio, Path Builder).

The owner wants:

1. On large screens the five places become a left menu, each with an icon.
2. Tablet keeps tabs. Mobile gets a variant made for small screens.
3. Studio and Path Builder stop being a menu. Authoring becomes an **edit mode of a course or
   path**, not a place of its own.

The code already points this way: `features/app-shell/nav.ts` says "authoring is an edit mode of what
you teach, not a place of its own", and `CourseOverviewPage` already shows an "Edit course" button to
authors. The Teaching group is the stopgap that this change retires.

## Goals

- Left menu on large screens, tabs on tablet, an icon-above-label tab row on mobile.
- An icon on every section, chosen by section key, with a fallback for an unknown key.
- No Teaching group and no Studio / Path Builder menu item.
- One mixed list per area (decided by the owner): My Courses shows enrolled and created courses
  together, My Paths shows followed and created paths together.
- A Create button on each list (decided by the owner): "Create course" and "Create path".
- An Edit button on a course or path **only when the user can edit it** (decided by the owner:
  created or cloned by the user, "and so on"). The backend decides; see Constraints.
- Old links keep working: `/create`, `/create/paths` and every `/create/courses/...` URL.

## Non-goals

- No change to the top bar (Learn, Marketplace, Account).
- No bottom navigation bar on mobile.
- No backend change. The compiled context keeps emitting the create sections; the web app stops
  turning them into menu links.
- No clone feature. The backend has no clone/fork route today, so nothing to wire; cloned items will
  appear in the list the day the backend can create them.
- No lesson-level "edit this lesson" from the lesson player.
- No renaming of studio routes.
- Marketplace and Account get no left menu.

## Anti-goals (a failure even if it technically works)

- Working out "can this user author" on the client from a role name. The signal stays the compiled
  `ui/context` (the create mode is present or absent).
- Showing Edit on a course or path the backend does not list as editable.
- A second scroll container, or the left menu squeezing the builder (260 + 760 + 320 px needs the
  full width at 1440).
- Duplicate nav links in the DOM (two nav landmarks, one hidden by CSS).
- Broken `/create/**` deep links, including `/create?new=1`.

## Constraints

- `web/AGENTS.md` hard rules apply: one import surface (`@/shared/ui`), no raw design values, no
  `dark:` utilities, copy through `t()` in all seven locales, the shell owns scrolling, navigation is
  compiled from the context.
- The left menu needs a sidebar-width token (240 px, the landmark in the mockup contract) and a
  taller mobile tab-row height. Both go through `shared/design/source/*.mjs` and `npm run tokens:build`;
  generated files are not edited by hand.
- `--layout-chrome-height` feeds the agent home (`h-agent-home-viewport`). It must follow the
  breakpoint: topbar plus tab row below 1024 px, topbar only at 1024 px and up.
- This is new feature work outside the approved Context Rail release-freeze exception (plan Tasks
  1-11). The owner asked for it directly; recording it as a decision is the owner's call. No commit.

## Approaches

### 1. How the nav renders at three sizes

- **A. One element restyled by CSS (chosen).** One `<nav>` with one set of links. Below 1024 px it is
  the tab row; from 1024 px it is a 240 px left column. Mobile is the same row with the icon above the
  label. Pro: one DOM, no hydration flash, no duplicate landmarks, simple tests. Con: the responsive
  class list on the items is long.
- B. Two elements, a sidebar and a tab row, one hidden by CSS. Rejected: every link twice in the
  DOM, ambiguous queries in tests, two landmarks.
- C. A JavaScript media query that renders one or the other. Rejected: the first render has no
  window size, so it flashes or mismatches on the server render.

### 2. Where editing happens

- **A. Keep the studio routes as the edit surface (chosen).** Add the entry points and the lists;
  turn `/create` and `/create/paths` into redirects to My Courses and My Paths (`?new=1` kept). Pro:
  smallest change, no URL breakage, the builder is untouched.
- B. Move editing under the learner URLs (`/learn/courses/<id>/edit`). Rejected: the learner course
  route is keyed by enrollment id and a draft has none; it needs a route restructure, redirects and
  about ten link updates.
- C. Turn the course page itself into the editor with a toggle. Rejected: the builder is a full-bleed
  three-pane workspace; it cannot live inside a page keyed by enrollment.

### 3. Where drafts live (owner decision)

One mixed list with a Create button, over a separate "Created by me" tab or unlisted pages.

## Design

### Navigation

`ShellNav.teaching` is removed. A `canAuthor` flag is true when the compiled context has the create
mode. The Learn section row (`SubNav`) becomes a single nav element:

| Width | Presentation |
|---|---|
| 1024 px and up | Left column, 240 px, border on the right, own vertical scroll. Icon left of label, one row each. |
| 768 to 1023 px (tablet) | The tab row (44 px). Icon left of label. Scrolls sideways if it must. |
| Under 768 px (mobile) | Tab row, items share the width evenly, icon above a short label, taller row. Five items fit at 390 px. |

Sketch at 1440:

```
+-------------------------------------------------------------+
| logo  [Learn] Marketplace                  search  Account  |
+------------+------------------------------------------------+
| (cal) Today|  Good afternoon, Alex                          |
| (lib) My C.|  ...page...                                    |
| (rte) My P.|                                                |
| (chr) Prog.|                                                |
| (bld) Org. |                                                |
+------------+------------------------------------------------+
```

Sketch at 390:

```
+-------------------------------+
| logo  [L] [M]        ?   AC   |
+-------------------------------+
| cal   lib   rte   chr   bld   |
| Today Cours Paths Prog. Org.  |
+-------------------------------+
|  page                         |
```

- Icons come from a map keyed by section key (today, courses, paths, progress, organization) with a
  generic fallback. Lucide icons, `aria-hidden`; the label stays the accessible name.
- Active item: `aria-current="page"`, brand-soft recipe already used by the tab row.
- The menu appears wherever the section row appears today. It is hidden in the course studio
  (`ownHeader`), which keeps its own header and full width.
- Highlight aliases: `/create/paths...` marks My Paths, `/create` marks My Courses.
- `AppShell` body becomes a row at 1024 px and up (menu, then main) and a column below it.

### Edit mode

- **My Courses** (first tab, renamed "All"): enrolled courses and created courses in one list.
  - A course the user is enrolled in and can edit: one card (the existing enrollment card) plus Edit.
  - A course the user can edit and is not enrolled in: a created-course card with the Draft or
    Published badge, listing state and module count (the data the Studio cards show today) plus Edit.
  - Order: enrolled first, as today, then created-only. No invented sort key.
- **My Paths**: followed paths and created paths in one list, deduplicated by path id. A created path
  keeps the Studio card's course count, visibility, Listed badge and delete (with its confirm) plus Edit.
- **Create buttons**: "Create course" in the My Courses header, "Create path" in the My Paths header,
  only when `canAuthor`. They open the existing create dialogs. `/learn/courses?new=1` opens the
  course dialog once. This is new on My Courses (it does not read the flag today): copy the one-shot
  URL effect that `StudioList` uses, so a reload does not reopen it.
- **Who can edit** is whatever the Studio reads return (`listCourses`, `listPaths`). The web app does
  not derive it, and no new flag is needed: checked in the backend, `GET /courses` returns only drafts
  the caller may `course.edit` (their own, or every draft in the workspace for an organization admin),
  and `GET /paths` returns only the caller's own paths. So "appears in the list" means "can edit".
  Consequence to know: an organization admin sees all of the workspace's drafts in My Courses, as they
  already do in Studio today. The lists are per active workspace.
- **One card per course.** Enrollments carry `course_id`, which is the Studio course id, so a course the
  user is both enrolled in and can edit merges into the enrollment card plus Edit. That card keeps the
  progress and shows no Draft badge (an enrollment pins a published release). Only created-only
  courses show the Draft or Published badge and listing state.
- **Edit target**: courses open `/create/courses/<id>/builder`, paths `/create/paths/<id>`. The studio
  header's back link becomes "Back to My Courses" (`/learn/courses`); the path editor's becomes
  "Back to My Paths". `CourseOverviewPage` keeps its Edit button, relabelled "Edit".
- **Redirects**: `/create` to `/learn/courses`, `/create/paths` to `/learn/paths`, query kept.
  `CreateCTA` in Discover points at `/learn/courses?new=1`.
- The list logic in `StudioList` and `PathList` moves into two small hooks reused by the new lists;
  those two page components are then dead and go away with their routes.

### Copy

New keys in all seven locales: tab "All", Edit, "Back to My Courses", "Back to My Paths", the created
card labels. Keys that become unused (Teaching, Back to studio) are removed; backend-supplied labels
(Studio, Path Builder) stop being rendered as nav.

### Tests

Lean: update the existing nav, shell, top-nav, studio-header, studio-list and paths specs to the new
behaviour. Add only: (1) the merge rule (one card per course id, Edit only for editable ones), (2) the
redirects with `?new=1`, (3) the single-nav DOM at the three sizes (class contract, one landmark).
Then typecheck, eslint, the affected vitest files, tokens, architecture, i18n and contracts checks, and
a visual pass at 1440, 1024 and 390 in the preview window.

## My calls (change any of them)

- Large screen starts at 1024 px.
- Mobile is a tab row with icon above label, not a bottom bar (it would collide with the chat box and
  the lesson player's bottom controls).
- The first My Courses tab is renamed from "Enrolled" to "All", because it already lists every
  enrollment, completed ones included, and now created courses too.
- `/organizations` counts as Learn. Today it is in the Account route list, so clicking Organization
  makes the section row disappear. With a left menu that would be jarring. `tests/product-shell/nav.spec.tsx:103`
  asserts `/organizations` is Account today, so this is a deliberate behaviour change and that row is
  updated with it. If you would rather keep Organization as an Account page, say so and the menu will
  simply not mark anything there.
- Old `/create` URLs redirect rather than disappear.
- Icons: Today = calendar-check, My Courses = library, My Paths = route, Progress = trending-up,
  Organization = building.

## Left to the builder

Exact class lists and token names, the icon final picks, the hook and component names, empty-state
copy, how the created-course card reuses `EnrollmentCard` styling, and the order of work.
