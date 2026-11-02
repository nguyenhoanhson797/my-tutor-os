# Course, Module, Lesson & Release Domain Model

## 1. Core hierarchy

```text
Course (logical identity / ownership)
  ├── Draft revisions
  └── Course Release (immutable published snapshot)
       ├── Module
       │    ├── Lesson
       │    │    ├── Lesson Block
       │    │    └── Completion Rules
       │    └── Module Assessment
       ├── Course-level objectives/prerequisites
       └── Assets + license metadata

Enrollment (learner ↔ exact course release)
  ├── Lesson Progress
  ├── Block Progress
  ├── Assessment Attempts
  ├── Notes / bookmarks
  └── Mastery Evidence
```

A course is a logical identity owned by an individual or organization. A course release is an immutable snapshot. A learner enrollment references a release, not an editable draft.

## 2. Course fields

Recommended metadata:
- `id`, `owner_type`, `owner_id`, `created_by`, `slug`.
- `title`, `subtitle`, `description`, `cover_asset_id`.
- `language`, `level`, `topics`, `tags`.
- `learning_outcomes[]`, `prerequisites[]`.
- `estimated_minutes`, `module_count`, `lesson_count` (derived/cached).
- `visibility`, `publication_status`, `license_expression`, `attribution`.
- `created_at`, `updated_at`, `archived_at`.

Keep public catalog metadata separate from private editor settings and private learner records.

## 3. Module fields

- Stable ID and order within release.
- Title, description, objectives.
- Prerequisite module/lesson references.
- Estimated time.
- Completion rules (all lessons, selected lessons, assessment threshold, etc.).
- Optional module assessment reference.

## 4. Lesson fields

- Stable ID, module ID, position.
- Title, summary, objectives, key concepts.
- Difficulty, estimated minutes, prerequisites.
- `blocks[]` ordered by explicit position.
- Completion policy.
- Optional pretest/post-test, resources, instructor notes.
- Content provenance/source references.

## 5. Release lifecycle

```text
Draft → In Review → Published → Superseded → Archived
```

- Editing a published course creates a new draft revision.
- Publishing generates a new immutable release number and content hash.
- Existing enrollments remain pinned to their current release by default.
- Upgrade flow displays what changed and preserves progress through stable content IDs where mapping is possible.
- A tenant admin may define an explicit forced-upgrade policy for an organization-assigned course, with notice and migration audit.

## 6. Progress model

Progress is learner-specific and separate from content:
- `Enrollment`: current status and release ID.
- `LessonProgress`: started/completed state, last position, completed time.
- `BlockProgress`: status and latest interaction reference; avoid storing huge duplicate block payloads.
- `AssessmentAttempt`: immutable responses, score, grading policy version, feedback.
- `LearnerNote`: private annotations anchored to course release + lesson/block ID.
- `MasteryEvidence`: evidence reference, skill/concept, source, score/confidence, timestamp, decay/validity policy.

Do not equate a lesson being opened with mastery. Completion, performance, repetition, and transfer tasks are separate signals.

## 7. Content and ownership rules

- Course owner controls the logical course and its future releases.
- Published release is a content snapshot; the platform retains provenance and attribution.
- Learner progress, notes, answers, agent memory, and personal schedule belong to the learner/tenant, not the creator.
- Organization-owned course has an organization owner and named maintainers; deleting an individual creator account must not orphan it.
- Copy/import behavior must obey the declared license. A package being technically exportable does not imply that its content is legally reusable.

## 8. Versioning and compatibility

- Course package version and each block schema version are independent.
- A release records the block renderer versions or compatibility range used at publish time.
- Renderer migrations should be backward compatible where feasible.
- If a block type is unsupported on import, preserve its raw data and report it; do not silently drop it.
- Provide a migration tool for old block schemas and test round-trip behavior.

## 9. Course package format (`.coursepkg`)

A `.coursepkg` is a ZIP archive containing:

```text
manifest.json
course.json
modules/*.json
lessons/*.json
assets/*
licenses/* (optional)
README.md (optional)
```

Manifest should include package format version, course ID/source release, title, author attribution, license, export timestamp, content checksum, required block types and minimum component versions, and asset inventory.

Must exclude:
- Passwords, access tokens, provider API keys.
- Private learner memory, individual progress, quiz submissions, notes, and schedule.
- Tenant-only confidential information unless intentionally included by a separate, explicit export workflow.

## 10. Example release upgrade policy

When a new release appears:
- Show version diff and new/removed lessons.
- Keep learner on pinned release unless they accept upgrade or tenant policy requires it.
- Map progress by stable lesson/block IDs where the meaning/content is unchanged.
- Mark progress as “needs review” where content changed materially.
- Never carry a quiz score to a materially changed assessment without an explicit equivalence rule.
