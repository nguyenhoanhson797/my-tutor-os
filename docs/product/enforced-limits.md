# Limits MyTutorOS actually enforces

Status: source map for the S4 pricing check. Read at commit `ca7002af` (origin/main,
2026-11-29). This is what the code does today, not what a plan will promise.

Method: read the enforcement path end to end (`run_limits.py` → `tasks.py` →
`loop.py`/`gateway.py`/`policy.py`, plus `config.py`, `ratelimit.py`, `assets/`,
`coursepkg.py`, `events.py`) and the screens that write the numbers
(`AgentRunLimitsCard.tsx`, `AgentLimitsCard.tsx`, `AgentKeyCard.tsx`). No limit below is
copied from a document; each row names the file that refuses the request.

Two words used throughout:

- **platform key** — the deployment's own provider key pays for the run.
- **own key (BYOK)** — the member's or workspace's stored key pays. `byok` is decided
  server-side from the stored key, never from the request (`tasks.py:486-490`).

The single most important fact for pricing: **there are no plan tiers in the code.**
No table, column or setting holds a plan, a tier or an entitlement (grep for `plan`,
`tier`, `subscription`, `stripe` in `mytutoros/platform/` finds nothing). Every limit is
resolved per member, per workspace or per installation. A two-tier product needs a plan
field that does not exist yet.

## A. One agent run: the loop budget

`run_limits.SPECS` (`monolith/application/mytutoros/platform/agent/run_limits.py:55-95`).
Defaults are per task kind; `build` covers `builder_chat`, `assist_block`, `assist_quiz`
and `course_build` (`run_limits.py:105-114`). Each column below says which cap applies:
`SPECS.ceiling` is the platform-key cap for a billable field, while token and character
fields also follow the selected model (note after the table).

Scope for sections A–C: the defaults are **per installation** (a code default, or an
operator's `PLATFORM_AGENT_*` env value); a saved value is **per member** or **per
workspace**, and one run resolves member row → workspace row → kind default
(`run_limits.py:451-475`). A member's own billable value applies only when their own key
pays; input sizes and counts are theirs either way.

| Limit | Default (chat) | Default (build) | Cap, platform key | Cap, own key | Enforced in | Changed by | What the person sees |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `max_output_tokens` (per model call, sent as `max_tokens`) | 5,000 | 16,000 | 32,000 | model's max output, ≤128,000 | `loop.py:962`, `SPECS` | member (own key only) or workspace admin | turn stops; run stored as `budget_exhausted` |
| `max_tool_calls` (one run) | 40 | 40 | 100 | 500 | `loop.py:253-257` | member (own key only) or workspace admin | run ends with `budget_exhausted`; chat falls back to "The tutor could not answer. Please retry." |
| `seconds` (wall clock, one run) | 180 | 300 | 600 | 3,600 | `loop.py:1130-1139` | member (own key only) or workspace admin | `budget_exhausted`, reason `time` |
| `max_total_tokens` (one run) | 60,000 | 120,000 | 200,000 | model's context, ≤2,000,000 | `loop.py:529-533` | member (own key only) or workspace admin | `budget_exhausted`, reason `tokens` |
| `max_cost_usd` (one run, settled) | $0.10 | $1.00 | $10.00 | not applied | `policy.py:128-129` | workspace admin or member (API only; member's value only on BYOK) | "Agent budget exceeded" (HTTP 429) |
| `task_timeout_seconds` (legacy tool-free host) | 40 | 40 | 600 | 3,600 | `policy.py:81`, `as_policy()` | workspace admin | turn fails at timeout |
| `completion_max_tokens` (quiz, LangGraph, titles) | 8,192 | 8,192 | 32,000 | model's max output, ≤128,000 | `provider.py:20`, `run_limits.py` | workspace admin | completion truncated or refused |
| `completion_timeout_seconds` | 120 | 120 | 600 | 1,800 | `run_limits.py:157-170` | workspace admin | completion timeout |

The token and character caps are also bounded by the selected model: a 128k-context,
16k-output model (for example `gpt-4o-mini`) keeps 128,000 tokens per run and 16,384
output per call even on the platform key (`provider_catalog.py:29-42`). The columns above
show the ceiling a large-context model reaches, not what every model gets.

What a person can change from the app, as opposed to the API: the Settings screen offers
four run limits (output tokens, tool calls, seconds, total tokens), two input sizes
(message length, context size) and daily tasks (`AgentRunLimitsCard.tsx:20-29`). Every
other row in sections A–C is API-only for a workspace admin.

Notes that matter for a pricing page:

- A platform-key run keeps the conservative `SPECS` ceiling **even if the selected model
  could do more** (`run_limits.py:211-212`, `227-228`). "Unlimited with the model of your
  choice" is false on the platform key: 32k out, 200k tokens, 100 tool calls, 600 s and
  $10 per run are hard ceilings until the code changes.
- `max_cost_usd` is checked when the run settles (`policy.py:111-129`), not while it
  runs. One run can overspend its own cap ($0.10 chat, $1.00 build, $10 platform maximum)
  and only then be refused. The queue's reservation covers tokens, not money
  (`tasks.py:266-277`).
- The `seconds` cap is also the `asyncio.wait_for` timeout, so a timeout ends the run even
  if tokens remain.

## B. One request: text and shape

`run_limits.SPECS` again, plus the pydantic rails in `policy.py:52-73`.

| Limit | Default | Cap | Enforced in | Changed by | Message |
| --- | --- | --- | --- | --- | --- |
| `prompt_max_chars` | 4,000 (build 16,000) | 32,000 — the pydantic field is the real bound (`policy.py:57`) | `tasks.py:492-499`, `policy.py:56-58` | workspace admin; member's own value is local, not billable | "Prompt is longer than this workspace allows" |
| `message_max_chars` | 8,000 (build 16,000) | 32,000 (`policy.py:59-61`) | `tasks.py:492-499` | same | "Message is longer than this workspace allows" |
| `max_input_chars` (legacy host) | 24,000 | model window ×4, ≤4,000,000 | `gateway.py:655`, `policy.py:83` | workspace admin | "Authorized context exceeds the input budget" |
| `context_max_chars` (course context sent) | 12,000 | model window ×4, ≤4,000,000 | `loop.py:820-823` | workspace admin | context truncated with `[course data truncated]` |
| `context_max_total_chars` | 24,000 | model window ×4, ≤4,000,000 | `run_limits.py:134-144` | workspace admin | context truncated |
| `home_context_max_chars` | 11,000 | model window ×4, ≤4,000,000 | `adapters.py:325`, `660` | workspace admin | context truncated |
| `history_max_messages` | 8 | 200 | `langgraph_runner.py:189` | workspace admin | older turns dropped |
| `history_max_message_chars` | 4,000 | model window ×4, ≤4,000,000 | `run_limits.py:134-144` | workspace admin | message truncated |
| `max_quiz_blocks` (one `quiz.generate`) | 10 | 100 | `tools/builder.py:625-664`, `tasks.py:1092` | workspace admin | "count must be between 1 and N." |
| `max_remembered` (facts per reply) | 3 | 50 | `memory_recorder.py:46-47`, `policy.py:180-194` | workspace admin | "Only N facts can be remembered in one reply." |
| `block_ids` per request | — | 20 | `policy.py:67` | fixed | request rejected |
| `types` per request | — | 10 | `policy.py:73` | fixed | request rejected |
| `quiz count` in the request | — | 50 | `policy.py:72` | fixed | request rejected |
| `ask_user` options | — | 5 (question ≤2,000 chars) | `policy.py:197-215` | fixed | card rejected |
| proposal `ops` | — | 200 (summary ≤2,000 chars) | `policy.py:171-175` | fixed | proposal rejected |
| non-write assistant output | — | 32,000 chars of JSON | `policy.py:231-232` | fixed | "Invalid assistant output" |
| API key length | — | 4,000 chars | `settings_service.py:40`, `808` | fixed | validation error |
| memory consolidation input | 12,000 chars | 12,000 | `config.py:249-253` | operator | input truncated |

## C. One course build

`run_limits.py:81-94`. A build is **one** task row (`course_build.py:1228-1240`), so it
counts as one daily task, but it spends its own much larger budget.

| Limit | Default | Cap | Enforced in | Changed by | Message |
| --- | --- | --- | --- | --- | --- |
| `build_lesson_concurrency` | 3 | 16 | `course_build.py`, `run_limits.py:166` | workspace admin | lessons queued, not refused |
| `build_lesson_max_tokens` | 100,000 | platform 200,000 / own key model context ≤2,000,000 | `course_build.py:839` | workspace admin | lesson ends `budget_exhausted` |
| `build_lesson_max_tool_calls` | 60 | platform 120 / own key 500 | `course_build.py:869` | workspace admin | lesson ends `budget_exhausted` |
| `build_lesson_seconds` | 600 | platform 900 / own key 3,600 | `course_build.py:762` | workspace admin | lesson ends `budget_exhausted` |
| `build_total_tokens` | 1,500,000 | 5,000,000 | `course_build.py:448-458`, `1168` | workspace admin | build stops; "Out of budget for this lesson" in the build panel |

A 1.5M-token default build is roughly 25 default chat turns of tokens. On the platform
key that is a real cost event against a $1.00/day per-user cap: the cap is evaluated when
a task starts and again when it settles, so a build that starts under the cap can pass it
while it runs.

## D. Daily and product-wide spend

Resolved in `config.py:231-247` and `tasks.py:294-425`. These are installation settings;
none of them can be set from a plan, and only `daily_tasks` reads the workspace/member row.

| Limit | Default | Scope | Enforced in | Changed by | Message |
| --- | --- | --- | --- | --- | --- |
| `daily_tasks` | 20 (cap 2,000) | per member, rolling 24 h; BYOK tasks do not count | `tasks.py:294-338`, `run_limits.py:501-526` | workspace admin (workspace row); member only on BYOK | "You have reached today's tutor limit (20 messages); it resets in N h." |
| `PLATFORM_AGENT_DAILY_USD` | $1.00 | per member, rolling 24 h, platform-key spend only | `tasks.py:341-373` | operator (env) | "Daily assistance limit reached" |
| `PLATFORM_AGENT_DAILY_TOKENS` | 400,000 | per member, rolling 24 h, platform-key tokens | `tasks.py:341-373` | operator (env) | "Daily assistance limit reached" |
| `PLATFORM_AGENT_GLOBAL_DAILY_USD` | $15.00 | every tenant, rolling 24 h | `tasks.py:387-417` | operator (env) | "Service assistance limit reached" |
| `PLATFORM_AGENT_GLOBAL_MONTHLY_USD` | $200.00 | every tenant, UTC calendar month | `tasks.py:418-425` | operator (env) | "Service assistance limit reached" |

`allow_platform_key` (`settings_service.py:177-180`, `turn_credentials.py:46-86`) is the
one operator-wide switch that changes who pays: when false, a member without a stored key
cannot run at all. It is global, not per plan.

## E. Uploads and storage

| Limit | Default | Scope | Enforced in | Changed by | Message |
| --- | --- | --- | --- | --- | --- |
| `PLATFORM_MAX_ASSET_BYTES` | 25 MiB per file | per upload, read while streaming | `assets/router.py:36-51` | operator (env; absent from `.env.example`) | "Asset too large" |
| `PLATFORM_MAX_USER_ASSET_BYTES` | 200 MiB | per member on a personal tenant, per workspace on an organization tenant (`assets/service.py:51-68`) | `assets/router.py:40-46`, `assets/service.py:71-84` | operator (env) | "Storage quota exceeded" |
| `PLATFORM_UPLOADS_PER_MINUTE` | 20 | per member | `assets/router.py:35` | operator (env) | "Too many attempts. Try again later." |
| Caddy `request_body max_size` | 32 MB | per request body | `monolith/deploy/Caddyfile:59-60` | operator | Caddy's own 413, not app JSON |

There is no per-message attachment cap and no attachment count: the platform app has no
chat-attachment model at all (grep for `attachment` in `mytutoros/platform/` finds only
the download `Content-Disposition` and the tool-free gateway refusing `context.attachments`
at `gateway.py:237-243`). Uploads are course assets, so the numbers above are the whole
upload story. A 200 MiB quota is one number, not a tier — a larger quota for a paid plan
needs a plan-aware quota, which does not exist.

## F. Rate limits

`ratelimit.py` is a Redis fixed window. A missing Redis is a 503 at these routes, not an
allow (`ratelimit.py:108-118`).

| Route or action | Limit | Window | Key | Enforced in | Message |
| --- | --- | --- | --- | --- | --- |
| Anonymous session creation | 600 | 1 h | client IP | `identity/router.py:153-160` | "Too many attempts. Try again later." |
| Sign-up | 5 | 1 h | client IP | `identity/router.py:193` | same |
| Sign-in attempts | 10 | 15 min | client IP | `identity/router.py:222` | same |
| Sign-in failures (per email) | lock after 10, then 1 s doubling to 30 s | 15 min counter | email digest | `identity/router.py:235-240`, `ratelimit.py:12-18` | "Too many attempts" with `retry_after_seconds` |
| Verification email | 3 | 1 h | user | `identity/router.py:352` | same |
| Password recovery | 5 | 1 h | email digest | `identity/router.py:372` | same |
| Invites sent | 20 | 24 h | user | `sharing/router.py:78` | same |
| Invite state reads | 60 | 1 min | client IP | `sharing/router.py:98` | same |
| Agent tasks started | 30 | 1 h | user | `agent/router.py:144`, `252` | same |
| Concurrent task streams | 4 | live count | user | `agent/router.py:33-41`, `201` | "Too many open task streams" |
| Settings connection test | 10 (user) / 60 (tenant) | 1 h | user / tenant | `settings_router.py:25-27`, `168-169` | same |
| Course draft operations | 120 | 1 min | user | `courses/router.py:104` | same |
| Public catalog reads | 120 | 1 min | client IP | `catalog/router.py:58` | same |
| Uploads | 20 | 1 min | user | `assets/router.py:35` | same |

The sign-in failure lock is a *delay*, not a 15-minute lockout: after the tenth failure the
eleventh waits 1 s, the twelfth 2 s, and so on to 30 s. The failure counter itself expires
after 15 minutes.

## G. Safety rails that are not settings

From `run_limits.py:97-102` and the modules it names. Nobody can raise these; they bound
one call or one stream.

| Rail | Value | Enforced in |
| --- | --- | --- |
| Parallel tool calls per round | 15 | `runtime/agentic/tool_dispatch.py:53`, `152-161` |
| One event stream | 600 s | `agent/events.py:89`, `306-338` |
| Pending gateway events | 200 | `agent/gateway.py:95`, `107-131` |
| Provider model-list body | 1,000,000 bytes | `agent/provider.py:24`, `199` |
| Course package entries | 1,000 | `assets/coursepkg.py:16`, `45` |
| Course package manifest | 1 MiB | `assets/coursepkg.py:17`, `50` |
| Course package compression ratio | 200:1 | `assets/coursepkg.py:18`, `53` |
| ZIP central directory | 1,000,000 bytes | `zip_bounds.py:8-37` |
| Profile block sent with every run | 600 chars (0 turns it off) | `config.py:182-185` |

**Count: 61 distinct enforced limits**, in 62 table rows across the seven sections (8 run,
18 request/shape, 5 build, 5 daily, 4 upload, 13 rate, 9 safety rails; the per-minute
upload rate appears in both the upload and rate tables). Every row names the file that
refuses the request; a value that is only stored and displayed is listed in the gaps
below, not here.

## Free vs paid, using only limits that exist

There is one honest axis in the code today: **who pays for the tokens**.

| | Platform key | Own key (BYOK) |
| --- | --- | --- |
| Messages per day | 20, workspace may raise to 2,000 | not counted |
| Tokens per day | 400,000 | not counted |
| Tokens per run | 200,000 | model context, ≤2M |
| Output per call | 32,000 | model max, ≤128k |
| Tool calls per run | 100 | 500 |
| Wall clock per run | 600 s | 3,600 s |
| USD per run | $10.00 | no USD cap |
| Storage | 200 MiB per account | 200 MiB per account |

The token and output numbers are the platform-key ceilings on a model that large; a
smaller model lowers them (section A).

A defensible free plan, stated only with numbers that are enforced: **20 messages a day,
60k tokens a turn, 5k output, 40 tool calls, 180 s, on the platform key, 200 MiB of
storage** — as shipped, and a workspace admin can raise those defaults up to the caps
above. A paid plan cannot promise more on the platform key without a code change,
because the caps in section A are hard ceilings; what a paid plan *can* sell today is
"bring your own key and your own limits", which already works and already removes the
daily counters. Anything else (more storage, more messages on the platform key, higher
per-run caps, priority, seats) needs a plan column first.

Do not write a price, a currency or a discount from this document: price is the owner's
decision and no billing code exists.

## Landing claims, quoted and checked

`landing/index.html` at this commit. There is **no pricing copy at all** — no plan names,
no numbers, no currency, no "free forever", no "unlimited". That is the main finding for
S4: the pricing page does not exist yet, so nothing on the site can contradict the code
except the availability claims below.

| # | Claim (quoted) | Verdict |
| --- | --- | --- |
| 1 | "Coming soon. MyTutorOS is pre-release. There is no downloadable app yet." | **Supported.** No GitHub releases exist (`gh release list` is empty), and the only tags are `v0.1.0` and `monolith-final`. |
| 2 | "Four things the product does today." | **Not supported as written.** Two of the four cards describe the desktop build, and the page itself says no installer exists. A visitor cannot do those things today. |
| 3 | "An agent teaches each lesson in a focused chat, quizzes you on it, and reads back your completions and scores." | **Supported.** `learner_chat` holds `quiz.present`, `quiz.grade`, `progress.mark`, `quiz.check`; `home_chat` holds `progress.read` (`loop.py:65-101`). |
| 4 | "Creators build courses with an agent that drafts lessons, quizzes and exercises." | **Supported.** `course_build` is a real task kind with its own budget (`run_limits.py:113`, `course_build.py`). |
| 5 | "In the desktop version the database, logs and secrets stay in a folder on your own Windows PC; only the AI provider you choose receives your messages." | **Supported by the desktop code, unreachable for a visitor.** `desktop/README.md:48-64` puts PostgreSQL, logs and `secrets/desktop-secrets.json` under `%APPDATA%\MyTutorOS\home`; no third-party analytics exists in `mytutoros/platform/`; Langfuse is off by default (`agent/tracing/__init__.py:3-6`). But no build is released. |
| 6 | "Enter your own provider key in Settings under AI agent; the desktop version seals it with a key generated on your machine." | **Supported.** The "AI agent" settings page and key card exist (`AgentSettingsSection.tsx:221`, `AgentKeyCard.tsx`); the desktop generates a 32-byte key per home (`desktop/src/secrets.js:26`) and seals with AES-GCM (`keyvault.py`). |
| 7 | "View the project on GitHub" | **Stale at the time; fixed since.** The check found the repository private (`gh repo view`: `"visibility":"PRIVATE"`), so a public visitor would get a 404. The repository has been public since 2026-12-09 (`nguyenhoanhson797/my-tutor-os`, visibility PUBLIC), so the link now works for any visitor. The current `landing/index.html` carries no GitHub link or "View the project" text at all, so there is nothing left to fail on this row. |
| 8 | "Nothing here can be downloaded yet, and no dates are set." | **Supported.** |
| 9 | "For Windows. It runs MyTutorOS on your own computer. No installer has been released yet." | **Supported.** `desktop/` has `electron-builder.yml` but no published artifact. |
| 10 | "Use MyTutorOS in your browser on servers we run. Not available yet." | **Unverified, not contradicted.** `monolith/deploy/` has a free-tier runbook; I did not check a live host. |
| 11 | "Contact: to be confirmed before launch." | **Honest placeholder**, no claim. |

**Unsupported landing claims: 1** (#2). Row #7 ("View the project on GitHub")
was unsupported when this note was written (then private) and is no longer
present on the page: the repository has been public since 2026-12-09 and the
current landing page carries no GitHub link. Plus 1 unverifiable (#10).
**Unsupported pricing claims: 0, because there is no pricing copy to check.**

## Promised or documented but enforced nowhere

1. **Workspace spend caps.** `PUT /agent/settings` accepts `limits.tenant.daily_usd`,
   `monthly_usd` and `daily_tokens` (`settings_service.py:42-58`), the screen saves them
   and says "Caps saved. Usage already counted is not reset." (`AgentLimitsCard.tsx:125`),
   but `tasks.py:364` reads `PlatformSettings.agent_daily_*` from the environment. The
   screen's own comment says it: "Caps are stored here but not applied to turns"
   (`AgentLimitsCard.tsx:60-62`). Saved caps are display-only.
2. **The operator ceiling row.** `AgentPolicySettings(scope="global")` stores
   `daily_usd` / `monthly_usd` / `allow_platform_key`
   (`models.py:196-199`); the settings view shows it read-only
   (`AgentLimitsCard.tsx:237-255`). Only `allow_platform_key` is enforced; the two money
   fields are not read by `tasks.py`.
3. **`LIMITS_FALLBACK_ENABLED`.** `docs/blueprint/21_SCALE_ARCHITECTURE.md:42` says it
   must be false in production. No code reads the name (grep across `monolith/` returns
   nothing).
4. **The $50 global default.** The same line of `21_SCALE_ARCHITECTURE.md` says the global
   daily USD cap defaults to $50; the code default is $15.00 (`config.py:242-244`).
5. **Write-path rate limits.** `docs/blueprint/18_ROADMAP_TO_REAL_USERS.md:185` (P3.2)
   promises limits on "learning writes, course create/publish, reviews/reports, paths/org
   writes". Only course draft ops (120/min) and public catalog reads exist.
6. **A billing plan and a user-visible quota.**
   `docs/blueprint/01_PRODUCT_REQUIREMENTS.md:32` and `:133` describe them. The platform
   app has no billing module (grep for `stripe`, `billing`, `subscription` in
   `mytutoros/platform/` finds only the per-task `billing` usage key) and no quota screen;
   the only quota a person sees is the daily-task or storage refusal.
7. **Per-plan storage.** The 200 MiB quota is one env value
   (`config.py:112-120`), applied to every account; no plan changes it.
8. **`docs/operations/ENV_VARIABLES.md` completeness.** It documents
   `PLATFORM_MAX_USER_ASSET_BYTES` and `PLATFORM_UPLOADS_PER_MINUTE` but not
   `PLATFORM_MAX_ASSET_BYTES` (25 MiB), the global caps
   (`PLATFORM_AGENT_GLOBAL_DAILY_USD`, `PLATFORM_AGENT_GLOBAL_MONTHLY_USD`), or any
   `PLATFORM_AGENT_*_CEILING` value that `run_limits.py:148-173` reads. Those caps are
   real and undocumented.

## The three to fix first

1. **Make the saved caps bind, or remove the fields.** A settings screen that reports
   "Caps saved" for numbers nothing reads is the single biggest risk to a pricing page:
   the moment a page says "workspace spend limit", the code must enforce it. Smallest
   credible fix: read the tenant/user rows in `_enforce_daily_caps` (they are already
   loaded for `daily_tasks`) and fall back to the env value; add one test that a saved $5
   tenant cap refuses at $5, not at $1.
2. **Publish the platform-key ceiling as the plan's ceiling.** 20 messages/day, 200k
   tokens/run, 32k output, 100 tool calls, 600 s, 200 MiB. Until those numbers move, no
   page may promise more on the platform key. If a paid tier must exceed them, the change
   is to `SPECS[...].ceiling` plus a plan-aware rail — not to the page.
3. **Fix the two landing claims.** Remove or reword "Four things the product does today"
   (say what a visitor can do today: nothing downloadable yet, desktop in progress).
   The other one, the GitHub link, is no longer a problem: the repository has been
   public since 2026-12-09 and the landing page no longer links it. Both are one
   line each and do not depend on anything else.

## Not covered here

- Live deployment: no check of mytutoros.com, DNS, mail relay or the hosted profile.
- Desktop behaviour at runtime: read from `desktop/src/*` and `desktop/README.md`, not
  executed.
- Payouts, tax, invoices, refunds and dunning: no code exists in the platform app, so
  there is nothing to map.
- Whether any of these numbers is the *right* number for the business: that is the
  owner's call, not a code question.
