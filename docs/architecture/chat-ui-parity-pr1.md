# Chat UI parity — PR 1 result (assistant-ui shell, lab only)

Item 75, phase 1, PR 1. Branch `feat/chat-ui-parity`. Nothing is migrated: the flag defaults to
`legacy`, the new shell lives at `/lab/chat-parity`, and the harness is the deliverable.

## What is in this PR

- **Dependencies** (exact pins, one commit): `@assistant-ui/react` 0.15.38, `@assistant-ui/react-ag-ui`
  0.1.13, `@ag-ui/client` 1.0.5, `zod` 4.6.7. Lockfile diff is additive: 97 packages added, 0 removed,
  0 version changes. `npm audit` before/after: 18 findings both sides (0 critical, 6 high, 12 moderate),
  no new high or critical.
- `lib/chat-ui-flag.ts`: `legacy` unless the environment opts in; the default cannot produce the new shell.
- `features/chat-next/`: the shell (`HttpAgent` → our AG-UI endpoint, session cookie, no bearer, no Node
  proxy), the four product cards, and the runtime provider shim.
- `app/lab/chat-parity`: the gated lab page. `?outcome=bare` is the control case for the agent wire shape.
- `app/lab/agui-fixture`: the fixture, moved here from the bake-off branch, now emitting a per-run assistant
  message id and the extended `RUN_FINISHED` outcome.
- `locales/<lang>/chat.json`: a new `chat` namespace, all seven locales, keys at parity. No `app.json` edit.
- `scripts/chat-parity.mjs`: the harness and the `--compare` gate.

## Harness result (`--surface lab --ui next`)

Run against a production build (`next start`, `.next-parity`, Next 16.4.6), one machine, 2026-11-26. The build
compiled in 9.1 min and ran **TypeScript for 6.5 min — this branch does not skip it**, 35 routes. Evidence:
`docs/evidence/chat-parity/`.

| # | Check | Status | What was proved |
|---|---|---|---|
| 1 | Home turn persists and restores | skip | no migrated Home surface |
| 2 | Lesson dock shares one session | skip | no migrated lesson surface |
| 3 | Guided face unchanged | skip | no migrated Guided surface |
| 4 | Builder turn and cards | skip | no migrated builder surface |
| 5 | Cards round-trip | **pass** | approve, **deny**, navigate (client route, no reload), remembered (once), quiz answer; wire keys are exactly the eight standard `RunAgentInput` fields |
| 6 | Session auth | partial | 0 `Authorization` headers; no session cookie yet because the lab is not behind the guard |
| 7 | Per-user key | partial | 0 key-shaped values in any browser request; fail-closed needs the backend |
| 8 | Thread from our store | partial | no transcript in localStorage/sessionStorage/IndexedDB after a turn; second-tab check needs a store-backed route |
| 9 | Design system and dark | **pass** | screenshots 1440/390 light and dark; dark is measured, not asserted (`bodyBg ≈ rgb(22,20,26)`, card `rgb(42,38,50)`); eslint clean |
| 10 | Offline and bundle | partial | 0 non-loopback browser requests, with every non-loopback route aborted; first-load **809 KB gzip** on the lab (17 scripts) vs **636 KB** on `/learn/today` in the same build |

The lab costs **+173 KB gzip** over the lesson route on the same build. That is the shell plus the four cards
(a single 794 KB raw chunk carries assistant-ui and `@ag-ui/client`); the lab also drops three chunks the lesson
route needs, so the number is not a straight addition. It is the ceiling for the shell, not a migration delta,
and the migration's own before/after still has to be measured on the first migrated route.

## The finding that changes a previous conclusion

The bake-off reported that the quiz card's answer started no run, and it was attributed to a
**tutor-ai-agent contract gap**. With assistant-ui that is not what happens:

- The quiz answer **does** resume the run: the third request carries
  `{"toolCallId":"quiz-1","content":"{\"answer\":\"Practice\"}"}` and the agent's follow-up streams.
- The control run with the **bare** `RUN_FINISHED` (no `outcome.pendingToolCallIds`) also resumes. So the
  UI does not depend on that field to unblock, and the agent is not blocking the answer.

Conclusion: the CopilotKit lab's quiz failure was in that adapter's HITL handling, not in the agent wire
contract. The extended outcome is still worth emitting (it is what tells a client which calls are open),
but it is not a prerequisite for the answer round-trip in this UI.

Two fixture bugs found while getting the round-trip green, both worth knowing for the real surface:

1. A resumed run must not reuse the interrupted run's assistant message id; the client merges the two
   turns and the new cards never render.
2. `@assistant-ui/react` 0.15.38 exports `AssistantRuntimeProvider` at runtime but omits it from its
   published typings, so the documented import does not typecheck. `features/chat-next/runtime-provider.tsx`
   is a one-line cast around it; delete it when the type ships.

## What is still missing, and why it is not in this PR

- Checks 6, 7 and 8 need a migrated product route (session guard, backend key path, store-backed thread).
  They get their real run in PR 2 when the builder route opts into the flag.
- Check 10's gate is "net delta ≤ 0 on each migrated route"; the lab is not a migrated route, so no route is
  at or below today's number yet. The +173 KB above is what the shell would add before anything is removed.
- `--ui legacy` has no shell in the lab. The legacy column is a product-route run, wired in PR 2.
