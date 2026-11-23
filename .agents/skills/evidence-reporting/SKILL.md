---
name: evidence-reporting
description: Report real commands, check results, acceptance mapping, test justification
  and unknowns.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:42eba3eec1d3016c012632a709cb923d68c9faf983aebc98195200f8df8bf569 -->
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
<!-- CONTEXT-RAIL-END -->
