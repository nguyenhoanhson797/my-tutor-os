---
primitive: note
preset: skill
title: Release and change management
tags:
- cto
- management
- release
created: '2026-11-09T15:50:13Z'
updated: '2026-11-09T15:50:13Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Gate candidate commits, checks, review, tag, deploy, smoke and rollback.
version: 1
schema: 1
name: release-and-change-management
---
# Release and change management

- Candidate commit -> checks -> separated review -> tag -> deploy -> smoke -> rollback.
- Evidence must name the candidate commit; exit code 0 is not proof.
- No tag before CI and docs reconciliation; no deploy without a backup/restore proof.
- Migrations are forward-only; rehearse upgrade/downgrade/upgrade.
- One deploy at a time; record the image tag, smoke output and rollback command.
- Agent/engine changes need a flag, a named task allowlist, evidence and a one-line rollback.
- Freeze the baseline during release; no unrelated changes in the candidate.
- If the tag, image and database do not match, stop and fix the mismatch before traffic.
