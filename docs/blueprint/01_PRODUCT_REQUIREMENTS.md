# Product Requirements Document (PRD)

## 1. Product surfaces

### Learn
- Home dashboard with today's plan, continue-learning card, course progress, streak (optional), and agent insight.
- My Courses and saved courses.
- Course overview, learning path, module list, lesson reader.
- Daily planner and revision queue.
- Assessments and learning evidence.
- Personal learning profile and privacy controls.

### Create
- Course workspace and outline tree.
- Module and lesson management.
- Block insertion, drag/reorder, inline editing, block settings.
- Asset upload and document attachment.
- AI generation from objectives/files/URL text (only where content rights permit).
- Validation, draft/preview/publish, versions, package export.

### Explore
- Course discovery and category pages.
- Search by skill/topic/level/format/duration/language.
- Course details with sample lesson and creator information.
- Save, enroll, purchase (later), report, review.
- Public creator and organization pages.

### Admin / organization
- Tenant and membership management.
- Roles and invitation links.
- Private library and assigned learning programs.
- Usage, content moderation, audit trail, billing plan.

## 2. Core user journeys

### Journey A — Learn from a ready-made course
1. Register and complete a short onboarding profile.
2. Browse recommended courses or search.
3. Inspect course objectives, syllabus, sample lesson, creator, license, and format.
4. Enroll or add to private library.
5. Open the first lesson immediately.
6. Complete content blocks and a quiz.
7. Progress is saved and daily plan is updated.
8. Ask the agent for help only when useful.

### Journey B — Create a private course
1. Create a course manually or ask AI to draft an outline.
2. Add modules and lessons.
3. Edit blocks manually and validate content.
4. Preview as a learner.
5. Publish to private, group, or organization scope.
6. Invite learners or assign the course.
7. Learners get independent progress records.

### Journey C — AI-assisted authoring
1. Creator chooses a target audience, prerequisites, objectives, desired depth, and lesson count.
2. Creator uploads or selects permitted source material.
3. Agent proposes course/module/lesson outline with source references.
4. Creator accepts or edits the outline.
5. Agent generates draft blocks asynchronously.
6. Each block passes schema, link, asset, and policy validation.
7. Creator reviews, edits, regenerates selected blocks, then publishes.

### Journey D — Adaptive learning
1. User declares a goal and availability.
2. Agent analyzes profile, selected courses, prior evidence, and optionally a diagnostic assessment.
3. Agent proposes a path and schedule with rationale and estimated commitment.
4. User accepts or edits it.
5. Events from lesson/quiz/activity update mastery evidence.
6. Planner recommends a revision or schedule change when evidence justifies it.
7. The user sees the reason and can accept, reject, or snooze.

### Journey E — Export/import
1. Owner exports a specific immutable course release.
2. Package contains course data, licensed assets, component requirements, and manifest.
3. Recipient imports into a private draft.
4. Importer reviews missing/unsupported blocks, license, and attribution.
5. Imported course becomes independently owned by the importer only where the license allows; otherwise it remains a linked reference or non-editable copy.

## 3. Functional requirements

### Course management
- Create/edit/archive courses.
- Maintain modules, lessons, objectives, prerequisites, estimated time, language, difficulty, tags, and source/license metadata.
- Reorder modules/lessons with stable IDs.
- Support draft, review, published, archived states.
- Publishing creates an immutable release snapshot.
- A release may be enrolled in or referenced independently of later drafts.

### Lesson authoring and rendering
- Typed block registry with versioned schemas.
- Manual authoring must work without model configuration.
- Keyboard-accessible editing and reordering.
- Autosave drafts with conflict handling.
- Preview uses the same renderer as learners.
- Published lesson rendering must not trigger LLM calls.
- Block-level validation and meaningful errors.
- Media files use signed/authorized asset access.

### Assessment
- Objective question types graded deterministically.
- Open-ended assignment can be human-graded or optionally AI-assisted; AI feedback must be labelled and reviewable.
- Assessment attempts are immutable records.
- Retake policy and feedback visibility are configurable.
- Mastery is derived from multiple evidence events, not from one quiz score alone.

### Learning progress
- Track lesson started/completed, block completion, attempts, score, time-on-task as approximate telemetry, notes, and bookmarks.
- Support resume position per lesson.
- Keep progress independent from the course release content.
- Handle course version upgrade as an explicit learner action or clear organization policy.

### Personal agent
- Maintain structured profile, goals, learning preferences, evidence, and memory references.
- Provide context-aware explain/help on a lesson or selected block.
- Recommend courses/lessons and build learning paths.
- Create/revise daily schedules.
- Diagnose weak topics from assessment evidence.
- Summarize progress and give reasons/citations to course evidence.
- Respect data permissions and user memory controls.

### Marketplace and sharing
- Visibility scopes: private, invited users, group, organization, unlisted, public listing.
- Sharing permissions distinct from content ownership.
- Public listing supports metadata and preview, not learner records.
- Course package import/export.
- Creator reporting and moderation workflow before public scale.

### SaaS
- Self-service sign-up, email verification, account recovery.
- Optional OAuth sign-in.
- Platform-managed LLM access for non-technical users; BYOK may be an advanced option.
- Usage and rate limits with user-visible quota.
- Data export and deletion controls.
- Admin support and audit actions.

## 4. Non-functional requirements

| Area | Requirement |
|---|---|
| Availability | Core reading path degrades gracefully if agent/model provider fails |
| Performance | Lesson shell and first content render should be fast; define target p95 after baseline measurement |
| Consistency | Published releases immutable; progress writes idempotent |
| Security | Tenant-aware authorization at API/service/data layers |
| Privacy | Minimize profile data; memory can be inspected, corrected, exported, deleted |
| Accessibility | Keyboard and screen-reader support for reader/editor; accessible quiz semantics |
| Portability | Versioned package, stable IDs, explicit unsupported-block report |
| Observability | Correlation IDs, structured logs, queue health, model usage and cost traces |
| Maintainability | Typed contracts, schema migrations, component versioning, tests on critical paths |

## 5. MVP acceptance criteria

- A new user can sign up, create a course, add a module/lesson, create text/callout/image/quiz/flashcard/code blocks, preview, and publish.
- A second user can access a shared course only with the granted permission.
- An enrolled learner can open the course while all LLM providers are disabled.
- Objective quiz answers are graded without a model call.
- Lesson and course progress persist across logout/login.
- A course export can be imported into another account and produces a draft with assets and attribution intact.
- A master agent can recommend a next lesson based on goal + history and explain the evidence.
- Automated cross-tenant authorization tests pass.
