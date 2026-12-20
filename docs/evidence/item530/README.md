# Item 530 — activity drawer adapter follow-ups

Light PR. Branch: `nguyenhoanhson797/item530-activity-drawer-followups`.

- Base at rebase time: `origin/main` `53994fdb3be9b50a4fefda8bc5d81f8b4d88225b` (my fork point was `2a086fb4c`; the rebase was `git rebase --onto origin/main 2a086fb4c`).
- Product commits: `ac5f95eae` (`fix(activity-drawer): scope the live tail to the active task and count kinds client-side (item 530)`) and `37df34c39` (`fix(activity-drawer): extract the live tail hook and visible-row fold to stay under the file-size budget (item 530)`, the CI follow-up: the first head failed `Web static checks` because the drawer reached 706 lines; the guard is 700 and was not baselined). The drawer is now 659 lines.
- After the rebase, `origin/main` moved again (`094dc8e38` docs runbook, `cfd5eb839` backend liveness probe, and later commits). None touches the web tree, so the branch was left as it was (per the coordinator's instruction not to rebase for it).

## The two defects, quoted from the QA report

Source: `2026-12-20-pr546-activity-drawer-adapter-review.md`, "Non-blocking notes".

1. **Active-task history narrowing.** "`activity.py:229-231` sets `active_task_id` to the latest task only while its job is `queued`/`running`. `mapSessionRow` (`httpAdapter.ts:178`) maps that to `ActivitySession.taskId` for every mode, and the drawer (`AgentActivityDrawer.tsx:209`) forwards `session.taskId` into `loadEvents`, which becomes `task_id=` on the events route (`activity.py:348-349` narrows the query to that one task). So while a chat or teach session's latest turn is still queued/running, opening the drawer loads only that active turn's events; the older turns return once the session is idle (`active_task_id: null`) and the drawer is reopened. Build sessions still want `taskId` for the direct run read…"
2. **`kinds` filter count/page.** "The server filters by expanded event types and returns `total` for that pre-filter (`activity.py:371-374`), while the adapter drops rows whose `rowKindOf` differs (`httpAdapter.ts:226-230`) and returns the server `total` unchanged. Because `status` is shared across `run` / `message` / `build.lesson` … filters such as `build.lesson` (sends `kinds=status`) or `run`/`message` on a build session can show a header total larger than the rows drawn, and a page can arrive partially filled; paging still follows the server cursor so no rows are skipped."

## Root cause (file:line at the rebase base)

- `shared/agent-activity/httpAdapter.ts:178` (`mapSessionRow`): `...(row.active_task_id ? { taskId: row.active_task_id } : {})` set `taskId` for every mode.
- `shared/ui/AgentActivityDrawer.tsx:209` (initial load) and the `loadMorePage` call passed `session.taskId` into `loadEvents`, so while the newest turn of a chat/teach session was queued/running the whole-session read was narrowed to that one task (`activity.py:348-349` applies `task_id`).
- `shared/agent-activity/httpAdapter.ts:226-230` post-filtered the mapped rows by `rowKindOf` but then returned the server's pre-filter `total` unchanged (`:235-241`); a page could therefore hold fewer rows than the header count, and a partly consumed page reached the drawer half-empty.

## What changed (before -> after)

### Defect 1 — live tail scoped separately from the listing

- `shared/agent-activity/adapter.ts`: `ActivitySession.taskId` is documented as the build session's own task id, and a new optional `liveTailTaskId` carries the session's active task; its doc comment says it scopes `/agent/tasks/{id}/stream` (and a run summary read) only, never the session event listing.
- `httpAdapter.ts` `mapSessionRow` (`:185-188`): `active_task_id` maps to `taskId` only when `mode === "build"`; for every mode it maps to `liveTailTaskId`.
- `AgentActivityDrawer.tsx` live-tail effect (`:240-261`): the tail task id is `session.liveTailTaskId ?? session.taskId ?? newest loaded event's taskId` (the fallback now walks the loaded page from the end instead of taking the first event's task).
- The two `loadEvents` call sites are unchanged in behaviour: they pass `taskId` only when the session carries one (build session, or a task-scoped opener descriptor).

Before: a chat/teach session with a running turn showed only that turn's events. After: the list shows the whole session across turns, while the SSE tail follows the running turn.

### Defect 2 — kinds filter counted client-side, with a bounded walk

- `httpAdapter.ts`: `MAX_FILTER_PAGES = 4` (documented constant). With `query.kinds` set, one `loadEvents` call walks server pages: the same `kinds`/`q`/`task_id` params, the first page with `after_seq` if given, later pages by the server cursor only. It collects the rows that survive `rowKindOf` until `limit` rows are collected or the server is exhausted.
  - `items`: matching rows only.
  - `next`: the last page's cursor while more server pages remain.
  - `truncated`: true only when more server pages/cursor remain.
  - `total`: the exact match count when the walk exhausted the server (every server row was inspected), otherwise the honest lower bound `"<collected>+"`.
- No kinds filter: unchanged single request, server total, `next`, `truncated`.
- `AgentActivityDrawer.tsx` `loadMorePage`: a kinds-filtered page's total is accumulated over the rows already loaded (appending `"+"` only while more pages remain); the row log update now stores the `appendAll` fork instead of returning the same wrapper, because the appended page did not move the `rows` memo until a later identity change (the new Load-more test caught this).
- The live-tail subscription lives in `shared/agent-activity/useActivityLiveTail.ts` and the visible-row fold in `shared/agent-activity/visibleRows.ts`, extracted unchanged from the drawer to keep it under the 700-line guard.

Before: header could read the server's pre-filter total (e.g. every `status` row) while fewer rows were drawn. After: the header never exceeds the drawn rows; pages are filled by the bounded walk; the count is exact when the walk ends the server, else a lower bound.

### Follow-up after CI: file-size guard

The first PR head failed `Web static checks` at `size:check` (`AgentActivityDrawer.tsx 706 lines (not baselined)`). Instead of baselining it, the two pure pieces were extracted next to the drawer, with the same behaviour and imports updated:

- `shared/agent-activity/useActivityLiveTail.ts`: the live-tail subscription effect (task pointer choice, last-seq, queue push and new-event count).
- `shared/agent-activity/visibleRows.ts`: the visible-row fold (collapsed session/turn/block/sub-agent sets over the tree).

The drawer calls both, is now 659 lines, and `node ./scripts/file-size.mjs` passes.

## Tests

Commands (from `monolith/application/web`, Node 22.16.0 via nvm, `--maxWorkers=1 --no-file-parallelism`):

- `npx vitest run tests/agent-activity/http-adapter.spec.ts` -> **17 passed**.
- `npx vitest run tests/agent-activity/drawer.spec.tsx` -> **22 passed**.
- `npx vitest run tests/agent-activity/drawer.spec.tsx tests/agent-activity/http-adapter.spec.ts` (final code) -> **2 files / 39 passed**.
- `npx vitest run tests/agent-activity/model.spec.ts` (neighbour; passed as part of the 2-file run below) -> **24 passed** (`http-adapter` + `model` together: 2 files / 41 tests).
- `npx vitest run tests/agent-activity/perf.spec.ts` (neighbour) -> **4 passed**.

New cases:

- `http-adapter.spec.ts`:
  - "scopes the active task of a chat, teach or build session to the live tail, keeping taskId for build only" (chat and teach rows: no `taskId`, `liveTailTaskId` set; build row keeps `taskId` and also carries `liveTailTaskId`); the existing build assertion stays green.
  - "walks server pages for a kinds filter until the post-filtered rows fill limit, keeping a lower-bound total" (second request carries the cursor; `items` fill `limit`; `next` is the last cursor; `truncated` true; `total` `"3+"`).
  - "reports the exact match count and no truncation when the kinds walk exhausts the server" (`build.lesson` page carrying non-build `status` rows: only lesson rows, exact `total` 2 instead of the server's 4, `truncated` false).
  - "keeps an unfiltered read to one request with the server total".
- `drawer.spec.tsx`:
  - `it.each(["chat","teach"])` "a %s session with an active task lists every turn without taskId and tails the active task": spies on `loadEvents` (no `taskId`, rows from more than one task render) and on `subscribe` (the active task id is the tail task), with `listenerCount()` 1.
  - "shows the exact filtered row count as the header when the kinds walk exhausts the server": the header shows 2 matching lesson rows, never the server's 3 pre-filter rows, and exactly 2 treeitems draw.
  - "counts a kinds-filtered first page as a lower bound and appends the next page on Load more": header `"4+"` over 4 drawn rows, then Load more with the cursor appends to 6 and the header becomes exact `6`.

Existing expectation changed: in the existing "sends kinds as stored event types and filters by the drawer's row kind" case I added `expect(tools.total).toBe(1)` and `expect(tools.truncated).toBe(false)`. The old adapter returned the server's pre-filter total (2, one `tool_call` plus one `proposal` on the same page); the new semantics count the matching rows exactly because the walk exhausted the server. The URL assertion (`kinds=tool_call%2Ctool_result`) is unchanged. No other existing assertion was changed, and the build-opener test (`drawer.spec.tsx`, originally line 78) is untouched and green.

Vitest worker-startup transient (known here): attempt 1 over the four files failed to start forks workers for all of them ("Failed to start forks worker" / "Timeout waiting for worker to respond"); the retry passed `http-adapter` + `model` (41 tests) but still failed to start workers for `drawer` and `perf`; those were then run individually and passed (after the Load-more fix). One later `model` retry hit the same transient again; `model` had already passed in the 2-file run.

## Typecheck and lint

- `npx tsc --noEmit -p tsconfig.json` (Node 22.16.0): first run -> exit 2 with `tests/agent-activity/http-adapter.spec.ts(276,38)` and `(303,38)` `TS2304: Cannot find name 'rowKindOf'`; added the missing import and reran -> **exit 0**. After the file-size extraction: one intermediate run failed on a duplicate import / the not-yet-restored module (both fixed), and the final run on the committed tree -> **exit 0** (empty output).
- `npx eslint` on the changed files (5, then 7 after the extraction) -> **exit 0, no findings**. The full `npm run lint` was not run: eslint on just these files already takes minutes on this loaded machine.

## RAM samples (GB free, Win32_OperatingSystem.FreePhysicalMemory, immediately before each stage; gate 3.0 GB)

| Stage | Free GB | Result |
|---|---:|---|
| commit | 3.593 | committed |
| fetch + rebase | 3.481 | rebased clean |
| typecheck (first try) | 2.937 | stopped, pending-once |
| typecheck (after GO) | 4.545 | interrupted by a server restart |
| typecheck | 4.636 | interrupted |
| typecheck | 4.204 | interrupted |
| typecheck | 3.926 | interrupted |
| typecheck | 5.091 | ran: 2 TS2304 errors |
| typecheck rerun | 5.565 | exit 0 |
| typecheck rerun | 5.534 | exit 0 |
| vitest attempt 1 (4 files) | 5.540 | worker startup failure, no tests |
| vitest attempt 2 (retry) | 5.635 | 2 files / 41 tests; 2 worker startup failures |
| drawer alone | 5.291 | 21 passed, 1 failed (new Load-more test) |
| drawer rerun | 5.202 | 22 passed |
| perf alone | 5.113 | 4 passed |
| http-adapter + perf | 4.978 | 2 files / 21 passed |
| http-adapter alone | 5.027 | 17 passed |
| lint (5 files) | 4.800 | exit 0 |
| final typecheck | 3.885 | exit 0 |
| model retry (neighbour) | 3.323 | worker startup failure (transient) |
| typecheck (after extraction) | 4.468 | exit 0 |
| vitest drawer + http-adapter | 4.457 | 2 files / 39 passed |
| lint (7 files) | 4.705 | exit 0 |
| typecheck (intermediate, duplicate import) | 4.671 | exit 2, fixed |
| typecheck (intermediate, module not yet restored) | 4.718 | exit 2, fixed |
| typecheck (final) | 4.733 | exit 0 |
| vitest drawer + http-adapter (final) | 4.743 | 2 files / 39 passed |
| lint (7 files, final) | 4.733 | exit 0 |
| after | 5.314 | idle |

Earlier pending-once samples while other lanes ran: 1.444 GB (22:37), 1.827 GB (00:36).

## Diffstat

`git diff --stat 53994fdb3 HEAD -- monolith/application/web` -> **7 files, +573/-96** (the PR's
three-dot diff also carries this evidence record):

```
 shared/agent-activity/adapter.ts              |   7 +
 shared/agent-activity/httpAdapter.ts          | 120 +++++----
 shared/agent-activity/useActivityLiveTail.ts  |  56 +++++
 shared/agent-activity/visibleRows.ts          |  54 ++++
 shared/ui/AgentActivityDrawer.tsx             |  94 +++-----
 tests/agent-activity/drawer.spec.tsx          | 222 +++++++++++++
 tests/agent-activity/http-adapter.spec.ts     | 116 +++++++
```

No style, locale, lockfile or `lib/llm-options` change.

## Deviations and limits

- Only the light lane ran locally: typecheck, targeted vitest and eslint on the changed files. The full vitest suite, `npm run build`, `perf:check`, browser evidence and Docker/backend are CI-covered and were not run here. No `npm ci` (node_modules was already installed and `package.json`/`package-lock.json` are unchanged versus `origin/main`).
- Shell default Node here is 26.5.1; every command above was run with Node 22.16.0 on PATH to match CI.
- The forks-worker startup transient appeared several times (logged above); the CI run on the PR head is the independent check.
- The branch is behind `origin/main` at the time of writing (docs, backend liveness and later PRs); no web file is touched by them.
- The first PR head failed `Web static checks` on the file-size guard (706 lines); the follow-up commit extracts two pure modules and the drawer is 659 lines, so the guard passes locally. The new head's CI is the final check.
- One hung recursive `Get-ChildItem` (PID 12344) and leftover interrupted `tsc` runs (PIDs 23412, 9792, 25748, 19800, 21196, 25664) were killed by exact PID.

## Teardown

No servers, Docker, browser stack or worktrees were started or touched (mako/PR #550 and the other lanes stayed frozen). Only the PIDs listed above were stopped; the tree is clean at `37df34c39e5705cb9d87a70727c69d242f091c0e`.
