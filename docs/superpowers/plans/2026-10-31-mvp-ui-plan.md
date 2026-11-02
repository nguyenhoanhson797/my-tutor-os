# MVP UI Implementation Plan (MyTutorOS)

> **For agentic workers:** Work the tasks in order. Steps use checkbox (`- [ ]`) syntax for tracking. Do not run git commit, git push, or any git write. Do not edit upstream DeepTutor pages or their modules.

**Goal:** Rebuild the MVP product screens to match the approved mockups, under the MyTutorOS name.

**Architecture:** Product pages only (`app/(platform)` and `features/platform`) get a scoped theme and a new shell. Upstream pages keep the DeepTutor theme and are not affected. Screens read real product data through `/api/v1` only. Features without data are hidden or show an empty state.

**Tech Stack:** Next.js 16.4.1, React 19, the existing product client (`features/platform/api.ts`), Vitest (`test:node` and `test:unit`), Playwright for screenshots.

**Spec:** `docs/superpowers/specs/2026-10-31-mvp-ui-design.md` (approved by the owner). Read it with this plan.

## Global Constraints

- Brand name in product UI text: **MyTutorOS**. The placeholder LumaLearn must not appear in product UI.
- Visual system: clean light theme, deep navy text, pale blue surfaces, teal and blue actions, restrained shadows.
- No synthetic content from the mockups (no mockup course names, learner names, figures, or prices).
- Hidden in MVP: AI Companion, AI Assist, Learning Path, Learning streak, Knowledge snapshot, public recommendations, public curated and organizations panels, price and rating filters.
- Public catalog listing stays off. Discover shows only courses the viewer can access.
- Product pages call `/api/v1/*` only. The product-only checks in `tests/product-upstream-calls.test.ts` must keep passing.
- Lint: zero errors. Warnings are tolerated.
- Commits: none.

## Review Focus

1. A learner with no enrolled or shared courses sees a usable empty state on home and Discover, not a broken layout.
2. A viewer who is not enrolled and has no share cannot see a course in Discover or open its builder.
3. A creator with an unverified email cannot publish from the builder, and sees the reason.
4. Narrow screens (under 900 px) keep the course outline and properties reachable.
5. Text overflow in long course titles does not break the card grid or the builder header.

Each line has a test in the owning task.

---

### Task U1: Theme tokens and product shell

**Files:**
- Create: `application/web/features/platform/shell/theme.css` (scoped under `.mt-product`)
- Create or modify: `application/web/features/platform/shell/ProductShell.tsx` (left navigation, top bar with search, notification bell, account menu)
- Modify: `application/web/app/(platform)/layout.tsx` to apply the product shell and the `.mt-product` class
- Test: `application/web/tests/platform/shell.spec.tsx`

**Interfaces:**
- Produces: `ProductShell({ children, activeRoute })`. Navigation items from `features/platform/shell/routes.ts`: Learn (`/learn`), Discover (`/explore`), My Courses (`/create`), Planner (`/goals`), Progress (`/plans`). Hidden items are not in the list.
- Theme tokens as CSS custom properties under `.mt-product`: `--mt-navy`, `--mt-surface`, `--mt-accent-teal`, `--mt-accent-blue`, `--mt-shadow`. Take the exact values from the mockups.

- [ ] **Step 1: Write failing tests**
  - The shell renders only the five navigation items above, and none of the hidden items.
  - The wordmark text is "MyTutorOS".
  - The product layout adds the `.mt-product` class, and upstream layouts do not.
- [ ] **Step 2: Run the tests and record the failures.**
- [ ] **Step 3: Implement the theme and shell.**
- [ ] **Step 4: Run the tests and confirm they pass.** Record exit codes.

### Task U2: Brand text

**Files:** product UI text in `app/(platform)/**` and `features/platform/**`. Page titles set through metadata in those routes.

- [ ] **Step 1: Write a failing test** that scans product UI source for "LumaLearn" and "DeepTutor" in user-visible strings, and expects none (allow-list the product-only switch names and code identifiers).
- [ ] **Step 2: Run, record the failure.**
- [ ] **Step 3: Replace the user-visible name with "MyTutorOS".**
- [ ] **Step 4: Run, confirm pass.**

### Task U3: Sign-in and sign-up

**Files:** `features/platform/identity/AuthPage.tsx`, `VerifyEmailPage.tsx`, and their tests.

- [ ] **Step 1: Restyle** the existing sign-in and sign-up pages with the theme. Keep behavior and error copy unchanged.
- [ ] **Step 2: Run the existing auth tests** (`tests/platform/auth.spec.tsx`). They must pass without edits to assertions.

### Task U4: Learner home (mockup 01)

**Files:** `features/platform/learner/LearnerWorkspace.tsx` and new section components under `features/platform/learner/home/`. Tests under `tests/platform/learner-home.spec.tsx`.

**Interfaces:**
- Consumes the planner module (today's items, goals) and learning module (enrolled courses with progress) through `features/platform/api.ts`. Confirm the exact endpoints in the code before use. Do not invent endpoints.
- Sections: greeting with display name and date; "Your learning today" (planner items, empty state if none); "Continue learning" (most recent enrolled course with progress, empty state if none); "Your goals" (planner goals, empty state if none); "Shared with you" (replaces "Recommended for you", shared courses only, empty state if none).

- [ ] **Step 1: Write failing tests**
  - With no data, each section shows its empty state, and the page still renders.
  - Learning Path, Learning streak, Knowledge snapshot, and AI companion are not rendered.
  - "Shared with you" lists only courses the API returns. It does not show any public or mock course.
- [ ] **Step 2: Run, record the failure.**
- [ ] **Step 3: Implement the home sections.**
- [ ] **Step 4: Run, confirm pass.**

### Task U5: Lesson builder (mockup 02)

**Files:** `features/platform/creator/CourseEditor.tsx` and new components under `features/platform/creator/builder/`. Tests under `tests/platform/course-builder.spec.tsx`.

**Interfaces:**
- Course outline: modules and lessons from the courses module, with add module and add lesson.
- Block toolbar and canvas: block types are exactly the typed renderer's types: heading, rich_text, callout, image, file_embed, video, code, diagram, quiz.single_choice, quiz.multiple_choice, quiz.true_false, quiz.fill_blank, flashcards, reflection. Use the same names as the lesson schema.
- Properties panel: title, estimated minutes, difficulty, learning objectives, prerequisites.
- Header actions: Preview, Save, Publish. Publish is disabled with a reason when the account is not verified.
- Hidden: AI Assist.

- [ ] **Step 1: Write failing tests**
  - Outline renders modules and lessons from the API, and an empty state for a new course.
  - The block list contains only the block types above.
  - Publish is disabled with the verification reason for an unverified account.
  - AI Assist is not rendered.
- [ ] **Step 2: Run, record the failure.**
- [ ] **Step 3: Implement the builder layout.**
- [ ] **Step 4: Run, confirm pass.**

### Task U6: Discover (mockup 03)

**Files:** the Discover route (`app/(platform)/explore/**`) and new components under `features/platform/explore/`. Tests under `tests/platform/discover.spec.tsx`.

**Interfaces:**
- Data: courses the viewer can access, from the sharing and learning modules. No public catalog request.
- Filters: topic and level only. Price and rating are hidden.
- Cards: title, creator name, module count, and an Enroll or Start learning action.
- Featured banner: the most recently shared course, hidden if none.
- Hidden: curated panel, top organizations panel.

- [ ] **Step 1: Write failing tests**
  - Only the courses the API returns are shown.
  - With no courses, an empty state with a link to create one.
  - A long title truncates without breaking the grid.
  - Price and rating filters are not rendered.
- [ ] **Step 2: Run, record the failure.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, confirm pass.**

### Task U7: Responsive layout

**Files:** the three screens and the shell.

- [ ] **Step 1: Write a failing test** that the builder keeps the outline and properties reachable below 900 px (for example by collapsing into tabs).
- [ ] **Step 2: Implement the collapse.**
- [ ] **Step 3: Run, confirm pass.**

### Task U8: Screenshot review

**Files:** Create `docs/implementation/UI_REVIEW.md`. Screenshots under `runtime/logs/ui-review/`, not committed.

- [ ] **Step 1: Capture** the sign-in, learner home, builder, and Discover screens at 1440 px width, using the local production stack (`https://localhost`), with empty data and with seeded synthetic data.
- [ ] **Step 2: Compare** each against its mockup in a short table: what matches, what differs, and why. Record any difference that is intentional under the hidden-feature rules.
- [ ] **Step 3: Report** the table to the orchestrator.

### Task U9: Gates

- [ ] `npm run lint` (0 errors), `npm run typecheck`, `npm run test:node`, `npm run test:unit`, `DEEPTUTOR_PRODUCT_ONLY=true npm run build`. Record exit codes and counts.
- [ ] `tests/product-upstream-calls.test.ts` still passes.

---

## Reporting

After each task, report to the orchestrator in one line: task, tests run, exit codes, and any blocker. If a required data endpoint does not exist, stop on that screen and report the endpoint you need. Do not invent one.
