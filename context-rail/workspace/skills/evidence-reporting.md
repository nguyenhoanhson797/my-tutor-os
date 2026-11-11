---
primitive: note
preset: skill
title: Evidence reporting
tags:
- worker
- implementer
created: '2026-11-09T15:50:20Z'
updated: '2026-11-09T15:50:20Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Report real commands, check results, acceptance mapping, test justification
  and unknowns.
version: 1
schema: 1
name: evidence-reporting
---
# Evidence reporting

Report what actually happened:

- candidate commit, branch/worktree and files changed;
- commands run with their real exit results;
- checks passed, failed, skipped or stale;
- each acceptance criterion mapped to evidence;
- any permanent test: the named failure it protects and why existing checks were insufficient;
- code-area deviations, assumptions and unknowns.

Rules:

- No claims from memory and no "should pass" statements.
- Paste concise real output rather than a summary that hides a failure.
- If a check fails, say so and explain the cause; do not rerun until green without saying what changed.
- Exit code 0 is an observation, not proof.
