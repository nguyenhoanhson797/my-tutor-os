---
primitive: note
preset: skill
title: Change discipline
tags:
- worker
- implementer
created: '2026-11-09T15:50:17Z'
updated: '2026-11-09T15:50:17Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Keep one item, one worktree, one minimal candidate commit and no store
  or scope writes.
version: 1
schema: 1
name: change-discipline
---
# Change discipline

- One rail item, one branch/worktree, one candidate commit.
- Read the work order and the code-area section before editing.
- Make the smallest diff that satisfies acceptance; no unrelated refactors, renames or formatting.
- Never write to the store. The parent records decisions; state yours in `what_happened`.
- Do not expand scope. If the change needs code outside the predicted area, report it and ask.
- Do not stage, skip, weaken or rewrite a check to make it pass.
- If blocked, stop and report the exact blocker. No speculative work.
