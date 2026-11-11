---
primitive: item
preset: task
title: Prove off-server backup and restore
status: todo
tags:
- task
- phase-2
- launch-blocker
created: '2026-11-09T07:21:39Z'
updated: '2026-11-09T15:03:26Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[provision-the-production-host-and-tls]]'
- '[[fill-production-env-and-rotate-secrets]]'
---
Phase PHASE-2.

Encrypted backup copied off-server, rclone check passes, second-machine restore passes, deletion ledger copied and retained.

Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P2.3).
