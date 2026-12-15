# CSP browser smoke list

`monolith/deploy/scripts/smoke-check.sh` proves that the exact CSP string leaves Caddy on
`/learn`, a refused `/api/*` path and `/api/v1/health`. It cannot prove the
policy fits the app: only a browser running the pages can. This is that pass.

Run it against the deployed URL, not `localhost` and not `next dev`. At the edge,
Caddy replaces the app's own header (`next.config.js` sends
`frame-ancestors 'none'` only), so the deployed policy is the one under test.
`localhost` runs a different, narrower policy.

## Setup

1. Chrome or Edge, a clean profile with no extensions (extensions inject their own
   CSP errors). Firefox works too; its console wording differs.
2. Open DevTools: Console tab, and the Issues tab (Chrome lists CSP problems
   there, sometimes only there).
3. Empty the console, then reload the page for each check below.
4. Reload with cache disabled (DevTools open, Network tab, "Disable cache") at
   least on the first page. A cached HTML document can hide a header change.
5. Keep a note of every line containing `Content Security Policy`. Anything with
   `Refused to` or `violates the following Content Security Policy directive` is
   a failure for this pass.

## Checks

Do all of them in one session; a sign-in session is needed for the later pages.

| # | Page | Action | Pass means |
| --- | --- | --- | --- |
| 1 | `/learn` | load, scroll the course list | No CSP message. Layout and text use the product font, not a system fallback. |
| 2 | `/signup` | wait for the Turnstile box, then submit a form with the box unsolved | The widget renders (an iframe inside the form); submission is refused by the challenge, not by a blocked script. No CSP message. |
| 3 | `/signup` | solve the widget, complete sign-up with a real address | Request succeeds; verification mail arrives. No CSP message on submit. |
| 4 | `/verify-email` | open the link from the mail | Page loads, session established, lands signed in. |
| 5 | `/signin` | click "Continue with Google", complete Google, return | Signed in at `/learn`. No CSP message. |
| 6 | a course page | open a course with a cover or inline image | Images render, including any upload preview (`blob:`/`data:`). No CSP message. |
| 7 | a lesson with media, if the seeded course has one | press play on generated or uploaded audio/video | Playback starts. No `media-src` message. |
| 8 | `/explore` | open a listing card that shows a creator avatar | Avatar renders as an image or initials, no broken image. No CSP message. |
| 9 | any product page | inspect the document response in Network → Headers | `Content-Security-Policy` equals the Caddyfile string; `X-Frame-Options: DENY`, HSTS and `nosniff` present. |
| 10 | `/api/settings` in a new tab | open it | 404 from Caddy, header present. This is a refused path, not a product feature. |

This build renders initials or app-stored avatar images, so the
`https://*.googleusercontent.com` entry in `img-src` is reserved: it matters only
if a Google-hosted profile photo is ever rendered. If none appears, that origin is
present for the future, not because a current page needs it.

Checks 1-9 need a real account; create the first one during this pass (it is also
the first real sign-up, so it doubles as the mail test).

## What breaks, and the directive to add

Find the exact blocked URL in the console line. Add the origin, never a wildcard,
and keep the existing value. After any change, update the same string in
`monolith/deploy/scripts/smoke-check.sh` (it compares the header character for
character) and restart the edge: `docker compose -f compose.prod.yaml restart edge`.
The Caddyfile is a read-only bind mount, so a restart re-reads it; `up -d` alone
does not, because Compose sees no change to the service definition.

| Symptom | Console message | Directive to change | Exact value to add |
| --- | --- | --- | --- |
| The Turnstile box is empty, a spinner, or an error box inside the form | `Refused to load the script 'https://challenges.cloudflare.com/turnstile/v0/api.js'` | `script-src` | `https://challenges.cloudflare.com` |
| Turnstile box stays a blank square, no iframe content | `Refused to frame 'https://challenges.cloudflare.com/'` | `frame-src` | `https://challenges.cloudflare.com` |
| Widget loads, then reports a network error after solving; server logs no siteverify call | `Refused to connect to 'https://challenges.cloudflare.com/...'` | `connect-src` | `https://challenges.cloudflare.com` |
| Google avatar is a broken image | `Refused to load the image 'https://lh3.googleusercontent.com/...'` | `img-src` | `https://*.googleusercontent.com` (already present; check the host pattern if it persists) |
| Google sign-in returns to the app with `redirect_uri_mismatch` or a blank page | no CSP message | none | This is not CSP. Fix the redirect URI in `ENV_VARIABLES.md` (`PLATFORM_GOOGLE_CLIENT_ID`). A top-level navigation to `accounts.google.com` is not restricted by CSP. |
| The sign-in button posts a form and the browser refuses it | `Refused to send form data to 'https://accounts.google.com/...'` | `form-action` | `https://accounts.google.com` (present; this only fires if a flow posts there) |
| All text renders in a system font, headings look wrong | `Refused to load the font 'https://.../font.woff2' because it violates the following Content Security Policy directive: "font-src ..."` | `font-src` | the font origin, e.g. `https://fonts.gstatic.com` — but prefer `next/font` self-hosting, which `font-src 'self' data:` already covers |
| Font stylesheet blocked, so no custom font at all | `Refused to load the stylesheet 'https://fonts.googleapis.com/...'` | `style-src` | `https://fonts.googleapis.com` (again, self-host instead) |
| Page renders but nothing is interactive; buttons do nothing | `Refused to execute inline script because it violates ... "script-src"` | `script-src` | none that is safe: keep `'unsafe-inline'` until a nonce is wired into the Next build. Adding a nonce is a code change in `web/`, not a Caddy edit. |
| Upload preview is a broken image | `Refused to load the image 'blob:https://...'` | `img-src` | `blob:` (present) |
| Audio or video does not play, player stays at 0:00 | `Refused to load media from 'blob:...'` or `'data:...'` | `media-src` | `blob:` / `data:` (present) |
| A feature spins forever with a worker error in the console | `Refused to create a worker from 'blob:...'` | `worker-src` | `blob:` (present) |
| Application assets such as the web manifest fail | `Refused to load manifest from ...` | `manifest-src` | `'self'` (present) |
| Some library's PDF or embed area is blank | `Refused to load plugin data ...` | `object-src` | `'none'` is deliberate. Replace the embed with a `<iframe>`/image path instead of allowing `object-src`. |
| Every relative asset resolves to the wrong host, or a `<base>` tag appears to be ignored | `Refused to set ... base URI` | `base-uri` | `'self'` is deliberate. A library that needs `<base>` is a bug to fix, not a directive to relax. |
| A new third-party script or API is added later (Sentry, another CDN) | `Refused to load ...` | `script-src` / `connect-src` / `img-src` | that one origin, added in the Caddyfile and mirrored in `smoke-check.sh` in the same commit |

Two rules for edits:

- Add one origin at a time, then re-run checks 1-9. A single visit per page is not
  enough: scripts loaded on `/learn` differ from those on the editor screens.
- Never replace the policy with `default-src *` or `'unsafe-eval'` to make a
  symptom go away. `'unsafe-inline'` for scripts is the only known debt, and it
  exists because Next's inline bootstrap has no nonce yet.

## Report back

Record, in the deploy note or the PR that changes the policy: the date, the
release tag, browser and version, the pages visited, and either "no CSP
violations" or the console lines that appeared with the directive you added. A
policy change without that record is unverified, and the next person cannot tell
whether a broken page is a CSP problem or something else.
