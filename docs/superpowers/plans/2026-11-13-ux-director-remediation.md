# UX Director Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the trust-breaking and friction findings from the 2026-11-13 UX Director review without changing the product's identity: `pop` stays `DEFAULT_THEME_ID`.

**Architecture:** Presentational and wiring fixes inside the existing shell and feature folders. One new design token (`shadow.field`) so Pop can flatten input chrome without touching other themes. No backend change is scheduled; anything that needs one is listed under "Decisions needed" and is not planned until answered.

**Tech Stack:** Next.js (app router, see `application/web/AGENTS.md` note on breaking changes), React, Tailwind token utilities, `@/shared/ui`, i18next (7 locales), Vitest, Playwright/agent-browser captures.

**Spec:** `.ui-audit-redesign/ux-director-2026-11-13/UX_DIRECTOR_REVIEW.md`

All paths below are relative to `application/web/` unless they start with `.` or `docs/`.

---

## Corrections to the review (read first)

Re-checking the findings against current code changed three of them. The review file is updated to match.

| Finding in review | Verdict | Why |
| --- | --- | --- |
| Signup should log the user in with `POST /auth/login` right after signup | **Withdrawn, would be a security regression** | `features/platform/identity/AuthPage.tsx:78` states the signup response "is the same for new and existing addresses". If the client then tried `/auth/login`, success vs 401 would reveal whether an address is registered. The plan fixes the friction without that leak (Task 2). |
| Global Agentic \| Classic toggle in `TopNav`; "Read in Classic" copy | **Withdrawn, stale** | `TopNav.tsx` has no mode switch. The words only exist in `features/tutor/LessonExperience.tsx` as the internal `lesson`/`tutor` modes. The old screenshots predate the current shell. |
| Auth errors are not announced; weekday chips lack full names | **Withdrawn** | `AuthPage.tsx:209` already uses `role="alert"`. `StepInput.tsx` already passes `weekdayName(day, lang, "long")` as the accessible name. |

---

## Before you start (governance)

- **Context Rail.** `AGENTS.md` says feature work freezes while the baseline is uncommitted, and one rail item maps to one candidate commit. A human decides whether this work is in scope for a release or needs its own item. Run `rail overview` and `rail next` for state. Do not run rail writes, approve, or switch packs on anyone's behalf.
- **Shared tree.** `git status -s` shows another workstream's uncommitted edits in `AppShell.tsx`, `AgentHomePage.tsx`, `HomeBriefing.tsx`, `antd-overrides.css`, locales and a deleted `QuickActions.tsx`. Never reset, stash, or commit them. Tasks that touch `AppShell.tsx` or `antd-overrides.css` (Tasks 1 and 6) must re-read the file immediately before editing and keep that workstream's hunks intact. Learner Home de-duplication is **not** scheduled for this reason (see Backlog).
- **Commits.** Do not commit or push unless the user asks. When asked: commit inside the `application` submodule first, then the root pointer.
- **Evidence.** Write captures to `.ui-audit-redesign/ux-director-2026-11-13/after/`. Never write into `.ui-audit/`.

## Global constraints

From `application/web/AGENTS.md`:

1. UI code imports from `@/shared/ui` only. Do not add importers of `@/shared/ui/antd`.
2. No raw hex/rgb, no `text-[NNpx]`, no `dark:`. Theme values live in `shared/design/themes/*.theme.json` and `shared/design/source/*.mjs`. Run `npm run tokens:build`, never edit `shared/design/generated/**`.
3. Every new or changed English string goes through `t()` and into all seven `locales/{en,zh,de,fr,pl,uk,vi}/app.json`. English values are the key text, so **editing an English sentence is a key rename in all seven files**. Run `npm run i18n:check`.
4. Real data only. Omit a field the data does not have. No fake counts.
5. Presentational migration only. Where a task changes behavior on purpose, the step says so and the decision is listed below.
6. Shell owns scrolling and the single `<main id="platform-main">`.
7. Navigation comes from compiled `ui/context`. Nothing in this plan adds a client-side nav row beyond what `IconRail` already derives from `nav.tabs`.

**Testing policy (lean-testing).** Reuse existing specs. Permanent tests are admitted only where this plan names a recurring failure. Everything else is verified live against the real app (`:3300`) and recorded.

**Per-task verification commands** (run in `application/web`, one heavy job at a time):

```bash
npm run typecheck
npx eslint <changed files>
npx vitest run <spec> --maxWorkers=2 --testTimeout=30000
npm run tokens:check
npm run architecture:check
npm run i18n:check
```

Before handoff: `npm run check:fast`. Restore `web/tsconfig.json` and `web/next-env.d.ts` if the dev server rewrote them.

## Review focus

The input classes most likely to break these fixes. Each is pinned to a step.

1. **Below 1024px, signed in, off the Learn tab** (`/discover`, `/account`, `/workspaces`): must still show navigation. Task 1, Step 6.
2. **Signed-out visitor on `/discover`**: exactly one `<main>` and one `#platform-main`. Task 1, Step 6.
3. **Signup with an address that already exists vs. a new one**: the UI and network traffic must be identical. Task 2, Step 1.
4. **Onboarding answer saved, then the learner edits it**: the edit must correct the stored fact, not create a second one. Task 3, Step 1.
5. **Quiz block deep link `#block-<id>`**: one element per id, and the practice button stays readable when disabled. Task 4.
6. **Disabled controls in every built-in theme**: flat, never lifted. Task 6, Step 5.

## Decisions needed (not scheduled until answered)

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | **True one-step signup.** **Decided 2026-11-13: backend change.** The current anti-enumeration design forces a second sign-in. The web work in Task 2 (email prefill) stays as the interim. The backend design is a separate item, see "Backend follow-up for D1" under Task 2. | Decided. |
| D2 | **Onboarding consent wording.** **Decided 2026-11-13: "Save and continue"** (Task 3). The click is the confirmation, so the fact is stored then. | Decided. |
| D3 | **Export your data.** The server needs the current password plus `EXPORT` (`mytutoros/platform/operations/README.md`). The UI could send `EXPORT` itself and ask only for the password. OAuth-only users have no password, which is a backend gap. | Send `EXPORT` from the UI only after you approve the behavior change. Report the OAuth gap to backend. |
| D4 | **`/settings` split-brain.** The page is the single-user shell: second sidebar, `/api/settings` returns 404, "not available on this deployment" banner. Which settings belong in the SaaS product? | Route Appearance, Language and Memory through the account menu and hide the rest. Needs an owner call on scope. |
| D5 | **Planner reachability.** `/learn/planner` is aliased to Today in `features/app-shell/nav.ts:70`. A new nav entry must come from compiled `ui/context` (rule 6), so it is a backend change. | Link Planner from Today's content instead. |
| D6 | **Release freeze / rail item** for this work (see Governance). | Human decision. |
| D7 | **`/course-packages` six-step UUID importer.** Automating upload, scan and import polling is a behavior change (rule 5). | Separate item with its own review. |

---

## Task 1: Navigation reachability below `lg` and a single `<main>`

**Findings covered:** `<1024px` nav dead zone (P0), nested `<main>` and duplicate `#platform-main` (P0), hard-coded `⌘K` hint.

**Root cause (verified in code).** `TopNav.tsx:66` renders the Learn/Marketplace tabs only for anonymous visitors. `IconRail.tsx:66` is `hidden … lg:flex` and is the only place a signed-in user gets Marketplace. Below `lg`, `AppShell.tsx:95` shows `SubNav`, but `hasSubNav` (`SubNav.tsx:21`) requires `activeTab === "learn"` and `SubNav` lists only `nav.learn`. So a signed-in user on a phone has no Marketplace link anywhere, and no navigation at all on `/discover`, `/account`, `/workspaces`.

Separately, `ProductAppShell.tsx:201` wraps content in `<main id="platform-main">` when `!signedIn || bare`. For a signed-out visitor on a public market route, `body` is already `<AppShell>` (`ProductAppShell.tsx:123-134`), whose own `<main id="platform-main">` is at `AppShell.tsx:100`. That gives a nested `<main>` and a duplicate id. `features/design/GalleryPage.tsx:169` and `features/settings/components/SettingsMain.tsx:67` add a `<main>` inside the shell's `<main>` as well.

**Files:**
- Modify: `features/app-shell/SubNav.tsx` (`hasSubNav`, item list)
- Modify: `features/product-shell/ProductAppShell.tsx:201`
- Modify: `features/design/GalleryPage.tsx:169`, `features/settings/components/SettingsMain.tsx:67`
- Modify: `features/app-shell/TopNavSearch.tsx` (the `⌘K` badge near line 113)
- Test: `tests/product-shell/nav.spec.tsx` (extend)
- Locales: only if a new string is added (Marketplace and Section navigation already exist)

**Interfaces:**
- Consumes: `ShellNav` from `features/app-shell/nav.ts` (`tabs`, `learn`, `activeTab`, `anonymous`), `activeTabFor(pathname)`.
- Produces: `hasSubNav(nav: ShellNav): boolean`, now true for any signed-in `nav` that has more than one destination (Learn sections plus the Marketplace tab), regardless of `activeTab`. Anonymous nav stays false.

- [ ] **Step 1: Write the failing test.** In `tests/product-shell/nav.spec.tsx`, for a signed-in `ShellNav` with several `learn` links and a marketplace tab, assert `hasSubNav(nav)` is true when `activeTab` is `"marketplace"` and `"account"`, and that `<SubNav>` renders a `Marketplace` link with `aria-current="page"` when the pathname is `/discover`. Assert `hasSubNav(anonymousNav())` is false. Run it and confirm it fails for the right reason.
- [ ] **Step 2: Make `SubNav` list Marketplace.** Build the item list as `nav.learn` followed by a Marketplace item when `nav.tabs` contains it. Use the `Store` icon, `t("Marketplace")`, the tab's `href`, and mark it active when `activeTabFor(pathname) === "marketplace"`. This mirrors what `IconRail.tsx:112-128` already does at `lg`. Reuse `ITEM_ACTIVE`/`ITEM_IDLE`. Change `hasSubNav` to `!nav.anonymous` and more than one item. Update the doc comments on both (they currently say only Learn has a section menu). `AppShell.tsx` needs no change because it already renders `SubNav` inside `lg:hidden`. Re-read `AppShell.tsx` before touching it anyway (shared tree).
- [ ] **Step 3: Remove the duplicate landmark.** In `ProductAppShell.tsx`, change the wrapper condition at line 201 so the extra `<main>` is used only when the body is not already an `AppShell`: `if (bare || (!signedIn && !publicMarket))`. For `publicMarket`, fall through to the `<div className="h-dvh">` branch. Change the inner `<main>` in `GalleryPage.tsx:169` and `SettingsMain.tsx:67` to `<div>` with the same classes. Check `app/handoff/page.tsx:53` too: if it renders inside the shell, make it a `<div>` as well.
- [ ] **Step 4: Platform-aware search hint.** Read `TopNavSearch.tsx` in full. Show `Ctrl K` on non-Apple platforms and `⌘K` on Apple ones. Decide the platform after mount so server and client markup match (no hydration mismatch). Keep the existing key handling (`⌘K`/`Ctrl+K` and `/`). Read where the search routes: if it only covers the public marketplace catalog, change the placeholder/aria-label to say so (copy only; new keys in all seven locales).
- [ ] **Step 5: Run the checks.** `npx vitest run tests/product-shell/nav.spec.tsx tests/product-shell/top-nav.spec.tsx --maxWorkers=2 --testTimeout=30000`, `npm run typecheck`, `npx eslint` on the changed files, `npm run i18n:check`.
- [ ] **Step 6: Live probe at `:3300`.** With the agent-browser pane, run `document.querySelectorAll('main').length` and `document.querySelectorAll('[id="platform-main"]').length` on signed-out `/discover`, `/design`, and signed-in `/settings/appearance` and `/handoff`. Expect `1` and `1`. Then at 390 and 1024 wide, signed in, open `/discover`, `/account`, `/workspaces`, `/learn/today` and confirm a navigation landmark with both a Learn destination and Marketplace is visible and reachable by keyboard. Save captures to `.ui-audit-redesign/ux-director-2026-11-13/after/task-1/`.

**Acceptance:** Marketplace is reachable from every signed-in page at every width. Exactly one `<main>` and one `#platform-main` on every route checked.

---

## Task 2: Signup handoff without leaking account existence, and account verification

**Findings covered:** Signup forces a second login (P0, fixed safely, see Corrections), `/account` shows "Unverified" with no way to act (P0), dev-only "mail sink" copy shown to users.

**Verified facts.** `POST /auth/signup` never signs in and answers identically for new and existing addresses (`AuthPage.tsx:78`). The "Check your email" screen at `AuthPage.tsx:152-166` links to `/signin`, so the learner retypes their email. `POST /auth/verification/request` exists (`mytutoros/platform/identity/router.py:334`) and `features/platform/identity/WorkspacePage.tsx:113` already offers "Request verification email". `features/learner-home/AccountPage.tsx:97-100` shows the `Unverified` badge with no action.

**Files:**
- Modify: `features/platform/identity/AuthPage.tsx` (lines 69-73 copy, 88 and 159-165 handoff)
- Create (only if needed): a tiny helper next to `AuthPage.tsx` for the one-time email handoff
- Modify: `features/learner-home/AccountPage.tsx:97-100`
- Modify: `features/platform/identity/WorkspacePage.tsx` (read lines 95-125 first; remove "mail sink" and "checked by the server" wording)
- Test: `tests/platform/signup-check-email.spec.tsx` (extend), `tests/learner-companion/account.spec.tsx` (extend)
- Locales: all seven for every changed sentence

**Interfaces:**
- Produces: a one-time, same-tab email handoff from the signup success screen to the sign-in form. It carries the email only, never the password. It is read once and cleared. It never goes in a URL.

- [ ] **Step 1: Write the failing enumeration guard.** In `tests/platform/signup-check-email.spec.tsx`, add a case: after a successful signup, the only network call is `POST /auth/signup`. Assert no call to `/auth/login` happens, for both a "new" and an "existing" response body. This is the one permanent test this task adds. Named failure: a future change that auto-logs in after signup would turn the signup form into an account-existence oracle. Existing checks do not cover it.
- [ ] **Step 2: Prefill the email.** On signup success, remember the entered email for one hand-off. When `/signin` mounts, prefill the email field from it and focus the password field. Make sure the prefill does not cause a hydration mismatch (apply it after mount). Add a spec assertion that the password field is empty and the email is filled after clicking "Sign in" on the check-email screen.
- [ ] **Step 3: Rewrite the copy that leaks dev plumbing.** At `AuthPage.tsx:69-73` remove "In local development, messages appear in the mail sink, not a real inbox." Keep the anti-enumeration wording ("If the account is eligible…"). Do the same cleanup on `WorkspacePage.tsx`. Rename the keys in all seven locales.
- [ ] **Step 4: Add the verification action to `/account`.** Next to the `Unverified` badge in `AccountPage.tsx`, add a "Request verification email" control that calls `POST /auth/verification/request` the way `WorkspacePage.tsx` does. Show a polite status on success and an alert on failure, disable while in flight, and hide it when `email_verified` is true. If sharing the call with `WorkspacePage`, place the shared function next to `platformFetch`, not in a feature-to-feature import.
- [ ] **Step 5: Extend `tests/learner-companion/account.spec.tsx`.** Unverified shows the control and posts once on click. Verified hides it.
- [ ] **Step 6: Run checks, then probe live.** Vitest on both specs, `npm run typecheck`, `npx eslint`, `npm run i18n:check`. Live: create a throwaway account on `:3300`, confirm the sign-in form opens with the email filled and password empty, confirm `/account` shows the control.

**Acceptance:** Signup traffic is identical for new and existing addresses. The sign-in form arrives prefilled. `/account` lets an unverified user request a link. No dev-only wording reaches a user.

**Backend follow-up for D1 (separate item, not part of the web tasks).** You asked for a backend change so signup does not end on a second login. Nothing here is built. Any design must keep signup from telling a stranger whether an address is registered, so it needs a security review (authentication, sessions, CSRF) and its own rail item before work starts. Two candidates to choose between:

1. **The verification link signs the user in.** Signup still answers identically. Opening the emailed link creates the session. To avoid login CSRF and session fixation, bind the link to the browser that started signup (for example with a nonce in a cookie set at signup) and consume the token once. Cost: the user must open their email before they are in.
2. **Immediate session with a documented trade-off.** Signup returns a session for a new address and a neutral result for an existing one. That reveals which addresses are registered, so it would need Turnstile on signup (already wired in `AuthPage.tsx:205`) and the existing `_enforce_limits` rate limits, plus an explicit accepted-risk record.

When the chosen design lands, delete the email-prefill handoff from Task 2 and update `tests/platform/signup-check-email.spec.tsx` to the new contract. The spec's no-`/auth/login` assertion stays only if option 1 is chosen.

---

## Task 3: Onboarding stops losing answers

**Findings covered:** Onboarding silent data loss (P0), duplicate skip controls.

**Verified facts.** Each typed answer produces a "Got it: …" `FactCard` (`OnboardingFlow.tsx:112-130`) that stores the fact only when the learner presses its separate Confirm button (`FactCard.tsx:47-64`). The next question appears immediately, so learners move on. In the live walk-through only step 1 reached `/account/memory`. The intro says "I only save what you confirm" (`OnboardingFlow.tsx:91-94`). `Finish` sends `pace` only if `confirmedPace` was set by a confirm (`OnboardingFlow.tsx:123-127, 172-179`).

**Design (see D2).** Keep consent, remove the second click. When personalization is on, the answer button reads "Save and continue", so the click is the explicit confirmation and the fact is stored then. If storing fails, show the error and stay on the question. The card that follows shows the saved fact with Edit (editing after saving already corrects the stored fact, `FactCard.tsx:66-86`). When personalization is off the button stays "Continue", and nothing is stored.

**Files:**
- Modify: `features/learner-home/onboarding/StepInput.tsx` (button label, async submit, busy/error state)
- Modify: `features/learner-home/onboarding/OnboardingFlow.tsx` (`record`, the fact item, `confirmedPace`)
- Modify: `features/learner-home/onboarding/FactCard.tsx` (accept an already-stored fact; start in the confirmed state)
- Test: `tests/learner-home/onboarding.spec.tsx` (update), `tests/learner-home/onboarding-model.spec.ts` (should stay green)
- Locales: "Save and continue", and any reworded intro line

**Interfaces:**
- `StepInput` `onSubmit` becomes `(answer: StepAnswer) => Promise<void>`. It disables the form while pending and shows a rejection message with `role="alert"`.
- `FactCard` gains an optional `settled?: { stored: MemoryFactView | null }`. When present the card starts in the confirmed state with the badge and the edit path, and no Confirm button. `stored` is `null` when personalization is off (the answer is recorded but no fact exists, so Edit only changes the displayed text). Check with `Grep` that `FactCard` has no other importers before changing its props.
- `OnboardingFlow.record(answer)` stores the fact (via `createFact`, already imported by `FactCard`) before appending the entry, and sets `confirmedPace` immediately for a pace answer.

- [ ] **Step 1: Update the spec first.** Cover: (a) answering every question and pressing Finish stores each answer that `factFor` turns into a fact, and sends pace and lead; (b) a failed save keeps the question on screen with an alert; (c) editing after saving calls the correct-fact path once and does not create a second fact; (d) personalization off stores nothing and still sends pace and lead. Named failure protected: answers silently discarded at Finish.
- [ ] **Step 2: Implement `StepInput` and `FactCard` changes.** Keep `inFlight` double-submit protection (a fast second click must not post twice).
- [ ] **Step 3: Make the two skips distinguishable.** "Skip this question" (`StepInput.tsx`) and "Skip for now" (`OnboardingFlow.tsx:200`, already in the footer) read as the same action but do different things. Rename the footer one to "Skip setup". Do not change what either does. Rename the key in seven locales.
- [ ] **Step 4: Update the intro bubble** so "I only save what you confirm" still holds: for example "I only save what you tell me to save." Rename the key in all seven locales.
- [ ] **Step 5: Run checks, then probe live.** Vitest, typecheck, eslint, i18n. Live: sign in with a new account, answer every question, press Finish, then open `/account/memory` and confirm every answer is listed with the right category.

**Acceptance:** Every answer a learner submits is either stored or visibly fails. Nothing is lost by moving on.

---

## Task 4: Lesson player, deep links and disabled practice button

**Findings covered:** Duplicate block ids (P0), disabled "Attempt limit reached" button forced to brand pink, reading wayfinding lost after a `#block` jump, grid pattern behind bare reading text.

**Verified facts.** For every quiz block, `LessonPlayer.tsx:215-222` renders `<section id="block-<id>">` around `<LessonPractice blockId>`, and `LessonPractice.tsx:51` renders `<div id="block-<id>">` inside it. That is two elements with the same id per quiz. `LessonPractice.tsx:92` forces `backgroundColor` and `borderColor` to `var(--color-brand)` with an inline `style`, even when the button is `disabled` (`:85`), which overrides the themed disabled look.

**Files:**
- Modify: `features/player/LessonPractice.tsx:51, 92`
- Modify: `features/player/LessonPlayer.tsx` (header region and the block column; read it from the top first)
- Check: `features/tutor/LessonThread.tsx:86, 100, 117` and any other `LessonPractice` caller
- Test: `tests/learner-player/player.spec.tsx` (extend)

- [ ] **Step 1: Find every caller.** `Grep` for `LessonPractice` and `block-${`. The caller that wraps it owns the anchor; `LessonPractice` should not.
- [ ] **Step 2: Write the failing check.** In `player.spec.tsx`, render a lesson with a quiz block and assert `document.querySelectorAll('[id="block-<id>"]').length === 1`. Named failure: invalid duplicate ids break fragment navigation and assistive tech.
- [ ] **Step 3: Fix the id.** Remove the id from `LessonPractice.tsx:51` (change the wrapper to a plain `<div>`), unless Step 1 shows a caller that relies on it, in which case remove the id from that caller instead. One id per block.
- [ ] **Step 4: Remove the inline brand override** at `LessonPractice.tsx:92`. Confirm the enabled primary button still looks right in every theme. If it only looked right because of the override, fix it through the Button variant, not an inline style.
- [ ] **Step 5: Keep orientation when a block is deep-linked.** Read `LessonPlayer.tsx` from the top. Keep the course and lesson title and the progress count in a sticky header inside the `<main>` scroller (`top-0`, token surface), so jumping to `#block-<id>` does not leave the learner without context. Put the reading column on a `bg-card` sheet (token border and radius, as the quiz section at line 219 already does) so Pop's grid pattern does not run behind body text. Use existing tokens and utilities only.
- [ ] **Step 6: Run checks, then probe live.** Vitest on `player.spec.tsx` and `tutor-dock.spec.tsx`, typecheck, eslint. Live at 1440 and 390: open `/learn/.../lessons/...#block-<quiz id>`, confirm the sticky header shows, the id count is 1, and the exhausted practice button is flat and readable. Capture before and after.

**Acceptance:** Unique ids, themed disabled button, a visible lesson title and progress after any hash jump, and no pattern behind reading text.

---

## Task 5: Progress honesty and planner labels

**Findings covered:** Fake "Certificates earned" (P0, violates rule 4), topic mastery with no course context, heading skip and missing calls to action on Progress, unlabeled planner priority.

**Verified facts.** `features/learning-path/ProgressPage.tsx:141-146` shows a "Certificates earned" tile whose value is `completedCourses`, the same number as the tile above it. Certificates do not exist in the MVP (`PROJECT_CHARTER`). Priority appears as plain "Priority" at `features/learning-path/PlannerPage.tsx:591` and as "Priority (1 highest)" at `features/platform/planner/PlannerPages.tsx:123` (and plain "Priority" at `:169`).

**Files:**
- Modify: `features/learning-path/ProgressPage.tsx`
- Modify: `features/learning-path/PlannerPage.tsx:591`, `features/platform/planner/PlannerPages.tsx:123, 169`
- Test: `tests/learner-path/progress.spec.tsx`, `tests/learner-path/planner.spec.tsx` (update)

- [ ] **Step 1: Decide the replacement from real data.** Open the enrollment contract in `shared/contracts`. If it carries a completed-lesson count, replace the tile with "Lessons completed" and that sum. If it does not, delete the tile and reflow the stat grid to three columns. Do not invent a value.
- [ ] **Step 2: Update `progress.spec.tsx`** so it asserts the tile no longer says "Certificates" and shows the real value or is absent.
- [ ] **Step 3: Read `ProgressPage.tsx:170-326`.** Fix the `h1`→`h3` skip (use `h2`), show the course name beside each topic mastery row when the data has it (omit when it does not), and add a "Browse courses" action to the empty state. All new strings in seven locales.
- [ ] **Step 4: Make priority self-explanatory.** Find which form `/learn/planner` actually renders, then use one label everywhere: "Priority (1 highest)". Rename keys in seven locales.
- [ ] **Step 5: Run checks, then probe live.** Vitest on both learner-path specs, typecheck, eslint, i18n. Live: `/learn/progress` as the demo user and as a user with no enrollments.

**Acceptance:** No stat describes something the product does not do. Every priority control says what 1 means.

---

## Task 6: Pop discipline (keep Pop as default)

**Findings covered:** Inputs and buttons carry identical ink border and 3px hard shadow, so nothing tells you what is clickable. Disabled controls keep their lift. Quiet utility actions shout. The brand logo does not match Pop's palette.

**Verified facts.** `shared/ui/control-chrome.css:15` gives `.mt-btn` and `.mt-field` the same `box-shadow: var(--shadow-control)`. `shared/ui/antd-overrides.css:27` does it for `.ant-btn` and `:61` for the input family. Hover and active exclude `:disabled` (`control-chrome.css:21`, `antd-overrides.css:38`), but the resting shadow is not excluded, so disabled controls keep the hard shadow.

**Files:**
- Modify: `shared/design/themes/pop.theme.json` and the emitters in `shared/design/source/*.mjs` (add the token; read how `shadow.control` is declared first and follow it exactly)
- Run: `npm run tokens:build` (never hand-edit `shared/design/generated/**`)
- Modify: `shared/ui/control-chrome.css`, `shared/ui/antd-overrides.css` (re-read both immediately before editing, the other workstream has uncommitted changes in `antd-overrides.css`)
- Check: `shared/ui/BrandLogo.tsx`
- Test: existing vitest specs `tests/design/*.spec.*` and `tests/shared-antd/antd-theme.spec.ts`; existing node-runner tests `tests/design-token-parity.test.ts` and `tests/theme-mytutor.test.ts` (files named `*.test.ts` run under `npm run test:node`, not vitest)

- [ ] **Step 1: Add the `shadow.field` token.** Pop sets it to `none`. Every other built-in theme sets it equal to its own `shadow.control`, so their rendering does not change. Run `npm run tokens:build`, then `npm run tokens:check`.
- [ ] **Step 2: Point fields at it.** In both CSS files, the resting `box-shadow` of `.mt-field` and the antd input, input-number, select and affix-wrapper selectors becomes `var(--shadow-field)`. Hover and focus keep their current shadows, so Pop fields stay flat until you interact.
- [ ] **Step 3: Flatten disabled controls in every theme.** Add `box-shadow: none` for `:disabled`, `[aria-disabled="true"]`, `.ant-btn[disabled]`, `.ant-input-disabled`, `.ant-input-affix-wrapper-disabled`, `.ant-select-disabled` and `.ant-input-number-disabled`.
- [ ] **Step 4: Quiet utility buttons.** Check whether `variant="ghost"` is already flat in Pop. If it is, switch low-emphasis utility actions (for example History, New chat, "Skip for now") to it. If it is not, fix `ghost` once in the shared Button, not per page.
- [ ] **Step 5: Run the design checks.** `npm run tokens:check`, then `npx vitest run tests/design tests/shared-antd --maxWorkers=2 --testTimeout=30000`, then `npm run test:node` (it compiles and runs the whole node suite, including the two token and theme tests, so run it alone). Capture sign-in, `/learn/courses`, and a lesson with a disabled practice button in every theme under `shared/design/themes/` at 1440, 1024 and 390 into `after/task-6/`. Confirm only Pop changed for fields and that every theme's disabled controls are flat.
- [ ] **Step 6: Brand logo.** Read `shared/ui/BrandLogo.tsx`. If it loads fixed `color-*.svg` files regardless of theme, add a Pop colorway through the same asset mechanism. If the asset needs designing, record that as a follow-up instead of improvising an SVG here.

**Acceptance:** In Pop, fields are flat at rest and lift on hover and focus, buttons keep the signature shadow, disabled controls are flat. All other themes render exactly as before except disabled controls.

---

## Task 7: Course Studio settings tab: license, grants, duplicate heading

**Findings covered:** Raw "License identifier" text box, "No grants yet." copy, duplicate "Release history" headings.

**Verified facts.** `features/studio/tabs/SettingsTab.tsx:132` is a free-text `License identifier` field. `:250` renders "No grants yet." `:166` has a `Section title="Release history"` and `features/studio/releases/ReleaseHistory.tsx:51` renders another `h3` with the same text inside it.

**Files:**
- Modify: `features/studio/tabs/SettingsTab.tsx`, `features/studio/releases/ReleaseHistory.tsx`
- Test: `tests/studio/*` (extend the nearest existing spec, or none if no spec covers the tab)

- [ ] **Step 1: Read what the backend accepts.** Find where the license value is validated or stored. If any string is allowed, a picker with a custom option is safe. If the backend validates a fixed set, use exactly that set.
- [ ] **Step 2: Replace the text box with a select** of common licenses (for example CC BY 4.0, CC BY-SA 4.0, CC BY-NC 4.0, CC0 1.0, All rights reserved) plus "Other…" revealing the existing text field. The stored value stays the same string it is today. Import from `@/shared/ui`; if there is no `Select` there, add one the way `web/AGENTS.md` rule 1 describes.
- [ ] **Step 3: Copy and structure.** Change "No grants yet." to "Not shared with anyone yet." and remove the duplicated heading (keep the section title, drop the inner `h3`, or the reverse, but only one). Rename keys in seven locales.
- [ ] **Step 4: Run checks, then probe live.** Typecheck, eslint, i18n, any studio spec. Live: open a course's Settings tab, change the license, reload, confirm it persisted.

**Acceptance:** Authors pick a license from a list. The tab has one "Release history" heading. Empty states read like sentences.

---

## Task 8: Cross-theme, cross-width verification

- [ ] **Step 1:** `npm run check:fast` in `application/web`. Paste the real output into the handoff. A red run blocks the handoff.
- [ ] **Step 2:** On a `:3300` origin, capture every route touched by Tasks 1 to 7 at 1440, 1024 and 390 for `pop` (default, light and dark), plus each other built-in theme (`shared/design/themes/*.theme.json`). Hide `nextjs-portal`. Save to `.ui-audit-redesign/ux-director-2026-11-13/after/`.
- [ ] **Step 3:** Update `UX_DIRECTOR_REVIEW.md` with a "Status after remediation" table (fixed, deferred, withdrawn) that links each item to its capture.
- [ ] **Step 4:** Report honestly: commands run with real exit codes, which checks were not run, and which findings remain in the Backlog.

---

## Backlog (verified in the browser, not yet in code; confirm each in code before touching)

| Item | Note |
| --- | --- |
| Learner Home shows the same next lesson up to four times | The other workstream has uncommitted edits in `AgentHomePage.tsx`, `HomeBriefing.tsx`, and a deleted `QuickActions.tsx`. Re-review after they land. |
| Studio chrome (five stacked bars, a "..." menu that repeats actions, duplicate Undo/Redo, mismatched Publish disabled state) | Needs a design pass, not a quick fix. |
| Create course dialog (one-option radio group, background not inert) | Check the shared dialog first. |
| 390px chip clipping on Home | After the Home workstream lands. |
| Bootstrap blank state and auto-retry on a failed `ui/context` | Read `CheckingSession` first. |
| `/notifications` "Unread 0" copy, `/discover` bare empty state, `/design` heading levels | Small copy and structure fixes. |
| Flashcard presentation | P2 polish. |
| D3, D4, D5, D7 above | Wait for decisions. |
