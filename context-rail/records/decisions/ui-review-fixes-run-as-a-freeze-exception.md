---
primitive: record
preset: decision
title: UI review fixes run as a freeze exception
tags:
- decision
id: 01M726TWN6GX41Z9JXMQPFAGZ7
kind: decision
at: '2026-11-10T07:47:49Z'
actor: cto
about: []
data: {}
digest: 9571ac07a00f8cf3a8cf7a88b7ed05f21c2b9ea34eb9e1a0184f3fc298f415dd
---
Context: the 2026-11-10 UI review (.ui-audit-redesign/review-2026-11-10/REVIEW.md) found broken and inconsistent screens. The roadmap freezes feature work until the baseline commit and beta tag.

Choice: the owner approved running docs/superpowers/plans/2026-11-10-ui-review-fixes.md now, as an explicit exception to the freeze, executed inline by the agent. Task 9 (behavior changes) still needs separate owner sign-off.

Rationale: the fixes are mostly presentational and remove dead ends in the creator journey (empty-course Builder) before beta users see them.

Consequences: the working tree gains UI changes on top of the uncommitted baseline; the baseline review must include or separate them. No commits are made unless the owner asks.

Review trigger: when clean-the-baseline-and-create-the-beta-tag starts.
