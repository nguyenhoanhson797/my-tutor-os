# Desktop UI parity

The desktop app is the monolith's own Next.js app (`monolith/application/web`) loaded from
`http://127.0.0.1:47010`. There is no desktop-only screen and no second web build: a route is in
the desktop window when it is in this app. This file records every route under `app/`, the entry
point a learner or creator uses to reach it, and whether it works in the Electron window
(`window.open` denied, `sandbox: true`, `contextIsolation: true`).

Owner: Web (Pixel). Desktop shell: Forge. Evidence date: 2026-11-29.

## Shell-first render

The window must show the product frame before the session or the compiled UI context answers:

| Concern | Where |
| --- | --- |
| First paint while the session and `/ui/context` are in flight | `features/product-shell/ShellSkeleton.tsx` — top bar, section rail, page header and content blocks, streamed as HTML |
| Segment navigation | `app/(group)/loading.tsx` for product, create, market, platform, settings, admin and auth, plus `app/handoff/loading.tsx`; each is a `PageSkeleton` shape |
| API down or still starting | the gate keeps the shell and shows **Unable to connect** with **Retry connection**; it does not redirect to sign-in unless the session endpoint actually answers 401 |
| Public pages | `/signin`, `/signup`, `/verify-email`, `/privacy`, `/terms`, `/licenses` and invitation links render immediately, without waiting for a session |
| A route that fails to render | `app/error.tsx` — in-product message with **Try again** and **Reload** |

`Checking your session…` is no longer a full-page spinner; it is the skeleton above.

## Build stamp

`next.config.js` bakes `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_BUILD_COMMIT` and
`NEXT_PUBLIC_BUILD_TIME` into the bundle. The commit comes from `MYTUTOROS_BUILD_COMMIT`,
`GIT_COMMIT` or `SOURCE_VERSION` when the release pipeline supplies one (a packaged runtime has
no `.git`), otherwise from `git rev-parse --short=12 HEAD`. Settings → About shows:

- **Current version** — the product version.
- **Build** — `version · commit`, with `data-build-commit` on the row.
- **Built** — the build timestamp in the app's language.

## Routes

Status is for the Electron window. `yes` means the screen paints and its controls use in-app
paths; `yes (redirect)` means the URL resolves to the product route named in Notes; `dev surface`
means it is a review route that is intentionally absent from product navigation.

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
| `/settings/[section]` | Settings pages: general, agent/AI, memory, about, learner profile, guardian, usage, status, data migration | Settings rail | yes | Legacy keys redirect one step to the page that serves them |
| `/settings/progress` | Retired settings page | Old bookmark | yes (redirect) | `/learn/progress` |
| `/platform-admin` | Platform administration: listings, reports, audit | Account menu → Admin | yes | Operator capability only |
| `/operator` | Moderation console | Account menu → Operate | yes | Compiled mode only |
| `/signin` | Sign in | Signed-out gate, top bar | yes | Google sign-in uses the local callback |
| `/signup` | Create account and consent | Top bar / sign-in | yes | Legal links open through the external-link path |
| `/verify-email` | Email verification | Verification mail, banner | yes | Local mail inbox on the desktop |
| `/privacy` | Privacy policy | Auth footer, signup consent | yes | Renders before the session answers |
| `/terms` | Terms of service | Auth footer, signup consent | yes | Renders before the session answers |
| `/licenses` | Open-source licences | Auth footer | yes | External project links use the external-link path |
| `/invites/[token]` | Accept a course or workspace invitation | Invitation mail | yes | Token stays in the path, never in `next` |
| `/handoff` | Session handoff from a private host | API `handoff_url` | yes | Exchanges the one-time code, then continues |
| `/login` | Legacy sign-in URL | Old bookmark | yes (redirect) | `next.config.js` → `/signin` |
| `/register` | Legacy sign-up URL | Old bookmark | yes (redirect) | `next.config.js` → `/signup` |
| `/admin/users` | Retired single-tenant account manager | Old bookmark | yes (redirect) | The legacy `dt_token` page cannot see a platform session; redirects to `/platform-admin` |
| `/design` | Component gallery | Direct URL for design review | dev surface | Unlinked by design; no learner/creator flow depends on it |
| `/lab/generative-ui` | Generative UI lab | Direct URL when `MYTUTOROS_UI_LAB=1` | dev surface | 404 in a production build without the flag; intentionally unlinked |

No route in `app/` is unaccounted for. The only non-page route is
`app/api/knowledge-bases/[kbName]/upload/route.ts`, the streaming upload handler used by the
library; it is covered under uploads below.

## Browser features Electron restricts

| Feature | Where it is used | Desktop result |
| --- | --- | --- |
| `window.open` and `<a target="_blank">` | About, licences, lesson links, Codex/CodeBuddy sign-in, share links | **Handled.** `shared/app/ExternalLinks.tsx` sends the URL through `window.mytutorosDesktop.openExternal(url)` when the desktop preload provides it, and otherwise shows the address with **Copy link** instead of a dead click. The preload bridge is the one desktop-side follow-up; the web contract is fixed and tested. |
| OAuth popups (Codex local, CodeBuddy) | Settings → AI agent | Popup is attempted first; when the window denies it, the flow uses the external-link path, and CodeBuddy keeps its visible authorization link. No popup-only dead end. |
| File uploads | Course cover, media blocks, assets, imports, voice sample | `<input type="file">` and drag-drop on the input; Electron's file chooser works. Uploads go to the local asset store in the desktop home. |
| Downloads | Account export, memory export, audio previews, `.coursepkg` | Blob and `Content-Disposition` downloads; Electron uses its default download directory. |
| Clipboard | Copy code, copy links, copy SSH command | `navigator.clipboard` with the product's fallback; loopback origin is a secure context. |
| Notifications | Unread count in the shell | In-app only; no Web Notifications or service worker. |
| Storage | Theme, language, rail width, builder panels | `localStorage` with guards; no IndexedDB dependency for product routes. |
| Keyboard and focus | Dialogs, rail, builder, lesson player | Focus trap in `Dialog`, visible focus tokens, skip link. |
| Small screens | All shell routes | The rail becomes the section row below `lg`; the desktop window's 960px minimum is above the phone breakpoints, and the phone layout remains the browser layout. |

## Click-through in the desktop window

Verification procedure: the packaged desktop runtime's `web` folder is replaced with the
standalone build of this branch, then the installed desktop app is opened with the existing data
home and signed-in session. Each route is opened, its heading and first interactive control are
checked, and the console is read for page errors.

| Route | Result | Evidence |
| --- | --- | --- |
| _filled after the run_ | | |

## Gaps

- The desktop preload bridge for external links (`openExternal`) is owned by Forge. Until it
  lands, external links show the copy dialog; no route is blocked.
- `/lab/generative-ui` stays a production 404 unless a build opts in with `MYTUTOROS_UI_LAB=1`;
  that is the intended release behaviour, not a parity gap.
