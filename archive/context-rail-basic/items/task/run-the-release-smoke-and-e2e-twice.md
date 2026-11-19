---
primitive: item
preset: task
title: Run the release smoke and E2E twice
status: todo
tags:
- task
- phase-2
- launch-blocker
created: '2026-11-09T07:21:39Z'
updated: '2026-11-09T15:03:55Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[prove-the-0012-migration-upgrade-path]]'
- '[[provision-the-production-host-and-tls]]'
- '[[fill-production-env-and-rotate-secrets]]'
- '[[automate-the-creator-publish-journey]]'
- '[[automate-the-learner-course-journey]]'
- '[[prove-off-server-backup-and-restore]]'
---
Phase PHASE-2.

deploy.sh <tag> exits 0. Full smoke-check and both product journeys pass twice. Record logs and the image tag.

Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P2.4).
