> **Context Rail is the source of truth for work.** Every item, check, candidate and result record goes through `rail`; the store in `context-rail/` is authoritative and is not archived. GitHub carries the code; the rail carries the proof.
> **The product is `monolith/application`.** `mytutoros-api/agent/web` and `desktop/` are legacy; see `README.md`.

<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:8781ed37484c196ddadc7e543ebe290795a61debb7698831a6ffffe6ea3c3760 -->
# Context Rail
Store (`context-rail/`) is the truth; SQLite is a cache; Records in `records/` are immutable; JSON envelope exits 0/1/2.
## Read before you act
Never parse `pack.yaml`, `rail.yaml` or the charter. Ask: `rail types`, `rail next` (`--all`/`--into`/`--focus-only`), `rail read show <slug>`, `rail why <slug>`, `rail explain <name>`, `rail model`, `rail overview`, `rail read map`, `rail read status`, `rail read digest`, `rail read ledger`, `rail gate`.
## Role mode
Run `rail agent show` first. Enabled means the CLI uses the local agent credential: run commands directly, with no `RAIL_SESSION` and no seat-open step. Disabled means ask the owner once to run `rail agent enable <seat> --role <role> --anchor <anchor>` in a terminal or the local UI. Never ask for a token in chat; `--actor` is refused in role mode.
## Write, Human-only & Refusals
- Read first and pass `--expect <etag>`, `--key <idempotency-key>`, `--rel part_of=<slug>`, `--set <field>=<value>` (no path/parent/title); change status only via `rail change move` or `rail do <action>`; run `rail ops reindex` after hand edits.
- Human-only: `ops migrate`, `ops pack use`, `ops delegate`, and every `--force` render. Operational actions (`ops upgrade`, `ops adapters render`, `ops rollback`) are available to the live project lead while the charter approval is current; a `delegation` block may narrow or pin these to one named lead. A name-based store takes `--actor human` (or `RAIL_ACTOR=human`) plus the printed phrase; a role-mode store needs the human on a terminal or through the UI, or the agent passes `--approved-by <human> --user-approval "<their exact words from chat>"` and the record keeps that claim as unverified evidence. `approve` records its signer; the charter's `approval.agents` says whether an agent may sign. Never widen a delegation, never claim a human signature you did not receive, and never lower a gate.
- Refusals: read `error.code`/`error.details` — `CONFLICT` re-read; `AMBIGUOUS_FOCUS` pass `--into`; `NO_FOCUS` pass `--rel part_of=` or start container; `stale` re-run `rail check run`; `approval_mismatch` reapprove `pack:<name>` then the charter (a named lead may sign when the charter allows it).
## Start here
- CTO owns design within charter and requires one registered item + Markdown result record per assignment (incl. discovery).
- Coordinators: `rail overview`. Workers: `rail loop brief <item> --role <role>` for your role, rules, compiled result shape, and skills.
## The loop
The rail does not run agents; your tool runs sub-agents and merges in git. Rail keeps work order, proof and record:
- `rail overview` shows work and human waits; `rail loop brief <item> --role <role>` gives the work order (portfolio-lead, component-cto) for your own tool/sub-agents.
- Research/commitless work: `rail loop result <item> --body-file <md>` (never fabricate a commit).
- Code work: commit, `rail loop candidate <item> --commit <sha>`, then `rail loop result <item> --body-file <md> --commit <sha>`.
- `rail check run <item>`, separate reviewer `rail loop brief <item> --role <role>` + `rail loop review <item> --verdict approve|reject --notes-file <md>`, then `rail change move <item> <status>`.
- `rail loop report <item> --report-file <json>` logs diagnostics; human-only actions need the printed confirm phrase.
## Effort and cost
- Record what the tool reported on `rail loop candidate` (`--model`, `--harness`, `--usage NAME=NUMBER|unknown`, `--duration SECONDS`) or in a result's leading `---` block. `rail ops measure usage --group-by item|model|harness|role|profile|skill` rolls it up; `unknown` stays unknown, money is never a counter, and a budget warns rather than refuses.
- Steering: compare a skill or profile with `rail ops measure versions --target-class skill|profile --target <path> --before <n> --after <n>`; `rail ops rollback` restores an earlier version as a new one when the target and delegation allow. Measurement never applies or rolls back a change by itself.
## Transports, Profiles & Skills
- MCP (`rail serve mcp`, canonical names `status|next|show|add|move|result|candidate|review|...`) and loopback UI (`rail serve ui`).
- Profiles: `cto` (CTO); `implementer` (Implementer); `reviewer` (Reviewer).
- Skills (bodies live in your brief / `.agents/skills/`): `portfolio-lead` (Coordinate components, slices, contracts, releases and component-cto seats on the portfolio rail.); `rail-coordinate` (Run the CTO loop on the rail - read the queue, plan Items, hand off work, read Markdown result records, judge candidates, and leave human-only decisions to people.); `rail-recover` (Recover from a refused rail command by reading its error code and details, retrying only what the error allows, and stopping when the budget is spent.); `rail-triage` (Turn filed reports into fixes, decisions or proposals for the human, and close each loop.); `lean-testing` (Pick the smallest check that proves a change, and add a permanent test only when it guards a named failure.); `review-checklist` (The checks a separated reviewer runs before approving a candidate commit.); `portfolio-report` (Run the component CTO loop against the master portfolio store using a named session environment variable.)
<!-- CONTEXT-RAIL-END -->

## Local product
- To run the local product use `pwsh monolith/runtime/mtos.ps1 start` (`status` / `stop`).
- After pulling backend changes, run `pwsh monolith/runtime/mtos.ps1 restart`: it reloads only the API and worker on the checked-out code. `start` leaves running processes alone, so it would keep serving the old code.
- Do not start the API, worker or web by hand: the worker needs the agent gateway and the web needs `--webpack`.
- Never print values from `platform.env`.

## Merging
- GitHub Actions stay off (billing cannot be fixed). The pre-merge gate is local: `pwsh monolith/runtime/mtos.ps1 check-pr <number>`, which the CTO bot runs on every PR.
- **PRs merge only after check-pr passes** on the PR's current head (pass `-ExpectSha <head>` so a moved head is refused). A failed or skipped step is not a pass. Steps, flags and what is not run: `monolith/runtime/README.md`, "Pre-merge check".
