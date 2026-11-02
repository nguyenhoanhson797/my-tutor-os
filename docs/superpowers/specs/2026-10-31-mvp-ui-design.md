# MVP UI design: MyTutorOS

Date: 2026-10-31
Status: draft. Pending owner approval. No web code changes until approved.

## Intent

The MVP screens must look like the approved visual direction, not the upstream DeepTutor interface. The reference images are in `assets/mockups/`. The blueprint says to use them as visual direction, not as production specs (`README.md` item 6, `docs/02_INFORMATION_ARCHITECTURE_UX.md`).

Brand for the MVP: **MyTutorOS**. The mockups show the placeholder name LumaLearn. Replace the name in all UI text and assets.

## Scope

Three mockups, as chosen by the owner:

1. Learner dashboard (`01-learner-dashboard.png`) becomes the signed-in home.
2. Course lesson editor (`02-course-lesson-editor.png`) becomes the creator's course builder.
3. Course marketplace (`03-course-marketplace.png`) becomes the Discover screen.

Sign-in and sign-up are not in the mockups. They use the same visual system.

## Conflict to resolve: marketplace and public listing

The owner chose the marketplace. An earlier decision deferred public catalog listing until moderation is verified. A marketplace with no public courses is empty.

Proposed resolution, for owner approval:

- The Discover screen is built to the mockup layout.
- It lists only courses the viewer can access: courses shared with them, or courses they are enrolled in.
- Public listing stays off, behind the existing catalog flag, until moderation is verified.
- The "Curated by MyTutorOS" and "Top organizations" panels stay hidden until they have real data.

## Visual system

Taken from `docs/02_INFORMATION_ARCHITECTURE_UX.md`:

- Clean light theme.
- Deep navy text.
- Pale blue surfaces.
- Teal and blue actions.
- Restrained shadows.
- Clear information density.

Apply it to product pages only (`app/(platform)` and `features/platform`). Upstream pages keep the DeepTutor theme, so they are not affected.

Rules:

- Do not copy synthetic content from the mockups (course names, learner names, figures). Use real data or empty states.
- Do not show a feature the MVP does not have. Hide it, or show a clear empty state.

## Screen mapping

### Learner home (replaces `01-learner-dashboard.png`)

| Mockup element | MVP treatment | Data source |
| --- | --- | --- |
| Left navigation: Learn, Discover, My Courses, Learning Path, Planner, Progress | Keep Learn, Discover, My Courses, Planner, Progress. Hide Learning Path and AI Companion. | Existing product routes |
| Greeting and date | Keep. Use the account's display name. | Identity |
| Your learning today | Keep. Show today's planned items. Empty state if none. | Planner module |
| Continue learning | Keep. Show the most recent enrolled course with progress. | Learning module |
| Learning streak | Hide until streak data exists. | Not in MVP |
| Knowledge snapshot | Hide until mastery data is reliable. | Not in MVP |
| Recommended for you | Replace with courses shared with the learner. No public recommendations. | Sharing module |
| Learning Agent panel | Hide. AI is disabled in the MVP. | Not in MVP |
| Your goals | Keep. Goals from the planner module. | Planner module |

### Lesson builder (replaces `02-course-lesson-editor.png`)

| Mockup element | MVP treatment | Data source |
| --- | --- | --- |
| Top navigation | Keep Home, Courses, Discover, Create. Drop Library. | Existing routes |
| Course outline tree (modules, lessons, assessments) | Keep. Module and lesson order from the courses module. | Courses module |
| Block toolbar and canvas | Keep. Block types are the typed renderer's types: heading, rich text, callout, image, file embed, video, code, diagram, quiz (single choice, multiple choice, true or false, fill in the blank), flashcards, reflection. | Lesson schema |
| Properties panel (title, minutes, difficulty, objectives, prerequisites) | Keep. | Courses module |
| Content blocks list | Keep. Only the block types above. | Lesson schema |
| AI Assist | Hide. AI is disabled. | Not in MVP |
| Preview, Save, Publish | Keep. Publish requires a verified account. | Courses module, verification gate |

### Discover (replaces `03-course-marketplace.png`)

| Mockup element | MVP treatment | Data source |
| --- | --- | --- |
| Featured course banner | Show the most recently shared course, if any. Otherwise hide. | Sharing module |
| Topic, level, duration, price, rating filters | Keep topic and level. Hide price and rating until they have data. | Course metadata |
| Course card grid | Keep. Show only courses the viewer can access. | Sharing module |
| Enroll, Start learning | Keep. Enrolled courses show Start learning. | Learning module |
| Curated panel and Top organizations | Hide until they have real data. | Not in MVP |
| Create and share your own courses | Keep. Links to the course builder. | Courses module |

### Sign-in and sign-up

Same visual system: centered card, MyTutorOS wordmark, email and password, Google button, Turnstile widget when enabled. Error copy stays as built.

## Process

1. Owner approves this spec, including the marketplace resolution.
2. The implementation plan lists the screens, components, and tests, with real data sources.
3. The web workstream builds the screens. Each screen is compared against its mockup in a screenshot.
4. A reviewer confirms that no synthetic mockup content appears, and that hidden features stay hidden.

## Open for the plan

- Exact theme tokens (navy, pale blue, teal, blue, shadow values) taken from the mockups.
- Whether the theme is applied through a product-only layout or a scoped stylesheet.
- Empty states for each screen.
