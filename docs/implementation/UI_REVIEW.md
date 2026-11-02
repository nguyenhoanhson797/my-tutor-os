# UI review: rehearsal-7

Status: seeded screens done on rehearsal-7. Learner home and Discover re-captured on rehearsal-8 (web digest `8a96b1f2…`), from a fresh profile, signed in as the existing synthetic learner. Each screen is listed below as done or not done, with the reason.

## Build

- Rehearsal tag: rehearsal-7 at https://localhost through Caddy (web, api, worker, postgres, redis, clamav, minio). Mail goes to the Mailpit sink.
- Web digest: 3cd3a625 (orchestrator's rehearsal record).
- This build predates the nine security-review fixes and the two fixes below. Those are in the workspace but not deployed, so screens from rehearsal-7 show the pre-fix behavior.
- Found while capturing, fixed in the workspace with red-first tests, not yet deployed:
  - The shell showed the signed-out sign-in gate on `/verify-email` and `/invites/*`, so a signed-out visitor could not reach the verification or invitation page. Fixed in `ProductShell.tsx`. Evidence: `verify-email-signed-out-rehearsal-7.png`, which shows the gate.
  - The verify page keyed its effect on the router object as well as the token. A router identity change during the request could drop the success state after the single-use token was spent. Fixed in `VerifyEmailPage.tsx`.
- Capture settings: 1440 x 900 viewport, Chromium 1243 under Playwright, a new browser context per capture group, no cookies carried between groups.

## Capture procedure

Scripts live in `runtime/logs/ui-review/` and are not committed. They create synthetic accounts and courses only.

1. `capture-unseeded.cjs`: signed-out pages, sign-up, the check-email screen, then an unverified account for the learner home, My Courses, and Discover.
2. `seed-and-capture.cjs` (ran on rehearsal-7; set `SEED_AUTHOR` and `SEED_LEARNER` to reuse accounts without sign-up):
   - Verify the author with the sign-in first, then open `/verify-email`. The rehearsal build gates that page for signed-out visitors.
   - Publish with a quoted revision in `If-Match`, for example `"1"`. The ETag header is not reliably exposed.
   - One earlier run created an unpublished draft also titled "Seed Course Alpha" before the publish step failed. It is synthetic and stays in the author's workspace.
   - Sign up a synthetic author ("Seed Author") and learner ("Seed Learner") through `/signup`.
   - Read the verification token from the Mailpit inbox at `http://127.0.0.1:58025/api/v1`. Take the newest "My Tutor OS verification" message created after sign-up started. Recipient addresses are pseudonymized in the sink, so matching by address does not work.
   - Open `/verify-email?token=...`, then sign in.
   - The author creates, validates, and publishes two courses through `/api/v1/courses`, using `If-Match` on publish, and grants one course to the learner.
   - The learner enrolls in the first course through `POST /api/v1/enrollments`.
   - Capture `/learn`, `/explore`, and `/create/{courseId}`.
3. Sign-up is rate limited. `POST /api/v1/auth/signup` returns 429 after several sign-ups in a short window. Space out runs that create accounts.

## Accepted gaps (from the orchestrator)

- Discover: topic and level filters are hidden. The featured banner is hidden.
- Discover: the catalog list is capped at 100 items. This is a documented limit.

## Screens

| Screen | File | Status | Note |
| --- | --- | --- | --- |
| Sign in, signed out | `signin-empty.png` | Done | |
| Sign up, signed out | `signup-empty.png` | Done | |
| Check your email | `signup-check-email.png` | Done | Same text for new and existing addresses. No session is created. |
| Learner home, unverified account | `learn-unverified.png` | Done | Empty state. |
| My Courses, unverified account | `create-unverified.png` | Done | The list page has no verification banner. The banner appears in the course editor and account controls. |
| Discover, unverified account | `explore-unverified.png` | Done | Empty state. Shows the "Create and share your own courses" button. |
| Learner home, seeded (rehearsal-7) | `learner-home-seeded.png` | Done | Seeded learner: Seed Course Alpha enrolled at 0%, Seed Course Beta shared by Seed Author. |
| Discover, seeded (rehearsal-7) | `discover-seeded.png` | Done | Alpha shows "Start learning", Beta shows "Enroll". |
| Learner home, seeded (rehearsal-8) | `learner-home-seeded-rehearsal-8.png` | Done | Same content as rehearsal-7. |
| Discover, seeded (rehearsal-8) | `discover-seeded-rehearsal-8.png` | Done | Same content as rehearsal-7: Alpha "Start learning", Beta "Enroll", "Create and share your own courses" button. |
| Signed-out `/verify-email` and invite pages (rehearsal-8) | none | Not captured | Not part of this request. The orchestrator confirmed both return 200 through Caddy with framing headers set. |
| Signed-in button contrast: "Create and share your own courses" (rehearsal-7) | `contrast-discover-seeded.json` | Done | White text on rgb(19, 110, 230), contrast 4.77:1. Passes WCAG AA for normal text (4.5:1). Measured on the seeded learner's Discover page. |
| Course builder, seeded (rehearsal-7) | `builder-seeded.png` | Done, with a capture limit | Shows the lesson editor with heading block, outline, and properties. The full-page capture only shows the top of the editor, because the builder panel scrolls inside a fixed-height area. A scrolled capture would show the rest. |
| Verify email, success state (rehearsal-7) | `verify-email-done.png` | Done, signed in | The author was signed in first. On the rehearsal build, the signed-out visit shows the sign-in gate instead of this page (see `verify-email-signed-out-rehearsal-7.png`). That is the bug fixed in the workspace, not yet deployed. |

## Security review items

| # | Item | Status |
| --- | --- | --- |
| 1 | Auth exemptions for public auth routes (`/signin`, `/signup`, `/verify-email`, `/invites/*`, `/login`, `/register`) | Done in workspace, not deployed. Runtime checked with `DEEPTUTOR_AUTH_ENABLED=1` and `DEEPTUTOR_PRODUCT_ONLY=1`. |
| 2 | Static-file exemption limited to `/_next/*` and an explicit public-file list | Done in workspace, not deployed. |
| 3 | Token scrubbed from the URL after verify or invite accept. Invite paths never go into `next`. | Done in workspace, not deployed. |
| 4 | Markdown `safeUrl` rejects control characters and whitespace after the slash, and requires same-origin relative links | Done in workspace, not deployed. |
| 5 | `courseId` and `releaseId` encoded in `CourseEditor` requests | Done in workspace, not deployed. |
| 6 | Framing headers (`frame-ancestors 'none'`, `X-Frame-Options: DENY`) in product-only mode | Done in `next.config.js`. OPEN: Caddy sends `Content-Security-Policy: frame-ancestors 'self'`, and that replaces the app's header at the edge. Stays open until the deploy owner changes the Caddy header. |
| 7 | Asset URLs shown only when approved | Accepted as server-side enforcement. `asset_view` returns only approved assets, and `get_asset` refuses anything else. No client check, because the contract has no status field. Quarantine tests in the backend cover this. |
| 8 | Turnstile script integrity | Done. Pinned `sha384-tEHgwSmtHYgFZ1lYlgpfeqIyShuQ1SbUr5489okcBkow2T9xKuW6/BfTG13riIyL`, with `crossorigin="anonymous"`. Two downloads gave the same hash. Runbook note: refresh the pin when Cloudflare changes `https://challenges.cloudflare.com/turnstile/v0/api.js`, or the widget stops loading. |
| 9 | Learner and public blocks projected in the shared renderer | Done in `LessonBlocks.tsx`. |

## Gates

- Typecheck: exit 0.
- Lint: exit 0, 0 errors, 701 warnings. The earlier total of 699 has no per-file record, so the two extra warnings cannot be named from it. Every file this change touched or created is accounted for: the edited files `LessonBlocks.tsx` (22, same as the saved baseline), `CourseEditor.tsx` (51), `VerifyEmailPage.tsx` (6), `InviteAcceptPage.tsx` (6), and `ProductShell.tsx` (16) carry only the existing `i18n/no-literal-ui-text` and image-element warnings, and the other edited or new files have none. Files covered by the saved baseline snapshot match it exactly.
- `contracts:check`: exit 0.
- `test:node`: 1316 of 1316 pass, including 5 new tests for this change. Rerun after the shell and verify-page fixes: still 1316 of 1316, exit 0.
- Final run on the workspace after all fixes: typecheck exit 0, lint exit 0 (0 errors, 701 warnings), `contracts:check` exit 0, `test:node` exit 0.
- Product-only build: exit 0, 63 static pages.
- Runtime probes with `DEEPTUTOR_AUTH_ENABLED=1` and `DEEPTUTOR_PRODUCT_ONLY=1`:
  - `/signin`, `/signup`, `/verify-email`, `/invites/abc123`: 200 without a cookie.
  - `/login` redirects to `/signin`. `/register` redirects to `/signup`.
  - `/learn` and `/create` redirect to `/login?next=...`, and the `next` value has no token.
  - `/settings/z.css` and `/chat/z.json`: 404.
  - `/logo.png` and `/brand/favicon-16x16.png`: 200.
  - Framing headers present on `/signin`.
- `test:unit`, first run at 63% host CPU: 1109 of 1110 pass across 219 files. One failure: a 15 s timeout in `tests/settings-unified-draft.spec.tsx`, "stages language and appearance without changing browser preferences until Apply". Known flake, load-related: the same file passes alone, 18 of 18, in 9.3 s. Not related to this change.
- `test:unit`, full rerun: 1110 of 1110 pass across 219 files, exit 0. Host CPU read 30% a minute before the run and 77% when the run started, so the run was not fully idle. The earlier timeout did not recur.
