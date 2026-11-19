---
primitive: item
preset: task
title: Clean the baseline and create the beta tag
status: todo
tags:
- task
- phase-0
- launch-blocker
created: '2026-11-09T07:21:01Z'
updated: '2026-11-09T15:02:39Z'
part_of:
- '[[fork-baseline-and-audit]]'
depends_on:
- '[[add-the-root-ci-pipeline]]'
- '[[reconcile-status-docs-and-the-runbook]]'
---
Phase P0 — Release baseline.

Acceptance:
- The working tree is reviewed and clean. The reviewed baseline includes the integration adapters and the LangGraph engine.
- Root CI is green on the candidate commit; PROGRESS, VALIDATION, rehearsal-checklist and the runbook match the tree.
- The candidate commit is the one used to close formalize-integration-adapters-and-deployment-profiles and add-the-langgraph-agent-engine through their checks and review.
- v0.1.0-beta.1 exists on that commit.

Do not tag before CI and docs reconciliation. Do not include unrelated feature work in the baseline.
Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P0.1).
