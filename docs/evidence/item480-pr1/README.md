# Item 480 / CTO item 473 - PR1 bare public routes and bounded outage gate evidence

Evidence for the PR1 increment of item 480 / CTO item 473: move `/signin`, `/signup`,
`/verify-email`, `/privacy`, `/terms` and `/licenses` into a bare `app/(public)/` route group
(no `ProductAppShell`, `SessionProvider` or `AntdProvider`) and replace the unbounded session
outage retry ladder with bounded retries and a fast, keyboard-reachable connection gate.

Code commit: **`6db726b0e7c7e6395047e702eb8e99017b908b12`** on
`nguyenhoanhson797/pr1-bare-public-routes-graceful-gate` (rebased onto `cc2d72bb`), followed by
the evidence commit and a path-reference fix commit for `tests/platform/identity/test_mail_links.py`
and the `links.py` comment to the new `(public)` route group. The production build was made from
the identical web tree at `4dc4d125` (`git diff 4dc4d125 6db726b0 -- monolith/application/web` is
empty). The build log in this directory records that successful build.

Captured **2026-12-16** on Windows, seed-mocked reads, headless Chromium:
`browser-evidence.mjs` exited 0 on its second run (`BROWSER_PID=8324`) writing
`browser-evidence.json` and 16 screenshots; `measure-chunks.mjs` exited 0 writing
`chunk-metrics.json`; `npm run perf:check` exited 0 writing `perf-check.log`. Static and
test logs are stored alongside: `vitest-targeted.log` (13 files / 97 tests passed),
`typecheck.log` (exit 0), `lint.log` (0 errors, 109 warnings), `build.log` (production build
succeeded, 39/39 static pages).

## Scope - what changed in PR1

- Added `app/(public)/layout.tsx`: a bare layout with one
  `<main id="platform-main" tabIndex={-1}>` and no product shell, no `SessionProvider`
  and no `AntdProvider`.
- Moved the six public routes from `app/(product)/` to `app/(public)/`: `/signin`,
  `/signup`, `/verify-email`, `/privacy`, `/terms`, `/licenses`.
- `AuthPage.tsx` and `VerifyEmailPage.tsx` use the optional
  `useOptionalPlatformSession()` hook, so they also render in the bare layout without a
  provider. Auth inputs are native `<input className={fieldClass("md")}>` components
  (design-token classes), keeping the public auth screen antd-free.
- `SessionProvider.tsx` initial retry delays are `[0, 400, 1200]` ms (4 attempts total).
- `ProductAppShell.tsx` enables `useUiContext({ enabled: !loading && !!session?.user })`,
  so an unauthenticated/outage state does not fetch `/ui/context`.
- `scripts/route_budgets.mjs` no longer intersects the product shell with `authChunks`:
  public routes own no shell budget, and product-route groups keep their existing constants
  (no budget was raised).
- Tests: new `tests/platform/public-routes.spec.tsx` (bare layout, no `.mt-product`,
  no product navigation/header, zero session read on `/signin`, `/verify-email` and legal
  pages, no `/ui/context` on `/signup`); bounded retry, hung-gate and outage-gate tests in
  `tests/platform/shell.spec.tsx` and `tests/product-shell/shell.spec.tsx`; route-group/static
  layout assertions in `tests/route-groups.test.ts`; the 7 auth test mocks expose the optional
  session hook. No existing assertion was weakened.

PR1 stays strictly to items 1 + 4 of the CTO item. PR2 (removing `AntdProvider` from the
everyday product shell) and PR3 (anonymous `/discover` and locale/theme trim) are **not** in
this branch and are preserved separately on the WIP branch
`nguyenhoanhson797/web-shell-public-routes` (`8ab328fc`).

## Route budgets (raw production JS, no budget raised)

From `perf-check.log` (`npm run perf:check`, exit 0):

| Route | After PR1 | Budget | Result |
|---|---:|---:|---|
| `/learn/today` | 208 KB | 214 KB | OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 308 KB | 321 KB | OK |
| `/settings/[section]` | 114 KB | 117 KB | OK |
| `/discover` | 45 KB | 45 KB | OK |
| `/create/courses/[courseId]/[tab]` | 1211 KB | 1230 KB | OK |
| `/learn/courses` | 36 KB | 37 KB | OK |
| `/learn/progress` | 15 KB | 15 KB | OK |
| `/learn/planner` | 56 KB | 65 KB | OK |
| `root-app-shell` | 1345 KB | 1369 KB | OK |

## Chunk transfer / decoded evidence

From `chunk-metrics.json`: production server started hidden on `127.0.0.1:54151` (server PID
4572, torn down by the script), each route requested with `Accept-Encoding: gzip`, every
`/_next/static/chunks/*.js` URL referenced by the HTML fetched and measured (gzip transfer
bytes and decoded bytes). Antd chunks are `1549-*` and `7835-*`.

| Route | Transfer KB | Decoded KB | Antd chunks | Antd transfer KB |
|---|---:|---:|---:|---:|
| `/signin` | **383.6** | 1268.3 | 0 | 0 |
| `/signup` | **383.8** | 1268.5 | 0 | 0 |
| `/verify-email` | **381.5** | 1262.1 | 0 | 0 |
| `/privacy` | **375.8** | 1248.6 | 0 | 0 |
| `/terms` | **375.8** | 1248.6 | 0 | 0 |
| `/licenses` | **378.0** | 1254.5 | 0 | 0 |
| `/learn/today` (product shell, PR1 does not remove antd) | 656.2 | 2105.5 | 2 | 231.8 |

Comparison with the item 480 lane 3 baseline measured before PR1:

| Measurement | Baseline (lane 3) | After PR1 | Change |
|---|---:|---:|---:|
| `/signin` JS transfer | 638.6 KB | **383.6 KB** | **-255.0 KB (-39.9%)** |
| `/signin` JS decoded | 2020.4 KB | 1268.3 KB | -752.1 KB |
| `/signin` `/auth/session` gate calls | 3 | **0** | -3 |
| `/signin` antd chunks | `1549` + `7835` (226.9 KB transfer / 696.4 KB decoded) | none (0) | removed |
| `/signin` async chunk `7889` (33.9 KB transfer) | loaded | not loaded | removed |
| Outage gate shown | 35,818 ms after **9** HTTP-500 session calls | **2,317 ms desktop / 2,100 ms mobile** after **4** calls | **-33.5 s (-93.4%)**, 4 calls |

Remaining `/signin` transfer after PR1 is dominated by shared root chunks: locale `9915`
95.5 KB transfer (306.9 KB decoded), theme `943` 25.6 KB transfer (128.0 KB decoded), plus
framework/vendor chunks. Trimming locale/theme is PR3 and is intentionally not in PR1; the
target ~250-300 KB is not claimed as met by PR1 alone.

## Browser evidence - seed-mocked headless Chromium

Method: `next start --hostname 127.0.0.1` on an ephemeral port spawned with Node
`windowsHide: true`, `MYTUTOROS_API_BASE_URL=http://127.0.0.1:9`, `chromium.launch({ headless: true })`.
Every `/api/v1/**` request was fulfilled by Playwright from seeds: `/auth/session` 200
anonymous, `/ui/context` 401, or both HTTP 500 for the outage run. No real API, database,
Docker stack or owner Postgres (`47432`) was contacted. Two viewports: desktop 1440x900 and
mobile 390x844.

### Public routes - 1440x900 and 390x844 (both identical for layout checks)

| Route | Viewport | `main` | `#platform-main` | `.mt-product` | Product nav | Shell topbar | `/auth/session` | `/ui/context` | Antd chunks | Console/page errors | Horizontal overflow |
|---|---|---:|---:|---|---|---|---:|---:|---:|---:|---|
| `/signin` | 1440, 390 | 1 | 1 | false | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/signup` | 1440, 390 | 1 | 1 | false | false | false | 1* | 0 | 0 | 0 / 0 | false |
| `/verify-email` | 1440, 390 | 1 | 1 | false | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/privacy` | 1440, 390 | 1 | 1 | false | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/terms` | 1440, 390 | 1 | 1 | false | false | false | 0 | 0 | 0 | 0 / 0 | false |
| `/licenses` | 1440, 390 | 1 | 1 | false | false | false | 0 | 0 | 0 | 0 / 0 | false |

\* `/signup` renders `FunnelPageView`, which reports its page-view funnel event through
`platformFetch`; that mutation handshake may read `/auth/session` once (its only session
read). It is not a shell gate, not a retry ladder, and adds no `/ui/context` or redirect.
`/signin`, `/verify-email` and all legal pages made **zero** API requests. The unit test
`tests/platform/public-routes.spec.tsx` asserts this explicitly (`<= 1` for `/signup`, `0`
and no session read for the others). Headings observed: `Welcome back`, `Create your
account`, `Verify your email`, `Privacy Policy`, `Terms of Service`, `Third-party licences`.

### Outage gate on `/learn/today` (all `/auth/session` and `/ui/context` = HTTP 500)

| Viewport | Navigation to visible gate card | `/auth/session` calls at card | `/ui/context` calls at card | Retry button visible | Session call timestamps (ms from navigation) |
|---|---:|---:|---:|---|---|
| 1440x900 | **2,317 ms** | 4 | 0 | yes | 496, 515, 932, 2138 (delays ~0, ~400, ~1200) |
| 390x844 | **2,100 ms** | 4 | 0 | yes | 287, 296, 716, 1923 (delays ~0, ~400, ~1200) |

The visible card reads "Unable to connect" with a "Retry connection" button. The bounded
ladder issues 4 total session reads (initial + 3 retries) and 0 context reads, versus the
baseline 9 calls / 35,818 ms. Browser console logged the expected HTTP 500 resource errors
from the seeded outage; page errors were 0. Gate DOM has one `main#platform-main`, no product
navigation/topbar.

### Keyboard self-test (both viewports, 1440 and 390)

| Check | Observed result |
|---|---|
| Fresh `/signin` Tab order | First 5 Tab stops: Email input, Password input, `Sign in` submit button, `Continue with Google` link, `Terms of Service` link; all show `outline-style: solid; outline-width: 2px` and focus box-shadow. |
| Body-focus reset Tab walk to form | 8 Tab presses reached `input[name=email]` by passing footer links (`Privacy Policy`, `Create an account`, `Forgot password?`, `Privacy Policy`, `Terms of Service`, `Open-source notices`), one transient body stop, then the email input. |
| Typing | Typed `ada@example.com` into Email (value read back exactly); Tab moved to Password; typed 21 characters, all accepted; input `type=password`. |
| Shift+Tab | From Password, Shift+Tab returned focus to Email (`name=email`). |
| Tab after Password | Two Tabs from Password focused the `Sign in` button (`BUTTON:Sign in`). |
| Focus indicator on fields and gate button | Email, Password and `Retry connection` all show `outline: solid 2px` + box-shadow (focus-visible token ring). |
| Outage gate keyboard retry | From body focus, Tab reached `Retry connection` (outline solid 2px, box-shadow present); pressing Enter triggered a new `/auth/session` call (4 → 5) at both viewports. |
| Zero-gate on `/signin` during keyboard test | `sessionCallCountBeforeSubmit = 0` at both viewports. |

## Screenshots (unedited viewport captures, 16 files)

All under `screenshots/`, each at 1440x900 and 390x844:

| Route / state | 1440x900 | 390x844 |
|---|---|---|
| `/signin` | `public-signin-1440.png` | `public-signin-390.png` |
| `/signup` | `public-signup-1440.png` | `public-signup-390.png` |
| `/verify-email` | `public-verify-email-1440.png` | `public-verify-email-390.png` |
| `/privacy` | `public-privacy-1440.png` | `public-privacy-390.png` |
| `/terms` | `public-terms-1440.png` | `public-terms-390.png` |
| `/licenses` | `public-licenses-1440.png` | `public-licenses-390.png` |
| `/learn/today` outage gate | `outage-gate-1440.png` | `outage-gate-390.png` |
| `/signin` keyboard-filled state | `keyboard-signin-filled-1440.png` | `keyboard-signin-filled-390.png` |

Visual read of the inspected captures (`public-signin-1440.png`, `public-signin-390.png`,
`public-signup-390.png`, `outage-gate-1440.png`): bare auth cards centre cleanly at 1440 and
fit within 390 with no horizontal overflow; the outage card is visible with its Retry
connection button; product navigation/topbar are absent. The remaining captures were checked
by the DOM/overflow probes above, not individually re-inspected by eye.

## Self-judge against PR1 requirements

| Requirement | Verdict | Evidence |
|---|---|---|
| Bare public routes without `ProductAppShell` / `SessionProvider` / `AntdProvider` | **PASS** | `app/(public)/layout.tsx`; browser: `.mt-product`/nav/topbar false, 0 antd chunks on all 6 routes at both viewports; unit test `public-routes.spec.tsx`. |
| Zero `/auth/session` gate calls on public routes | **PASS with noted non-gate exception** | `/signin`, `/verify-email`, `/privacy`, `/terms`, `/licenses` = 0 calls; `/signup` = 1 call solely from `FunnelPageView` mutation handshake via `platformFetch`, no retry/gate loop, 0 `/ui/context`. |
| Bounded fast outage gate replacing 35.8 s ladder | **PASS** | 4 session calls at ~2.1-2.3 s end-to-end to visible card vs 9 calls / 35,818 ms baseline; retries `[0, 400, 1200]`; 0 `/ui/context`. |
| Bounded retry/hung-gate tests with fake timers | **PASS** | `tests/platform/shell.spec.tsx` (bounded retries, hung context test advancing 25,000 ms) and `tests/product-shell/shell.spec.tsx` (4 session calls, gate keyboard/retry). Targeted vitest 13 files / 97 tests passed. |
| New tests for bare layout, zero gate, public route group | **PASS** | `tests/platform/public-routes.spec.tsx`, `tests/route-groups.test.ts` (4/4 passed). |
| No budget raised, route budgets green | **PASS** | `route_budgets.mjs` constants unchanged; `perf-check.log` all OK (see table). |
| Design tokens only, no `lib/llm-options` import | **PASS** | Static checks passed (build-tokens `--check`, feature-boundaries, file-size, i18n parity). |
| No existing assertion weakened | **PASS** | Only added optional-session mocks to 7 auth fixtures; shell hung test now advances timers at 0 then 25,000 ms to match bounded ladder; all other assertions preserved. |
| No otter / item 469 overlap | **PASS** | Changed files are only under `monolith/application/web`, `docs/evidence/item480-pr1`, and two path-string references to the moved public route (`tests/platform/identity/test_mail_links.py` and a comment in `mytutoros/platform/identity/links.py`); none of the item 469 otter files (`LessonChrome.tsx`, `LessonContextRail.tsx`, `LessonLayout.tsx`, `LessonMap.tsx`, `LessonOutlinePanel.tsx`, `lessonLinks.ts`, `StudioShell.tsx`, `BlockCanvas.tsx`, `OutlineRows.tsx`, `OutlineTree.tsx`, `BuilderTab.tsx`, `LessonExperience.tsx`, `shared/ui/OutlineRow.tsx`, `useDrawerFocus.ts`) are touched. |
| PR1 scope only (PR2/PR3 not bundled) | **PASS** | `(product)/layout.tsx` still owns `AntdProvider`; locale `9915` and theme `943` remain in public chunks; `/discover` untouched; full five-item diff stays on WIP branch `8ab328fc`. |

## Deviations, limits and not verified

- **`/signup` one session read:** explained above; it is a `platformFetch` mutation
  CSRF handshake triggered by the page-view funnel call, not a gate read. It does not retry
  or delay rendering.
- **PR1 does not hit the final payload target by itself:** `/signin` is 383.6 KB transfer
  (down from 638.6 KB), with antd gone. The remaining locale `9915` (95.5 KB transfer) and
  theme `943` (25.6 KB) trim belongs to PR3, so the ~250-300 KB target is not claimed here.
- **Product shell still loads antd:** `/learn/today` still requests chunks `1549` and `7835`
  (231.8 KB transfer) because PR2 has not landed; PR1 only removes antd from the public
  layout and auth controls.
- **Seed-mocked browser run:** all `/api/v1/**` responses were Playwright seeds on a
  production build; real API/database, real auth session cookies, submission/login writes,
  and real outage network conditions were not exercised. Only bundled headless Chromium was
  driven (no Firefox/WebKit/Edge or real screen reader).
- **`/signup` keyboard/legal pages keyboard walk:** the scripted keyboard self-test targeted
  `/signin` and the outage Retry button; legal pages and `/signup` were checked for layout
  and no-overflow visually and in DOM, not walked control-by-control with keyboard.
- **`next start` warning:** the production build prints the usual Next.js start line; no build
  or runtime errors were observed in the server log during the evidence run.

## Heavy-slot hygiene

- All processes were launched hidden: npm scripts via PowerShell
  `Start-Process -WindowStyle Hidden -RedirectStandardOutput/Err -PassThru`; `next start`
  child via Node `spawn(..., { windowsHide: true })`; browser via
  `chromium.launch({ headless: true })`.
- Only own PIDs were killed (`browser-evidence.mjs` kills its server child on exit and closes
  the browser; heavy build/test PIDs waited on). Unrelated PuckAntd dev servers
  (PIDs 23496/14776) were left untouched.
- RAM sampled before heavy stages: **5.49 GB free before `npm ci`**, **5.01 GB free before
  the production build** (both >= 3.0 GB threshold). One production build only.
- After the evidence run, own server/browser PIDs were gone and ephemeral ports free; port
  3000 remains the pre-existing PuckAntd process 14776 (not ours).
- Not touched: `D:/temp/qa-desktop`, `D:/temp/opencode/build051`, owner Postgres port 47432,
  `D:/orca/workspaces/my-tutor-os/otter`.
