# Desktop UI parity

The desktop app is the monolith's own Next.js app (`monolith/application/web`) loaded from
`http://127.0.0.1:47010`. There is no desktop-only screen and no second web build: a route is in
the desktop window when it is in this app. This file records every route under `app/`, the entry
point a learner or creator uses to reach it, and whether it works in the Electron window
(`window.open` denied, `sandbox: true`, `contextIsolation: true`).

Owner: Web (Pixel). Desktop shell: Forge. Evidence date: 2026-11-30.

## Shell-first render

The window must show the product frame before the session or the compiled UI context answers:

| Concern | Where |
| --- | --- |
| First paint while the session and `/ui/context` are in flight | `features/product-shell/ShellSkeleton.tsx` — top bar, section rail, page header and content blocks, streamed as HTML |
| Segment navigation | `app/(group)/loading.tsx` for product, create, market, platform, settings, admin and auth, plus `app/handoff/loading.tsx`; each is a `PageSkeleton` shape |
| API down or still starting | while the session/context request is in flight the gate renders the shell skeleton; a network or 5xx failure shows a centred **Unable to connect** card with **Retry connection**, and it never redirects to sign-in unless the session endpoint answers a real 401 |
| Public pages | `/signin`, `/signup`, `/verify-email`, `/privacy`, `/terms`, `/licenses` and invitation links render immediately, without waiting for a session |
| A route that fails to render | `app/error.tsx` — in-product message with **Try again** and **Reload** |

`Checking your session…` is no longer a full-page spinner; it is the skeleton above.

## Build stamp

`next.config.js` bakes `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_BUILD_COMMIT` and
`NEXT_PUBLIC_BUILD_TIME` into the bundle. The commit comes from `MYTUTOROS_BUILD_COMMIT`,
`GIT_COMMIT` or `SOURCE_VERSION` when the release pipeline supplies one (a packaged runtime has
no `.git`), otherwise from `git rev-parse --short=12 HEAD`.

Settings → About is an alias of General in the six-page settings plan (`about: "general"` in
`features/settings/navigation/settings-nav.ts`), so the stamp lives at the bottom of General
(`features/settings/sections/GeneralSettingsPage.tsx`, section **About this build**):

- **Version and build** — `version · commit`, with `data-testid="web-build-stamp"` and
  `data-build-commit` on the value, so a test or a manual check can read the exact commit the
  running window was built from.

The value is inlined at build time, so a window that still shows an old commit is a window
running an old bundle.

## Routes

Status is for the Electron window. `yes` means the screen paints and its controls use in-app
paths; `yes (redirect)` means the URL resolves to the product route named in Notes; `not served`
means the product-only proxy answers 404 by policy (`lib/proxy-policy.ts` and
`tests/proxy-policy.test.ts`), so the route is not part of the desktop product.

| Route | Screen / feature | Entry point | Electron | Notes |
| --- | --- | --- | --- | --- |
| `/` | Learner home redirect | App launch | yes (redirect) | `next.config.js` redirect to `/learn/today` |
| `/learn/today` | Agent home: composer, today's plan, continue learning, goals | Learn rail → Today | yes | Edge-to-edge; the shell skeleton uses the same frame |
| `/learn/courses` | My courses: enrolled courses, authored courses, new course | Learn rail → My Courses; Create entry `?new=1` | yes | `?new=1` opens the create flow |
| `/learn/courses/[enrollmentId]` | Course overview, outline and progress | Course card | yes | Shared outline with the builder |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | Lesson player, tutor chat, live quiz | Outline / Continue | yes | Chromeless lesson bar; no global top bar by design |
| `/learn/paths` | My paths and followed paths | Learn rail → My Paths | yes | Edit/new path entries |
| `/learn/planner` | Planner calendar and agenda | Today plan card, slash command, path page | yes | Links to Goals & plans |
| `/learn/progress` | Learner progress | Learn rail → Progress | yes | Also the old `/settings/progress` target |
| `/account` | Account, data export and deletion | Account menu → Account and data | yes | File download via blob |
| `/account/memory` | Agent memory; what the tutor knows | Account page, onboarding, planner | yes | |
| `/notifications` | Notification list | Account menu → Notifications / bell drawer | yes | |
| `/discover` | Marketplace catalog | Marketplace rail; anonymous top bar | yes | Public signed-out route |
| `/search` | Marketplace search results | Top bar search | yes | |
| `/courses/[listingId]` | Marketplace course detail | Discover card | yes | |
| `/paths/[listingId]` | Marketplace path detail | Discover card | yes | |
| `/creators/[id]` | Creator profile and listings | Listing / creator link | yes | |
| `/create` | Studio entry redirect | Create action | yes (redirect) | `/learn/courses`, or `?new=1` |
| `/create/paths` | Path studio redirect | Path builder legacy URL | yes (redirect) | `/learn/paths` |
| `/create/paths/[pathId]` | Path editor | My Paths → edit/new | yes | |
| `/create/courses/[courseId]/[tab]` | Course studio: course, builder, preview, settings | My Courses → edit course | yes | Own studio bar; tabs are `course`, `builder`, `preview`, `settings` |
| `/goals` | Learning goals and proposals | Planner → Goals & plans | yes | Planning nav links to Plans |
| `/plans` | Proposed and accepted plans | Goals → Plans | yes | |
| `/workspaces` | Workspace chooser; create organization | Account menu → Switch workspace | yes | Also the no-tenant gate target |
| `/organizations` | Organization workspace and aggregates | Account menu → Sharing & course packages | yes | Cross-links to course packages |
| `/course-packages` | Course package export/import and scan | Organizations ↔ packages | yes | File input `.coursepkg`; download `.coursepkg` |
| `/settings` | Settings entry | Account menu → Settings | yes (redirect) | Resolves legacy hash to `/settings/general` |
| `/settings/[section]` | Settings pages: general (with the build stamp), agent/AI, memory, learner profile, guardian, usage, status, data migration | Settings rail | yes | Legacy keys redirect one step to the page that serves them; `about` is an alias of `general` |
| `/settings/progress` | Retired settings page | Old bookmark | yes (redirect) | `/learn/progress` |
| `/platform-admin` | Platform administration: listings, reports, audit | Account menu → Admin | yes | Operator capability only |
| `/operator` | Moderation console | Account menu → Operate | yes | Platform operators only; another account gets the deliberate not-found mask |
| `/signin` | Sign in | Signed-out gate, top bar | yes | Google sign-in uses the local callback |
| `/signup` | Create account and consent | Top bar / sign-in | yes | Legal links open through the external-link path |
| `/verify-email` | Email verification | Verification mail, banner | yes | Local mail inbox on the desktop |
| `/privacy` | Privacy policy | Auth footer, signup consent | yes | Renders before the session answers |
| `/terms` | Terms of service | Auth footer, signup consent | yes | Renders before the session answers |
| `/licenses` | Open-source licences | Auth footer | yes | External project links use the external-link path |
| `/invites/[token]` | Accept a course or workspace invitation | Invitation mail | yes | Token stays in the path, never in `next`; an unknown token shows the invalid-invitation state |
| `/handoff` | Session handoff from a private host | API `handoff_url` | not served | Product-only policy test pins `/handoff` to 404; the desktop app owns its session and never needs it |
| `/login` | Legacy sign-in URL | Old bookmark | yes (redirect) | `next.config.js` → `/signin` |
| `/register` | Legacy sign-up URL | Old bookmark | yes (redirect) | `next.config.js` → `/signup` |
| `/admin/users` | Retired single-tenant account manager | Old bookmark | not served | Product-only policy test pins `/admin/users` to 404; `/platform-admin` is the operator surface |
| `/design` | Component gallery | Direct URL for design review | not served | Not a product root, so product-only builds answer 404; no learner/creator flow depends on it |
| `/lab/generative-ui` | Generative UI lab | Direct URL when `MYTUTOROS_UI_LAB=1` | not served | 404 in a production build without the flag; intentionally unlinked (proxy decides the status) |

No route in `app/` is unaccounted for. Every learner and creator route above is `yes`; the four
`not served` rows are upstream, review, handoff or retired surfaces that the product-only build
removes on purpose. None of them is blocked by Electron: the same 404 is what a browser gets from
the same build. The only non-page route is `app/api/knowledge-bases/[kbName]/upload/route.ts`, the
streaming upload handler used by the library; it is covered under uploads below.

## Browser features Electron restricts

| Feature | Where it is used | Desktop result |
| --- | --- | --- |
| `window.open` and `<a target="_blank">` | About, licences, lesson links, Codex/CodeBuddy sign-in, share links | **Handled and exercised.** `shared/app/ExternalLinks.tsx` sends the URL through `window.mytutorosDesktop.openExternal(url)` when the desktop preload provides it, and otherwise shows the address with **Copy link**. Clicking a licence link in the window opened **Open this link in your browser** with the URL and **Copy link**. The preload bridge is the one desktop-side follow-up; the web contract is fixed and tested. |
| OAuth popups (Codex local, CodeBuddy) | Settings → AI agent | Popup is attempted first; when the window denies it, the flow uses the external-link path, and CodeBuddy keeps its visible authorization link. No popup-only dead end. |
| File uploads | Course cover, media blocks, assets, imports, voice sample | **Verified.** Selecting a PNG on the studio cover input posted `/api/v1/assets`, scanned it, fetched the stored content, and the course kept `cover_asset_id`; the same hidden `<input type="file">` is what the visible button opens in Electron's file chooser. |
| Downloads | Account export, memory export, audio previews, `.coursepkg` | **Verified.** Account export opened the native Save dialog and wrote `account-export.json` (5.9 kB, valid JSON) to the machine's Downloads folder. |
| Clipboard | Copy code, copy links, copy SSH command | `navigator.clipboard` with the product's fallback; loopback origin is a secure context. |
| Notifications | Unread count in the shell | In-app only; no Web Notifications or service worker. |
| Storage | Theme, language, rail width, builder panels | `localStorage` with guards; no IndexedDB dependency for product routes. |
| Keyboard and focus | Dialogs, rail, builder, lesson player | Focus trap in `Dialog`, visible focus tokens, skip link. |
| Small screens | All shell routes | The rail becomes the section row below `lg`; the desktop window's 960px minimum is above the phone breakpoints, and the phone layout remains the browser layout. |

## Click-through in the desktop window

Procedure: the installed app's `web` folder was replaced with the standalone build of this branch
(`b02d7a5f305a`), and the app was opened against a scratch data home with a fresh account
("Parity Check"). Each route was opened in the real window, and the window's renderer was read
back (URL, `<h1>`, `<main>` text, console errors) after the page settled. Controls were clicked,
not simulated: the course and path below were created through the product dialogs. The build
under test was `b02d7a5f305a`; the commits after it only add this record, copy fixes and the
merge from `main`, so a fresh build names its own HEAD in the same row.

### Shell first, and when the API is down

| Check | Result | Evidence |
| --- | --- | --- |
| Shell in the first HTML | PASS | `GET /learn/today` returns the top bar, `platform-main` and the "Loading your workspace" skeleton before any session data |
| Session in flight | PASS | the window paints the same shell skeleton; no full-page "Checking your session" spinner |
| API unreachable | PASS | a second instance of the same build was started with `MYTUTOROS_API_BASE_URL` on a dead port; the desktop window showed **Unable to connect** with **Retry connection**, stayed on `/learn/today`, and did not bounce to sign-in |
| Retry | PASS | clicking **Retry connection** re-issued the session request (it failed again while the API stayed down, as it should) |

### Routes

| Route | Result | Evidence |
| --- | --- | --- |
| `/` | PASS (redirect) | lands on `/learn/today` |
| `/learn/today` | PASS | h1 "Good morning, Parity Check"; rail Today / Courses / Paths / Progress; no console errors |
| `/learn/courses` | PASS | h1 "My Courses"; empty state; **Create course** dialog accepted a title and created a draft |
| `/learn/courses/[enrollmentId]` | PASS | after publishing the draft, **Start learning** opened `/learn/courses/6847…` with "Course overview", "pinned to release 1" and **Resume** |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | PASS | **Resume** opened the lesson player: outline, Read / Guided, tutor pane |
| `/learn/paths` | PASS | h1 "My Paths"; **Create path** dialog created "Parity Path" |
| `/learn/planner` | PASS | h1 "Planner"; Goals & plans / New goal entries |
| `/learn/progress` | PASS | h1 "Progress"; streak and completion counters render |
| `/account` | PASS | h1 "Account and data"; export and delete controls visible |
| `/account/memory` | PASS | h1 "What your agent knows" |
| `/notifications` | PASS | h1 "Notifications"; "No notifications yet." |
| `/discover` | PASS | h1 "Explore courses"; empty catalog state |
| `/search` | PASS | h1 "Search results"; "No courses match your search." |
| `/courses/[listingId]` | PASS | an unknown id renders the in-shell not-found state, no console error |
| `/paths/[listingId]` | PASS | same |
| `/creators/[id]` | PASS | same |
| `/create` | PASS (redirect) | → `/learn/courses` |
| `/create/paths` | PASS (redirect) | → `/learn/paths` |
| `/create/paths/[pathId]` | PASS | path editor for "Parity Path": "Courses in this path", Add course |
| `/create/courses/[courseId]/[tab]` | PASS | all four tabs clicked; the builder added a module, a lesson and a text block, and **Publish** reported "Release published" |
| `/goals` | PASS | h1 "Your learning goals" |
| `/plans` | PASS | h1 "Plans you control" |
| `/workspaces` | PASS | personal workspace card, Active, role owner |
| `/organizations` | PASS | h1 "Learn together. Keep boundaries clear." |
| `/course-packages` | PASS | h1 "Keep your courses connected." |
| `/settings` | PASS (redirect) | → `/settings/general` |
| `/settings/[section]` | PASS | `general`, `ai-models` and `memory` render; `about` lands on `general` |
| `/settings/about` (build stamp) | PASS | **Version and build** shows `1.7.0 · b02d7a5f305a`, `data-build-commit="b02d7a5f305a"` |
| `/settings/progress` | PASS (redirect) | → `/learn/progress` |
| `/platform-admin` | PASS | page paints; the access probe answers 403 for a learner and the page states it requires a platform operator |
| `/operator` | PASS | a learner sees the deliberate not-found mask, inside the shell, with no crash |
| `/signin` | PASS | form renders; a signed-in visitor gets the "continue as" state instead of a bounce |
| `/signup` | PASS | form renders, legal links present |
| `/verify-email` | PASS | incomplete-link state explains what to do |
| `/privacy` | PASS | full policy renders without waiting for a session |
| `/terms` | PASS | same |
| `/licenses` | PASS | list renders; clicking an external link opened **Open this link in your browser** with **Copy link** (the window denies `window.open`) |
| `/invites/[token]` | PASS | unknown token shows "This invitation is invalid or has expired" with Go to Today |
| `/login`, `/register` | PASS (redirect) | → `/signin`, `/signup` |
| `/admin/users`, `/design`, `/handoff`, `/lab/generative-ui` | 404 by policy | product-only proxy, as pinned by `tests/proxy-policy.test.ts` |

## Gaps

- The desktop preload bridge for external links (`openExternal`) is owned by Forge. Until it
  lands, external links show the copy dialog; no route is blocked. The dialog was exercised in the
  window on `/licenses`.
- `/lab/generative-ui`, `/design`, `/handoff` and `/admin/users` are 404 in a product-only build
  by `lib/proxy-policy.ts` and `tests/proxy-policy.test.ts`; that is the intended release
  behaviour, not a parity gap.
