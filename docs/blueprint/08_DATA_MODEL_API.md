# Data Model & API Contracts

## 1. Domain tables (logical design)

The SQL in `docs/reference/schemas/core-schema.sql` is a starting point, not a migration-ready final schema. It omits billing provider details, full audit partitions, and every index needed at scale.

Core entities:

| Domain | Entities |
|---|---|
| Identity | `users`, `tenants`, `tenant_memberships`, `invitations`, `roles`, `permissions` |
| Course | `courses`, `course_drafts`, `course_releases`, `modules`, `lessons`, `lesson_blocks`, `assets`, `course_grants` |
| Learning | `enrollments`, `lesson_progress`, `block_progress`, `assessment_attempts`, `learner_notes`, `mastery_evidence` |
| Agent | `learner_profiles`, `learning_goals`, `learning_plans`, `plan_items`, `agent_tasks`, `memory_records`, `learning_events` |
| Marketplace | `course_listings`, `listing_reviews`, `course_reviews`, `reports`, `moderation_actions` |
| Operations | `outbox_events`, `audit_logs`, `usage_records`, `idempotency_keys` |

## 2. API conventions

- REST JSON APIs for course/learning CRUD and submissions; WebSocket/SSE only for long-running task status or streamed chat where needed.
- Version public API routes (`/api/v1`).
- Use cursor pagination for lists that can grow.
- Use `ETag`/revision for draft concurrency.
- Idempotency key for progress and job-start commands.
- Typed error payload: `code`, `message`, `details`, `request_id`.
- Never trust tenant ID, owner ID, or course release ID supplied by a client without authorization checks.

## 3. Proposed API surface

### Courses
- `POST /api/v1/courses` — create course draft.
- `GET /api/v1/courses/{courseId}` — owner/authorized editor view.
- `PATCH /api/v1/courses/{courseId}` — update draft metadata.
- `POST /api/v1/courses/{courseId}/modules` — add module.
- `POST /api/v1/modules/{moduleId}/lessons` — add lesson.
- `PATCH /api/v1/lessons/{lessonId}/blocks/{blockId}` — update block with revision check.
- `POST /api/v1/courses/{courseId}/validate` — validate draft.
- `POST /api/v1/courses/{courseId}/publish` — create immutable release.
- `GET /api/v1/course-releases/{releaseId}` — public/authorized immutable content.

### Learning
- `POST /api/v1/course-releases/{releaseId}/enrollments` — enroll after access check.
- `GET /api/v1/enrollments/{enrollmentId}/progress` — learner progress.
- `PUT /api/v1/enrollments/{enrollmentId}/lessons/{lessonId}/progress` — idempotent progress update.
- `POST /api/v1/enrollments/{enrollmentId}/assessments/{assessmentId}/attempts` — submit attempt.
- `GET /api/v1/enrollments/{enrollmentId}/next` — deterministic next action.

### Agent / planner
- `POST /api/v1/agent/tasks` — start bounded task.
- `GET /api/v1/agent/tasks/{taskId}` — state/result.
- `POST /api/v1/learning-goals` — create goal.
- `POST /api/v1/learning-plans/proposals` — propose path/schedule.
- `POST /api/v1/learning-plans/{planId}/accept` — accept proposal.
- `POST /api/v1/learning-plans/{planId}/items/{itemId}/snooze` — learner action.

### Sharing and package
- `POST /api/v1/courses/{courseId}/grants` — invite/grant access.
- `DELETE /api/v1/courses/{courseId}/grants/{grantId}` — revoke access.
- `POST /api/v1/course-packages/import` — upload and validate package.
- `POST /api/v1/course-releases/{releaseId}/export` — request export job.

## 4. Events

Use an outbox pattern so a committed domain change and its event publication cannot diverge silently. Event payloads should contain stable IDs and minimal data; workers reload authorized records rather than trusting event payload content.

Recommended event names are in `docs/reference/schemas/learning-event.schema.json` and `docs/reference/examples/learning-events.ndjson`.

## 5. Progress state machine

```text
not_started → in_progress → completed
                    ↘ blocked / needs_review (optional)
```

A user can reopen/review a completed lesson without erasing its completion record. Keep attempts and completion history append-only or auditable.

## 6. Assessment attempt record

Store:
- attempt ID, enrollment ID, exact release/assessment version;
- response payload and item IDs;
- score and scoring policy version;
- correctness/feedback by item where appropriate;
- submitted/graded timestamps;
- grading mode (`deterministic`, `human`, `ai_assisted`);
- model/prompt metadata if AI-assisted;
- human override and audit trail.

Do not place answer keys in client-visible course payloads before submission. The learner-facing renderer should receive only the data needed to display the question; grading service retrieves protected answer data server-side.
