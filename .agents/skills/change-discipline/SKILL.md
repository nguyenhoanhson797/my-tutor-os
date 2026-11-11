---
name: change-discipline
description: Keep one item, one worktree, one minimal candidate commit and no store
  or scope writes.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:3f0e62c65dac9a30c8482255a5840f094b46745eea27387f548d514ee2501602 -->
# Change discipline

- One rail item, one branch/worktree, one candidate commit.
- Read the work order and the code-area section before editing.
- Make the smallest diff that satisfies acceptance; no unrelated refactors, renames or formatting.
- Never write to the store. The parent records decisions; state yours in `what_happened`.
- Do not expand scope. If the change needs code outside the predicted area, report it and ask.
- Do not stage, skip, weaken or rewrite a check to make it pass.
- If blocked, stop and report the exact blocker. No speculative work.
<!-- CONTEXT-RAIL-END -->
