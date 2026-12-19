# Agent enablement: off gate, spend ceilings and eval plan

The AI tutor stays **off** for the first 50 users. This page records how "off" is enforced
today, the ceilings that must hold when it is switched on, and the evidence required before
anyone sets `PLATFORM_AGENT_ENABLED` to `"true"`.

Source of truth is the code; this page names it so the checks can be re-run.

## 1. What "off" means

| Layer | Control | Where |
|---|---|---|
| Compose | `PLATFORM_AGENT_ENABLED: "false"`, hard-coded, not read from `monolith/deploy/.env` | `monolith/deploy/compose.prod.yaml` |
| Deploy script | Refuses to treat any form other than the literal `"false"` as off | `monolith/deploy/scripts/common.sh` |
| API surface | `POST /api/v1/agent/tasks` calls `AgentPolicy.require_available()` in the handler — after authentication, before the rate limiter and before any task row — and the worker does the same before any turn. Read routes serve stored rows and never call a provider | `application/mytutoros/platform/agent/router.py` |
| Worker | `SDKGateway.require_available()` runs before any turn or job | `application/mytutoros/platform/agent/gateway.py` |
| Memory consolidation | Job refuses when the policy is disabled | `application/mytutoros/platform/agent/consolidation_job.py` |
| Status route | Stays `200` and reports `not_configured` so the UI can explain the absence | `application/mytutoros/platform/agent/router.py` |

The status route is deliberately open: the agent is a feature the product can describe while
it is unavailable, and the UI reads that state to hide or explain the surface.

## 2. Spend ceilings

Two kinds, both in USD, both priced from `PlatformSettings`:

| Cap | Scope | Window | Variable | Default |
|---|---|---|---|---|
| Per-user cost | one user | rolling 24 h | `PLATFORM_AGENT_DAILY_USD` | 1.00 |
| Per-user tokens | one user | rolling 24 h | `PLATFORM_AGENT_DAILY_TOKENS` | 400000 |
| Global cost | every tenant | rolling 24 h | `PLATFORM_AGENT_GLOBAL_DAILY_USD` | 15.00 |
| Global cost | every tenant | current UTC month | `PLATFORM_AGENT_GLOBAL_MONTHLY_USD` | 200.00 |

Enforcement is in `tasks.start_task`: the per-user caps under the per-user advisory lock, then
the global caps under a single global advisory lock, both before any task row or job exists. A
queued or running task counts its per-task caps as a reservation, so concurrent starts cannot
all pass a check that only one of them should.

The global defaults are a starting point, not a decision: 50 users at the $1.00 daily cap is
$1,500 a month of worst case, so the monthly default sits well below it. The owner sets the
real numbers before enablement.

### Provider key resolution (BYOK)

A run now resolves its own credential once, at the start of the turn, in this order: the member's
key, the workspace key, then the platform key **only when `allow_platform_key` is true** for that
workspace (`turn_credentials.resolve_turn`). `PLATFORM_LLM_*` is the platform layer, not a
universal fallback: without a member or workspace key and with the flag off, the turn refuses with
`provider_unavailable` / `details.reason = "not_configured"` and nothing is spent. The same
resolver covers the tool-free legacy task types (`tutor`, `outline`, `draft_blocks`) through their
OpenAI-compatible path.

Refusals are explicit and are published as an `error` event: `not_configured` (no key at any
allowed layer), `key_unreadable` (the winning ciphertext cannot be opened, and there is no fallback
to another layer), `unsafe_endpoint` (a stored base URL fails the SSRF check again before the
client is built) or `model_without_tools` (the model cannot call tools). BYOK usage is metered with
`billing = "byok"`; the platform key is unlabelled.

Endpoint safety is checked twice — when the base URL is saved and again immediately before the
client is built — and BYOK clients are built with `no_redirect`, so a request cannot follow a
redirect to a host the check did not see. The connect is pinned as well: the client resolves the
host itself and dials only an address it has just judged against the same policy
(services/llm/pinned_transport.py), so a DNS answer that changes between the check and the connect
cannot reach a blocked range. The check and the connect remain two resolutions of the same name, so
the saved judgement can describe a different address than the one dialled. The platform key's own
client keeps the SDK default, and a build with DISABLE_SSL_VERIFY on (refused in production) does
not get the pinned client.

Before enablement, either set `allow_platform_key` for the workspaces that should share the
platform key or make sure each enabled workspace or member has saved one. Settings and key storage
work while the agent is off, so this can be prepared in advance.


The USD caps used to be skipped unless **both** price variables were set, which meant a
deployment that forgot them enforced only the token cap. The rule now is stricter: under a USD
cap, an unpriced model is **refused**, not guessed. `require_price_when_capped()` runs at task
start before any row exists and answers `503 provider_unavailable` with
`details.reason = "unknown_price"` and `details.action = "set_model_price"`.

`DEFAULT_LLM_PRICE_*` in `application/mytutoros/platform/config.py` (0.15 in / 0.60 out per
million tokens) survives only as a display/estimate value for an uncapped path; it is never used
to bill a capped turn. Because this deployment refuses a zero global ceiling, every turn is
capped, so an unpriced start is always refused.

## 3. Launch gate (agent off) ΓÇö all must hold

- [ ] `monolith/deploy/compose.prod.yaml` has exactly one `PLATFORM_AGENT_ENABLED` line and it reads `"false"`.
- [ ] `monolith/deploy/scripts/deploy.sh <tag>` exits 0 on the launch host.
- [ ] `GET /api/v1/agent/status` answers `200` with `not_configured`; `POST /api/v1/agent/tasks` answers `503 provider_unavailable`.
- [ ] `tests/platform/agent/test_limits.py::test_agent_disabled_closes_every_agent_route` passes on the release tag: it sweeps the app's own route table, asserts that no route reaches the provider and that nothing creates a task while the flag is off.
- [ ] No provider key is present on the host, so a route that somehow missed the gate still cannot spend.
- [ ] The owner has rotated the previously exposed provider key before any key is placed on the host.

## 4. Enablement gates (a later release, not this one)

**Spend**

- [ ] Global daily and monthly ceilings are set to numbers the owner has approved in writing.
- [ ] Both price variables are set from the provider's current price list. With either unset, every start is refused with `unknown_price`; this is a hard gate now, not a warning.
- [ ] A refused start creates no task row and no job, and the refusal names the cap that was hit.

**Switch**

- [ ] One flag, in one place, still closes the whole surface, with the route sweep above as proof.
- [ ] Turning it off needs no code change, and the turn-off path is exercised on the host.

**Fallback**

- [ ] With the provider down or slow, sign-in, catalog, lesson reading, quiz, progress and publishing are unaffected, and the agent surface shows a plain unavailable state.

## 5. Eval plan before enablement

| # | What it proves | How | Pass |
|---|---|---|---|
| E1 | The off switch covers the surface | Route sweep plus one live request per route against the host with the flag false | every route refuses; no provider traffic in logs |
| E2 | Cost accounting and the price gate | Replay recorded token usage through `platform_priced` with both prices set; then attempt a start with both unset under a cap | priced turns report `price_source = "configured"`; the unpriced start is refused with `unknown_price` and creates no row |
| E3 | Ceilings under contention | 10 concurrent starts with the monthly ceiling at 95% | total spend never passes the ceiling; refusals are clean 429s |
| E4 | Ceilings survive a restart | Restart the API and worker mid-window, then start again | totals are unchanged because they are read from Postgres, not memory |
| E5 | Provider down | Point the base URL at a refused host, then run a lesson | lesson journey passes; agent reports unavailable |
| E6 | Small cohort | One invited user, $0.25 daily cap, a deliberately low global monthly cap | a cap refusal is observed and recorded |

Evidence for E1ΓÇôE6 is recorded in the release record before the flag changes.
