<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:3e1c1674f421e968fe9d5c91221a78b5329e25a9d22eeafc38a07f2b6bb7c14b -->
# Context Rail

This project runs through Context Rail. The store folder beside this file
is the truth: every change goes through `rail`, the SQLite index is only a
cache, and its Records are immutable.

## Read before you act

Never parse the store's `pack.yaml`, `rail.yaml` or the charter to infer
the workflow. Ask the compiled surface:

| Question | Command |
| --- | --- |
| What kinds of work exist? | `rail types` |
| What is executable now? | `rail next` |
| What is this item's workflow and proof? | `rail read show <slug>` |
| What proof is missing, and how do I produce it? | `rail why <slug>` |
| What does a preset, workflow or action mean? | `rail explain <name>` |
| What is the operating model? | `rail model` |
| What needs a human first? | `rail overview` |
| What is blocked, and why? | `rail read status` |
| Is the store governable right now? | `rail gate` |

`rail next --all` reaches every item preset; `rail next --into <container>`
overrides the focus for one call; `rail next --focus-only` stays inside it.

## The protocol for every write

- Read first, then pass the etag: `--expect <etag>`. A stale write is
  refused with `CONFLICT`; re-read and retry.
- Pass `--key <idempotency-key>` so a retry returns the first result.
- Pass `--rel part_of=<slug>` and `--set <field>=<value>`. Never pass a
  path, a parent folder or a final title.
- Change status only with `rail change move`, or with a declared
  `rail do <action>`.
- Do not edit `records/`; they are immutable. Do not edit or delete the
  SQLite index; run `rail ops reindex` if reads disagree with the files.
- Every command prints one JSON envelope and exits 0 on success, 1 on a
  refusal, 2 on a failure.

## Human-only

`approve`, `ops migrate` and `ops pack use` are human-only tools. They need
an explicitly named human (`--actor human` or `RAIL_ACTOR=human`) and the
typed phrase the command prints. Do not approve, lower a gate or switch a
pack on the human's behalf.

## When a command refuses

Read `error.code` and `error.details`; the refusal names the fix. `CONFLICT`
means re-read and retry. `AMBIGUOUS_FOCUS` lists candidates: choose one with
`--into`, never guess. `NO_FOCUS` means pass `--rel part_of=<container>` or
start the container. A `stale` check is not a pass: run `rail check run`
again. `approval_mismatch` needs a human reapproval. If reads disagree with
files, run `rail ops reindex`.

## The loop

- `rail overview` shows what is executable and what needs a human.
- `rail loop dispatch <item>` runs one Item in an isolated worktree; `rail loop review`
  and `rail loop merge` gate its result, each with its own run and `--key`.
- `rail check declare` declares proof and `rail check run` runs it. Unproven work is not done.
- Human-only actions need the exact phrase the command prints.

`rail loop tick --key <key>` is one bounded CTO session behind a
single-instance lock; it must be the outer session.

## Transports

The same tool table is available over MCP stdio (`rail --actor cto serve
mcp`, or `rail serve mcp` from inside the project) and in a loopback UI
with `rail serve ui`. MCP keeps the canonical tool
names (`status`, `next`, `show`, `add`, `move`, `dispatch`, `review`,
`merge`, ...).

## Profiles

- `cto` — CTO
- `implementer` — Implementer
- `reviewer` — Reviewer

## Skills

The workspace skills are mirrored under `.agents/skills/`; read the one you
are given before you start.

### review-checklist

The checks a separated reviewer runs before approving a candidate commit.

# Review checklist

- The candidate commit is the one the Checks ran against, and the Check definitions are
  unchanged since they passed.
- Every declared Check passed with recorded inputs; freshness is fresh, not unknown.
- The diff stays inside the Item's scope and the charter's conventions.
- The `code area` impact lines match the diff; anything outside the predicted area is
  explained.
- No protected store document, adapter file or acceptance Check was edited by the worker.
- Failures and unknowns are visible in the report instead of being presented as success.

Approve exactly what the evidence shows. Refuse when the evidence is missing.

### agent-engine-steering

Change the tool loop, LangGraph or Deep Agents engine only with a flag, allowlist, evidence and rollback.

# Agent engine steering

- Default engine: `tool_loop`. LangGraph is opt-in per task type; Deep Agents is a later third engine.
- The deterministic learning path must work with the provider down.
- Change protocol: flag, named task types, same allowlist/authorization/budget/events, live task, cost/latency, provider-down check and one-line rollback.
- No write surface on a new engine until ProposalRecorder and accept/discard mapping exist.
- No LangSmith/LangChain tracing by default; learner data needs privacy and retention review.
- Record the engine decision and keep `docs/20_AGENT_ENGINES.md` current.
- Never let an engine change expand scope, permissions, tool access or budgets by accident.

### change-discipline

Keep one item, one worktree, one minimal candidate commit and no store or scope writes.

# Change discipline

- One rail item, one branch/worktree, one candidate commit.
- Read the work order and the code-area section before editing.
- Make the smallest diff that satisfies acceptance; no unrelated refactors, renames or formatting.
- Never write to the store. The parent records decisions; state yours in `what_happened`.
- Do not expand scope. If the change needs code outside the predicted area, report it and ask.
- Do not stage, skip, weaken or rewrite a check to make it pass.
- If blocked, stop and report the exact blocker. No speculative work.

### evidence-reporting

Report real commands, check results, acceptance mapping, test justification and unknowns.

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

### evidence-review

Verify candidate binding, check freshness, acceptance mapping and scope; refuse missing evidence.

# Evidence review

- The candidate commit is exactly the one the checks ran against.
- Check definitions are unchanged since they passed; inputs are recorded; freshness is fresh, not unknown.
- Every acceptance criterion maps to evidence.
- The diff stays inside the code area and the item's scope; any deviation is explained.
- No protected store document, adapter file or acceptance check was edited by the worker.
- No self-review and no reviewer model conflict.
- Failures and unknowns are visible in the report, not presented as success.
- Approve exactly what the evidence shows; refuse when evidence is missing or stale.

### lean-testing-alias

Alias for lean-testing; use that skill.

Alias for `workspace/skills/lean-testing.md`. Use that skill; this record exists only to keep the store's naming unique.

### lean-testing

Use the smallest sufficient check; zero new tests is valid; admit permanent tests only for a named recurring failure.

# Lean testing

Use the smallest sufficient evidence for the concrete risk. **Zero new tests is valid and often preferable.** Test volume is not proof of progress.

## Select evidence before generating tests

- Identify the changed behavior and a meaningful failure.
- Reuse existing checks unchanged when they are sufficient.
- For behavioral uncertainty, run the real product entry point and inspect the outcome, including relevant persistence. A temporary command, browser interaction or diagnostic probe is evidence; it does not have to become a permanent suite.
- A live pass does not replace targeted protection for money, authorization, concurrency, protocol or other critical faults.

## Admit a permanent test only when justified

Add a test only when an existing check inadequately exposes a meaningful failure and repeated automated detection justifies its execution and maintenance cost. State the failure and the reason in one sentence in the task or change description.

- Prefer existing cases, fixtures and commands.
- Do not mirror the implementation, copy expected-value tables, add broad snapshots or create speculative test families.
- Keep exact contract values: serialization, security allowlists, financial outputs.
- No test-count, coverage or test-to-product line-ratio targets, and no deletion quotas.

## No test-first policy

There is no separate test-first policy in this project. Lean testing is the only test policy. If a permanent test is admitted, protect the named failure; observing it fail first is a useful technique, never a requirement. Required project checks still run; never weaken a safeguard or alter correct product behavior to make a check pass.

### project-tracking

Keep a live evidence-based project picture from rail overview, status, next, gate and ledger.

# Project tracking

## Start every session

- `rail --actor cto overview` — approval, active work, human waits and quality.
- `rail read status` — counts, executable work and blockers.
- `rail next` — the ranked queue; `rail why <slug>` for the proof an item still needs.
- `rail gate` — doctor, approval and done gates.
- `rail read digest` and `rail read ledger` when tracking drift, checks or usage.

## Track

- Active/doing, next executable, blocked/stuck, too-long and owner waits.
- Risks, decisions, checks, reviews and runs.
- The release path: baseline -> tag -> host/env -> beta -> launch.
- Record the current state in the CTO note. Do not rely on memory or a chat claim.

## Rules

- Status is read from the store, not inferred from a task title.
- Task done is not milestone exit or release acceptance.
- Keep two active tasks maximum; finish, block or drop the rest.
- No executable work, a stale candidate commit or an open critical risk is a red flag.
- Report: state, progress, next, blockers, decision needed, evidence.

### release-and-change-management

Gate candidate commits, checks, review, tag, deploy, smoke and rollback.

# Release and change management

- Candidate commit -> checks -> separated review -> tag -> deploy -> smoke -> rollback.
- Evidence must name the candidate commit; exit code 0 is not proof.
- No tag before CI and docs reconciliation; no deploy without a backup/restore proof.
- Migrations are forward-only; rehearse upgrade/downgrade/upgrade.
- One deploy at a time; record the image tag, smoke output and rollback command.
- Agent/engine changes need a flag, a named task allowlist, evidence and a one-line rollback.
- Freeze the baseline during release; no unrelated changes in the candidate.
- If the tag, image and database do not match, stop and fix the mismatch before traffic.

### risk-and-decision-log

Record risks and decisions with triggers, owners, mitigations and review points; supersede rather than rewrite.

# Risk and decision log

## Risks

Record: trigger, impact, severity, mitigation, owner and review trigger.

- Critical/high risks need a named owner and a decision or date.
- Review open risks at every CTO review and phase gate.
- Close or mitigate with evidence; do not leave stale risks.
- Escalate human-only risks; propose, do not approve.

## Decisions

Record: context, choice, rationale, consequences and review trigger.

- Supersede a decision with a new record; do not rewrite history.
- Link decisions to the goal, task or scope they affect.
- Revisit a decision when its trigger fires, not on a calendar alone.
- Keep one decision per fork; do not hide a choice in a task body.

### risk-based-review

Review auth, tenancy, uploads, agent permissions, data integrity, money and concurrency before style.

# Risk-based review

Prioritize the failure modes that actually harm the project:

- authentication, sessions, CSRF, tenancy and cross-tenant reads;
- upload/quarantine, malware scanning and content exposure;
- agent permissions, tool allowlists, budgets and proposal writes;
- data integrity, migrations, idempotency, concurrency and job leases;
- money/cost accounting and public routes.

Review rules:

- Apply lean testing: targeted security, money, concurrency and protocol protection stays; no speculative test families.
- Style and naming comments only when they affect behavior or maintainability materially.
- Name each finding concretely and say what evidence would clear it.
- Refuse on missing evidence, not on taste. A clean diff is not a pass if the risk is untested.

### roadmap-and-dependencies

Sequence phases, milestones and tasks with acyclic dependencies and a two-task WIP limit.

# Roadmap and dependencies

- Work through goal -> scope -> milestone -> task; keep phase tags aligned.
- One release train: P0 baseline/tag, P1 beta readiness, P2 first real users, P3 public launch, post-beta scale.
- Dependencies point backward only; no cycles. Re-sequence when reality changes and record the reason.
- Freeze feature work while the baseline is uncommitted; no tag before CI and docs reconciliation.
- Post-beta scale tasks are not launch blockers unless load evidence says otherwise.
- Update task bodies and dependencies through `rail`; keep `docs/18_ROADMAP_TO_REAL_USERS.md` aligned with the CTO note.
- WIP limit: two active tasks. A blocked task must name its unblock action.
- If a milestone exit is not true, do not mark it done to clear the board.

### stakeholder-status

Report state, progress, next, blockers and one ask without vanity metrics.

# Stakeholder status

Write a short update:

1. **State** — what is true now, with evidence.
2. **Progress** — against the phase or milestone, not task counts.
3. **Next** — the single next executable action.
4. **Blockers** — owner, decision or external wait.
5. **Ask** — one decision or unblock.

Rules:

- No vanity metrics and no test counts presented as progress.
- No promise without a candidate commit or a named next action.
- State unknowns and failed checks plainly.
- Distinguish task done, milestone exit and release acceptance.
- Keep the CTO note and this update consistent.
<!-- CONTEXT-RAIL-END -->
