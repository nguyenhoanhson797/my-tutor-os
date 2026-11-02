# Learning Measurement Design (MyTutorOS MVP)

Date: 2026-11-01. Status: draft for owner approval.
Related: `docs/superpowers/specs/2026-11-01-mytutoros-ui-rebuild-design.md`, `docs/superpowers/plans/2026-11-01-mytutoros-ui-rebuild-plan.md`.

Purpose: answer one question for the MVP: do learners learn what they came for? Four signals, no third-party analytics, no personal data in logs. Store only what these metrics need.

## 1. Existing rules this design builds on

- `PROJECT_CHARTER.md` section 7: weekly active learners = unique learners with a meaningful learning event in 7 days; course completion = completions over enrollments, by course and cohort. Numeric targets wait for a pilot baseline.
- `docs/01_PRODUCT_REQUIREMENTS.md` section 3 and `docs/03_COURSE_AND_LESSON_MODEL.md` section 6: opening a lesson is not mastery. Time-on-task stays approximate telemetry.
- `docs/05_PERSONAL_LEARNING_AGENT.md` section 4 and `docs/implementation/CONTRACTS.md`: private notes and reflections never enter shared analytics or creator views.
- `docs/06_MARKETPLACE_AND_SHARING.md` section 2: admin analytics are aggregated and policy-governed.
- `docs/09_SECURITY_PRIVACY_AND_COMPLIANCE.md` section 5: notice before learning analytics; no model training on learner data.
- Existing events and tables: outbox events `learning.attempt_submitted.v1` and `learning.progress_updated.v1` (`application/deeptutor/platform/learning/service.py`); `platform_learning_enrollments`, `platform_learning_progress`, `platform_learning_attempts` (immutable); protected answers in `platform_release_answers`.
- The lesson-level pretest/post-test option in `docs/03` section 4 is not used. Measurement uses one course-level check.

## 2. Shared definitions

- **Meaningful event (ME):** a block newly completed, or a graded attempt submitted. Opening, resuming or saving a note is not an ME. Same rule as the T5.1 streak.
- **Activity log:** `platform_learning_activity(id, tenant_id, learner_id, enrollment_id, kind, occurred_at)`. One row per ME, written by a consumer of the two outbox events (table created by T5.1). Rows older than 120 days are deleted nightly.
- **Week:** ISO week in the learner's profile time zone, as in T5.1.
- **Pair:** a pre and a post record with the same enrollment and the same release.

## 3. The four signals

### (a) Pre and post check

| Item | Definition |
|---|---|
| Learner sees, when | After enrolling, before lesson 1: "Quick check: 6 questions, about 4 minutes. Only you see your result." After completion: "Final check", from the completion screen or course overview, any time. Skip allowed. After submit: score and the correct answer for each item. |
| Stored | `platform_check_banks(id, tenant_id, release_id unique, status pending\|ready\|failed, token_count, created_at)`; `platform_check_items(id, bank_id, form A\|B, position, stem, options jsonb, explanation)`; `platform_check_answers(item_id pk, answer jsonb)`; `platform_check_attempts(id, tenant_id, enrollment_id, release_id, phase pre\|post, responses jsonb, correct int, item_count int, submitted_at; unique(enrollment_id, phase))` |
| Who reads | Learner: own attempts. Grading service: answers. Creator, org admin, operator: aggregates only. |
| Metric | Gain = post % minus pre % for each pair. Report median gain, mean pre %, mean post %, pair count. |
| Privacy | The answer key never leaves the server before the attempt is submitted. After submit, the learner sees the correct answer and explanation for each item of their own attempt only. Item-level answers never appear in reports, logs or exports. Scores are private to the learner. Deleted with the account. |

**Item bank.** 12 single-choice or true/false items per course release: Form A (items 1 to 6) for pre, Form B (items 7 to 12) for post. Forms are fixed per release, so pre and post are comparable, and a learner never sees the same item twice.

**How items are made.** The AI runtime runs job `course_check.generate` once when a release is published. It makes one structured model call from the course learning outcomes (at least 3; otherwise no check is offered). Each item must pass `validate_block`. Budget: 12,000 tokens including reasoning. The token cap is per user, not platform-wide: `PLATFORM_AGENT_DAILY_TOKENS` (default 400,000, per `docs/superpowers/specs/2026-11-01-mytutoros-ui-rebuild-design.md` section 6) is a daily cap for each user, and the job is charged to the creator who published. The cap is not yet in code (the only live limit is `daily_tasks` in `application/deeptutor/platform/agent/policy.py`, a per-user count of tasks in 24 hours). The job counts as one task against `daily_tasks`. The 12,000-token budget is above the current per-task `max_total_tokens` (10,000, `policy.py:30`), so the job needs the 60,000 per-task cap from the UI spec. At most 2 generation attempts per release. Cache: a release is immutable, so a new course version is a new release with a new bank; banks are never shared across releases. Learners never trigger generation, so learner time costs zero tokens. If the cap is hit or the provider is down, publish still succeeds, the check stays hidden, and Settings shows "Check not ready".

**Scoring.** One point per correct item, deterministic, no model grading. Score = correct / 6.

**Retake rule.** One attempt per phase per enrollment, enforced by the unique key. Skipping closes that phase for the enrollment. A post attempt pairs with a pre attempt only when both pin the same release; after a release upgrade the pair is excluded from the gain metric.

### (b) Confidence

| Item | Definition |
|---|---|
| Learner sees, when | Before the pre check and before the final check: "How confident are you that you can do what this course teaches?" Scale 1 (not at all) to 5 (very confident). Skippable; shown once per phase. |
| Stored | `platform_learning_confidence(id, tenant_id, enrollment_id, phase pre\|post, rating smallint check 1..5, rated_at; unique(enrollment_id, phase))` |
| Who reads | Learner: own rating. Everyone else: aggregates only. |
| Metric | Gain = post minus pre for each pair. Report median gain and the share of pairs that rose. |
| Privacy | As (a). Not an input to mastery in the MVP. |

**Scope: per course (enrollment), not per objective.** One question per phase keeps drop-off low; objective-level ratings would add 5 to 10 prompts per course.

### (c) Weekly return and course completion

| Item | Definition |
|---|---|
| Learner sees, when | Nothing new. The streak and Continue card from T5.1 and T5.2 already show activity. |
| Stored | `platform_learning_activity` (section 2). Plus `platform_learning_enrollments.completed_at`: set once when every lesson of the pinned release is complete under its completion rules; not cleared on reopen. |
| Who reads | Learner: own activity. Everyone else: aggregates only. |
| Metric | **Weekly return rate** for week W = learners with an ME in W and in W-1, divided by learners with an ME in W-1. **Course completion rate** for a release = enrollments with `completed_at` within 30 days of `enrolled_at`, divided by enrollments made at least 30 days earlier. Enrollments that never start count as not completed. |
| Privacy | Activity rows hold IDs, kind and time only, never content. Deleted at 120 days. Metric jobs store counts only. |

### (d) Lesson feedback

| Item | Definition |
|---|---|
| Learner sees, when | After a lesson completes: "Did this lesson help you learn what you came for?" Options: Yes, Partly, No. Then optional text, "What would have helped? (optional, 280 characters)", with Send and Skip. Shown once per lesson. Dismissing records nothing and never blocks the next lesson. |
| Stored | `platform_lesson_feedback(id, tenant_id, enrollment_id, release_id, lesson_id, rating yes\|partly\|no, comment varchar(280) null, created_at; unique(enrollment_id, lesson_id))` |
| Who reads | Learner: own. Creator and org admin: rating shares per lesson, aggregates only. Comments: learner only in the MVP; operator sees a comment only inside a moderation report. |
| Metric | Share of Yes, Partly and No per lesson and per course. Response rate = responses / lesson completions. |
| Privacy | Comments can carry personal data. Never logged, never in reports or course exports; deleted with the account. |

## 4. Reporting rules

- **Aggregates only.** Every number is computed over distinct learners.
- **Minimum group size: 10 distinct learners** behind any number shown to a creator, org admin or operator. Below 10 the UI shows "Not enough learners yet" and no count, median or percentage. Paired measures need 10 pairs.
- **Breakdowns** (course, lesson, cohort) apply the same rule per cell. A cell is also hidden when a total minus the visible cells would reveal it.
- **Never in a report or export:** learner IDs, per-learner timestamps, free text, item-level answers. Item-level results need 10 learners per item.
- **Endpoints:** `GET /api/v1/courses/{id}/measures` (new permission `course.measure`: owner, editor, org admin) and `GET /api/v1/platform-admin/measures` (operator). Each value returns `{n, value}`; `value` is `null` when suppressed.
- No raw-row view exists for anyone other than the learner.

## 5. Privacy and logs

- No third-party analytics, pixels or fingerprinting. The only cookie is `mt_session`.
- A learner notice appears before the first check. It covers the four signals, their purpose, retention and readers. Wording needs counsel review (`docs/09` section 6) before launch.
- Logs carry job IDs and counts only. Never ratings, scores, answers or comments.
- Account deletion removes the learner's rows from all new tables and from the activity log. Aggregates contain no person data.

## 6. Storage

Migration `0020_learning_measurement` (after the plan's 0019): six new tables (`platform_check_banks`, `platform_check_items`, `platform_check_answers`, `platform_check_attempts`, `platform_learning_confidence`, `platform_lesson_feedback`), plus the `completed_at` column on `platform_learning_enrollments`. The activity table comes from migration 0016 (T5.1).
