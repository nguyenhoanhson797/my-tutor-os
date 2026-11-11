---
name: release-and-change-management
description: Gate candidate commits, checks, review, tag, deploy, smoke and rollback.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:de8745f331f2d154a560f60f1dec9736ac1483e09d8ac22a7473572082ce60e5 -->
# Release and change management

- Candidate commit -> checks -> separated review -> tag -> deploy -> smoke -> rollback.
- Evidence must name the candidate commit; exit code 0 is not proof.
- No tag before CI and docs reconciliation; no deploy without a backup/restore proof.
- Migrations are forward-only; rehearse upgrade/downgrade/upgrade.
- One deploy at a time; record the image tag, smoke output and rollback command.
- Agent/engine changes need a flag, a named task allowlist, evidence and a one-line rollback.
- Freeze the baseline during release; no unrelated changes in the candidate.
- If the tag, image and database do not match, stop and fix the mismatch before traffic.
<!-- CONTEXT-RAIL-END -->
