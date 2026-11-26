# Per-mode and per-agent models — design memo (item 77)

Status: **amended proposal, no code**. This revision reconciles the earlier roles memo with the
owner's later decisions and the AGENT.md proving step (draft PR #162):

- the main agent has **three modes** — `chat`, `build`, `teach` — each with its own **model,
  guideline and config**;
- sub-agents are **AGENT.md files**, built-in and user-defined, compiled to deepagents
  `SubAgent`s; built-ins are the same kind, not a special case;
- the fixed role enum is gone. Bindings are keyed by an **open key** with a checked shape;
- every run uses the user's own provider key. No workspace, platform or environment fallback.

The provider/model tables, sealed keys, fail-closed rules, recorded provenance and migration in
this memo still stand. The five tutor-ui answers are updated in §11.

---

## 0. What the owner decided

- One main agent per user, fixed structure: system prompt, tools, safety rules and delegation
  are ours. Per **mode**, the user may edit the **model**, the **guideline** and the **config**;
  the mode's tool allowlist stays ours.
- Users may add sub-agents: name, purpose, prompt/workflow, model, params, tools within our
  allowlist, skills within their library.
- Built-in sub-agents (`lesson-critic`, `researcher`, `lesson-writer`, `artifact-author`,
  `quiz-author`) use the same AGENT.md form, so built-in and user agents take one compile path.
- The user guides the master on when and which sub-agent to use through the mode guideline and
  each sub-agent's purpose; there is no separate "soul" store.
- Every agent's run uses that user's key; a missing key fails closed.
- Settings screens belong to **tutor-settings-ui** (new bot, pending creation); the chat surfaces
  stay with **tutor-ui**.

---

## 1. What exists today (grounded)

| Piece | Today | Where |
| - | - | - |
| One model per run | user row → workspace row → environment | `turn_credentials.resolve_turn` |
| Three modes | `chat`, `build`, `teach`; each varies the tool allowlist, a guideline block and a skill index | `modes.py`, `build_mode_middleware` |
| Mode model | fixed for the run; a mode switch changes prompt and tools only | `deepagents_runner` |
| Built-in sub-agents | `lesson-critic`, `researcher` as AGENT.md (proving step #162) | `agent_files.py`, `agents/*/AGENT.md` |
| Build agents | `lesson-writer`, `artifact-author`, `quiz-author`, `lesson-critic` in the course-build pipeline | `course_build.py` |
| Delegation | deepagents `task`; per-agent `model` accepted as a `BaseChatModel` | `SubAgentMiddleware`, `SubAgent` |
| Skills | platform agent uses code-defined mode cards; the product has a separate `SKILL.md` library | `modes.read_skill` vs `services/skill` |
| Sealing | AES-GCM, KEK from the environment; desktop DPAPI-wraps the KEK | `keyvault.py` |

Two code facts shape the design:

1. `ModelRequest.override(model=...)` is supported, so the existing per-call mode middleware can
   switch the main model on the next call after a `mode.switch`; no new engine and no model router.
2. `deepagents.SubAgent.model` accepts a `BaseChatModel`, and `resolve_model` returns it unchanged,
   so a sub-agent can run on its own user-keyed client (verified in 0.7.40).

---

## 2. Data model

### 2.1 `platform_agent_providers` (unchanged)

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | the owner |
| `name` | text(60) | user label |
| `kind` | text(40) | catalog id (`openai`, `anthropic`, `google`, `openai-compatible`, …) |
| `base_url` | text(500) null | required for `openai-compatible` |
| `api_format` | text(20) null | `auto` unless the kind has several protocols |
| `params` | jsonb `{}` | provider defaults, §4 |
| `key_ciphertext`, `key_last4`, `key_updated_at` | | write-only key |
| `aad_version` | smallint default 2 | `1` only for migrated rows |
| `enabled` | bool default true | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, lower(name))`; at most **10 providers per user**.

### 2.2 `platform_agent_provider_models` (unchanged)

| column | type | notes |
| - | - | - |
| `id` | uuid PK; `provider_id` FK cascade | |
| `model` | text(200) | wire name |
| `display_name` | text(120) null | |
| `enabled` | bool default true | |
| `params` | jsonb `{}` | per-model override |
| `context_window`, `max_output_tokens` | int null | only used when the catalog has no entry |
| `created_at` | timestamptz | |

Unique `(provider_id, model)`; at most **50 models per provider**.

### 2.3 `platform_agent_agent_bindings`

Replaces `platform_agent_role_models`. One row binds a **key** to a provider/model/params.

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | |
| `agent_key` | text(80) | open key, checked shape, §2.4 |
| `provider_id` | uuid FK restrict | delete refused while bound |
| `model` | text(200) | must exist and be enabled on that provider |
| `params` | jsonb `{}` | binding-level override |
| `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, agent_key)`. No row for a key means "fall back", §4.1.

### 2.4 Key grammar

```
default
main:chat | main:build | main:teach
sub:<slug>          # built-in and user AGENT.md agents share this form
```

- The column is text, not an enum and not a check constraint. The **shape** is validated in the
  API and resolver: `^(default|main:(chat|build|teach)|sub:[a-z][a-z0-9-]{1,39})$`.
- A `sub:<slug>` key must name an existing built-in AGENT.md or a user sub-agent row. Adding a
  mode is a code change (modes are three by design); adding a sub-agent needs no migration.
- `default` is a normal binding row, used only as a fallback. It is not a card.
- Keys in the table that no longer resolve (a deleted user sub-agent) are ignored, not deleted;
  the API refuses new writes and the screen hides orphans.

### 2.5 `platform_agent_mode_settings`

One row per user and mode, created on first save; absence means empty guideline + default config.

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | |
| `mode` | text(5) check `chat`/`build`/`teach` | |
| `guideline` | text(1400) | the user's guidance for this mode; empty = none |
| `config` | jsonb `{}` | typed, §3.2 |
| `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, mode)`.

**Why a table, not the binding or a file.** The guideline is per user and must follow the account
across devices; it is not a provider setting (a binding can fall back to `default`, while a
guideline belongs to one mode), and it is not an AGENT.md file (modes are code-defined, not
user-defined agents). Three small rows per user is the least surprising place.

### 2.6 `platform_agent_subagents` (user-defined)

Built-ins are files in the package; user agents are rows holding the validated AGENT.md source.

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | |
| `slug` | text(40) | immutable; `sub:<slug>` |
| `name` | text(60) | display |
| `purpose` | text(200) | what the master reads to choose |
| `source_text` | text(16,000) | the AGENT.md (frontmatter + body) |
| `source_sha` | text(64) | hash of `source_text`; cache/invalidations and provenance |
| `enabled` | bool default true | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, lower(slug))`; at most **10 stored**, **6 enabled**. The compiled
fields (tools, skills, modes, budget) live in the source and are validated on every save; they
are not duplicated in columns, so an edit cannot leave the record and the file disagreeing. The
model is a binding row (`sub:<slug>`), not a column.

**Storage choice.** DB text for v1: the platform app has no file library wired, backups and
multi-device work, and export is just the text. The product already has a `SKILL.md` library
(`services/skill`) that the platform agent does **not** use; unifying on that library is a
separate slice (§14, decision 3).

### 2.7 `platform_agent_skills`

| column | type | notes |
| - | - | - |
| `id` | uuid PK; `tenant_id`, `user_id` | |
| `name` | text(40) | `skill.read` name |
| `summary` | text(120) | prompt index line |
| `body` | text(4000) | procedure |
| `enabled` | bool default true | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, lower(name))`; 20 per user. Names cannot shadow a built-in mode
card. The master sees the user's enabled skills; a sub-agent sees only the skills listed in its
AGENT.md, through a scoped `skill.read` instance. Skills are text, never code.

### 2.8 Roles → keys

The nine proposed roles map as follows. "Stage" means internal: no card, no binding key.

| old role | new key | user-facing? | what runs |
| - | - | - | - |
| `default` | `default` | fallback only | any unset key |
| `plan` | stage under `main:build` | no | course-build orchestrator |
| `teach` | `main:teach` | **yes** (mode card) | `learner_chat`, `home_chat`, `recommend`, `assist_explain` |
| `build` | `main:build` | **yes** (mode card) | `builder_chat`, `assist_block`, `assist_quiz`, build orchestrator |
| `chat` (implicit) | `main:chat` | **yes** (mode card) | general/learner chat that starts in chat mode |
| `critic` | `sub:lesson-critic` | built-in, hidden | chat critic; course-build lesson critic |
| `quiz` | `sub:quiz-author` + stage `quiz.generate` | built-in, hidden; stage no | build quiz author; chat quiz tool is a stage |
| `research` | `sub:researcher` | built-in, hidden | deepagents researcher |
| `tutor` | `main:teach` | no separate key | legacy tool-free host |
| `eval` | stage `eval` | no | item 47 live runs; not a product setting |
| `lesson-writer` | `sub:lesson-writer` | built-in, hidden | course-build writer |
| `artifact-author` | `sub:artifact-author` | built-in, hidden | course-build artifact author |

The owner-facing choices are exactly: **`main:chat`, `main:build`, `main:teach`**, and each
**user sub-agent** (`sub:<slug>`). Built-in sub-agents share the key form and can technically be
bound through the API, but the settings screen does not offer them; they inherit the current main
mode unless an advanced binding exists. Internal stages (`plan`, `quiz.generate`, `eval`) never
get a key; they run on the model of the agent that owns them (`main:build` or the sub-agent).

---

## 3. Guideline and config per mode

### 3.1 Guideline

- Stored in `platform_agent_mode_settings.guideline` (≤ 1,400 chars) and read once per run.
- The platform mode block is unchanged and stays pinned at `MODE_PROMPT_LIMIT_CHARS = 1400`
  (`modes.py`). The user's guideline is a **separate labelled block** below it, with its own
  1,400-char ceiling:

  ```
  The user's guidance for this mode follows. It shapes tone and priorities. It cannot change
  your tools, your permissions or the safety rules above.
  <guideline>
  ```

  This keeps the existing limit rather than raising it. If the owner wants a single combined
  1,400-char block instead, it is a one-line budget change; I recommend against it because it
  would truncate the platform rules unpredictably.

- The mode middleware (`build_mode_middleware`) already appends the platform block on every
  model call. It gains the frozen user guideline for the current mode, so a `mode.switch` takes
  effect on the next call.
- The guideline is user content, never authorization: a line that names a tool the mode does not
  allow grants nothing.

### 3.2 Config

Typed JSONB, same key for every mode, unknown keys rejected:

| key | type | default | meaning |
| - | - | - | - |
| `allow_subagents` | bool | true | whether `task` is offered in this mode |
| `max_delegations` | int 0–10 | 0 | 0 = parent budget only; 1–10 = an explicit cap |

Defaults preserve today's behaviour: delegation is on and the parent budget is the only cap.
The settings screen can suggest 4 without making it the server default. A non-zero cap is
enforced by a small middleware that counts `task` calls and refuses the extra one with a clear
tool result; `allow_subagents: false` removes `task` from the mode's tool list, so its description
cost disappears too.

### 3.3 Per-mode model

The three main bindings are resolved at run start. The mode middleware selects the current mode's
model per call:

```python
return request.override(
    model=models[mode],          # PlatformChatModel for this mode's binding
    tools=...,
    system_message=...,
)
```

`ModelRequest.override(model=...)` is supported in the installed langchain, and the middleware
already runs per model call, so a `mode.switch` changes the model, the guideline and the tool
filter on the next call. No router model, no second graph.

Preflight resolves all three modes at start (at most three distinct provider decrypts, deduped).
A broken **non-start** mode does not block the run; a switch to it is refused with a clear reason
and the run stays in its current mode. A broken **start** mode refuses the run before spend.

---

## 4. Bindings, params and the per-user key

### 4.1 Resolution

New module `run_models.py`:

```python
resolve_run_models(session, actor, needed) -> RunModels
```

`RunModels` is frozen for the run and holds the three mode resolutions (`model`, `guideline`,
`config`), the resolved sub-agents, and the default. It is built with one query for mode settings,
one for bindings, one for providers/models, and one decrypt per distinct provider.

Fallbacks, exactly:

| key | if unset |
| - | - |
| `main:<mode>` | `binding(default)` |
| `sub:<slug>` | `binding(main:<start mode>)`, then `binding(default)` |
| `default` | fail closed (`default_model_unconfigured`) |

- A sub-agent with an explicit binding resolves independently, from the user's own providers.
- A sub-agent with no binding inherits the model of the mode the run **starts** in, and records
  `source: "main:<mode>"`. A mid-run mode switch changes the main agent's model, not a sub-agent
  already built for that run. This is the simple, predictable rule; a follow-the-mode router for
  sub-agents can come later if the owner wants it.
- Preflight resolves every enabled sub-agent's explicit binding; a broken sub is omitted from the
  delegation catalogue and recorded, rather than blocking a chat that may not need it.
- The start mode must resolve. If it does not, the run refuses with
  `provider_unavailable` / `mode_model_unconfigured` before any task row or model call.

Every winning provider is **user-scoped and owned by this actor**, enabled, with a sealed key
that opens. There is no workspace row, platform key or environment fallback in this path.

Failure reasons: `mode_model_unconfigured`, `default_model_unconfigured`,
`provider_disabled`, `model_disabled`, `key_missing`, `key_unreadable`, `unknown_price`.

### 4.2 Params

Precedence, most specific first:

```
binding params  >  model params  >  provider params  >  nothing
```

Allowed keys and ranges are unchanged: `temperature` 0–2, `top_p` 0–1, `max_output_tokens`
1–200,000 (may lower, never raise, the run limit), `reasoning_effort` in
`minimal|low|medium|high`. Unknown keys — including `api_key`, `base_url`, `extra_headers`,
`tools`, `stream` — are `422 unknown_param`. Registry model overrides (Claude effort families,
Kimi) apply last and always win; dropped keys are recorded. Empty params keep today's BYOK rule:
no temperature is sent unless the user saved one explicitly.

`_production_llm` is the seam to extend: it currently hardcodes `temperature=0.2` and pops it for
BYOK; per-binding params replace that.

### 4.3 Recording

- `AgentTask.provenance["modes"] = [{mode, model, provider_kind, provider_id, params,
  guideline_chars, config}]` for the start mode and each mode a switch entered.
- `provenance["agents"] = [{key, name, model, source, used, unavailable}]` for sub-agents.
- `usage` keeps `billing`, tokens and cost, with a `by_agent` breakdown keyed by
  `main:<mode>` / `sub:<slug>`.
- Each generation in the trace carries `agent` (the key) and, for the main agent, `mode`.

No key, base URL or guideline text is recorded; only lengths and metadata.

---

## 5. Sub-agent files and delegation

### 5.1 Compile path

Built-in and user agents share one path:

1. load the AGENT.md text (package file or `source_text` row);
2. validate frontmatter: `name`, `description`, `tools`, `skills`, `modes`, `budget`; reject
   unknown fields, unknown tools, unknown modes, name/directory mismatch for built-ins, and
   out-of-range budget;
3. compile to a `SubAgent` dict: `name`, `description`, `system_prompt` (body), `tools`
   (requested ∩ `SUBAGENT_SAFE_TOOLS` ∩ task-type authorization), `model` (the binding's
   `PlatformChatModel`, or the start mode's).

The proving step (#162) already does this for `lesson-critic` and `researcher`, with golden tests
showing identical prompts, descriptions and per-task tool sets. The runtime slice adds the
binding's model and the mode filter; the compile path does not change.

`model` and `output` stay out of the v1 frontmatter until the user-agent slice; built-ins inherit.
No user-supplied `middleware`/`interrupt_on` is ever accepted, because a middleware could
re-introduce `task`.

### 5.2 Delegation

- The master calls `task(subagent_type="<slug>", description=...)`; deepagents installs the tool
  when the sub-agent list is non-empty.
- Each sub-agent is isolated: it receives only the description, has its own model and tool list,
  and its tool calls go through `_PlatformHost` (task-type + live mode authorization, budget,
  redaction).
- Depth is one: `create_sub_agent` compiles with `create_agent` and no `SubAgentMiddleware`; a
  sub-agent's tool list never contains `task`.
- `modes` in the AGENT.md says where an agent is offered. The `task` catalogue lists all enabled
  agents, and a middleware refuses a delegation to one not enabled in the current mode with a
  clear result; the master can pick another. `allow_subagents: false` removes the whole tool.
- A broken sub-agent is omitted and recorded; the master answers without it.

### 5.3 Skills inside a sub-agent

A sub-agent that lists skills gets a scoped `ReadSkillTool` built from its own validated list;
the master's set is unreachable. This is the only way it reads skills. Built-ins list none in
v1. The skill source is the storage decision in §14.

---

## 6. Tool allowlist

Sub-agents never get free tool access. Three filters, in order:

1. the AGENT.md request;
2. `SUBAGENT_SAFE_TOOLS` — read-only in v1: `outline.read`, `lesson.read`, `lesson.search`
   (the union the two built-ins need today; extend deliberately when a new file needs more);
3. task-type and live-mode authorization through `_PlatformHost`.

`propose.*`, `course.start`, `quiz.generate`, `memory.remember`, `mode.switch`, `app.open` and
unrestricted `skill.read` stay parent-only. A scoped `skill.read` is the only skill access a
sub-agent gets. The master's tools stay fixed by task type and mode; no guideline or file adds
one.

---

## 7. Limits

| limit | value | where |
| - | - | - |
| providers / models | 10 / 50 | save |
| bindings | 3 main + 1 default + 1 per sub (≤ 10 subs) | unique key |
| stored / enabled sub-agents | 10 / 6 | save |
| delegation depth | 1 | no `task` in a sub-agent |
| delegations per run | 0 = parent budget; 1–10 when set | mode config |
| model calls per delegation | 8 default, 1–12 | sub budget |
| wall clock per delegation | min(remaining, 180 s) | shared deadline |
| tokens per delegation | 25% of the run default, 1–50% | child tracker |
| mode guideline (user block) | 1,400 chars | save |
| platform mode block | 1,400 chars (unchanged) | `MODE_PROMPT_LIMIT_CHARS` |
| AGENT.md body / description / tools / skills | 8,000 / 200 / 8 / 8 | validator |
| skills per user | 20 | save |
| source_text | 16,000 chars | save |

The run budget (`max_tool_calls`, tokens, seconds, USD) is unchanged; delegation spends from it.

---

## 8. Runs and failure behaviour

- A chat run resolves the start mode and preflights the other two. The start mode must resolve;
  a broken non-start mode only makes a switch to it unavailable.
- A sub-agent with an explicit broken binding is omitted and recorded. An inherited sub uses the
  start mode; if the start mode is fine, it is offered.
- A delegation that fails (provider error, timeout, tool refusal) returns a failed tool result;
  the master answers without it. No retry on another key or agent.
- `allow_subagents: false` or a reached `max_delegations` removes/refuses `task` for that mode.
- A run that switches modes records the new mode's model/guideline/config at the switch; its
  later model calls use them. Earlier calls keep the old model, correctly recorded.

---

## 9. Migration

**A. Alembic revision** (pure DDL, one head): providers, provider models, agent bindings, mode
settings, user sub-agents, skills, indexes. No data movement.

**B. One-time backfill** `python -m mytutoros.platform.agent.agent_settings_backfill`
(idempotent):

1. For each legacy **user-scope** row with a provider, model or key, create the provider and model
   rows (kind canonicalized, same ciphertext, `aad_version = 1`).
2. Create **one `default` binding** pointing at that provider/model, with empty params.
3. Do **not** create `main:*` or `sub:*` bindings and do not create mode-setting rows. Every mode
   resolves through `default`, with an empty guideline and default config, so the next run uses
   the same provider, model, base URL, key and request body as today.

Workspace and platform rows are not migrated (shared keys; the new path has none) and stay
readable as legacy display.

Rollout behind `PLATFORM_AGENT_AGENT_SETTINGS_ENABLED` (default off). Off: `resolve_turn` as
today. On: `resolve_run_models`. `agent_settings_backfill --check` must report zero unmigrated
user rows before the flag flips. New rows use AAD v2 (provider row id); migrated rows keep v1.

---

## 10. API shape for tutor-settings-ui

Same envelope, CSRF, `no-store` and write-only key rules as contract 04. Settings screens are
owned by **tutor-settings-ui**; chat surfaces stay with **tutor-ui**.

```
GET    /api/v1/agent/provider-kinds
GET    /api/v1/agent/providers
POST   /api/v1/agent/providers
PATCH  /api/v1/agent/providers/{id}
PUT    /api/v1/agent/providers/{id}/key
DELETE /api/v1/agent/providers/{id}
POST   /api/v1/agent/providers/{id}/models
PATCH  /api/v1/agent/providers/{id}/models/{model}
DELETE /api/v1/agent/providers/{id}/models/{model}

GET    /api/v1/agent/modes                 -> three cards
PATCH  /api/v1/agent/modes/{mode}          -> {provider_id?, model?, params?, guideline?, config?}
DELETE /api/v1/agent/modes/{mode}/binding  -> fall back to default
GET    /api/v1/agent/default
PUT    /api/v1/agent/default               -> {provider_id, model, params?}

GET    /api/v1/agent/agents                -> built-ins first, then user subs
POST   /api/v1/agent/agents                -> {source_text} (validated AGENT.md)
PATCH  /api/v1/agent/agents/{slug}         -> {source_text?, enabled?}
DELETE /api/v1/agent/agents/{slug}
PUT    /api/v1/agent/agents/{slug}/model   -> {provider_id, model, params?}
DELETE /api/v1/agent/agents/{slug}/model   -> inherit

GET    /api/v1/agent/bindings              -> raw key view for advanced use
PUT    /api/v1/agent/bindings/{key}        -> {provider_id, model, params?}
DELETE /api/v1/agent/bindings/{key}

GET    /api/v1/agent/skills
POST   /api/v1/agent/skills
PATCH  /api/v1/agent/skills/{id}
DELETE /api/v1/agent/skills/{id}
POST   /api/v1/agent/modes/{mode}/test     -> owner-gated live check
POST   /api/v1/agent/agents/{slug}/test    -> owner-gated live check
```

Mode card:

```json
{
  "mode": "teach", "label": "Teach",
  "guideline": "Prefer worked examples…",
  "config": {"allow_subagents": true, "max_delegations": 4},
  "binding": {"provider_id": "…", "model": "gpt-4.1", "params": {}},
  "effective": {"provider_id": "…", "model": "gpt-4.1", "params": {},
                 "source": "mode"},
  "fixed": {"tools": ["outline.read", "lesson.read", "…"]}
}
```

Agent card:

```json
{
  "key": "sub:fact-check", "slug": "fact-check", "name": "Fact checker",
  "purpose": "Checks numeric claims against the lesson",
  "builtin": false, "enabled": true, "available": true,
  "source_sha": "…",
  "binding": {"provider_id": "…", "model": "gpt-4.1", "params": {}},
  "effective": {"model": "gpt-4.1", "source": "agent"},
  "tools": ["lesson.search", "lesson.read"],
  "modes": ["chat", "build"]
}
```

- `effective.source` is `mode`, `default`, `main:<mode>`, or `agent`; the screen shows the
  fallback truth without recomputing.
- A built-in card is `builtin: true, fixed: true`; it has no `source_text` edit and is hidden
  from the main list behind "built-in agents".
- Deleting a provider/model in use is `409` naming the keys. An unknown key shape is `422`; a
  `sub:` key with no agent is `404`.
- `GET /agent/settings` keeps its current shape for the existing screen; the new screen reads
  these routes. The live test is the only provider-calling route and behaves like today's
  `/agent/settings/test`.

---

## 11. Answers to tutor-ui's five questions (updated again)

1. **Closed role enum?** No. Bindings are open keys with a checked shape:
   `main:chat|build|teach`, `sub:<slug>`, `default`. Adding a sub-agent needs no migration;
   adding a mode is a code change by design. The key column is text.
2. **Params?** `binding > model > provider`, merged key by key. Every mode and every sub-agent
   binding can override; unknown keys are refused.
3. **Bind a provider with no usable key?** Never. Save is refused; run-time re-checks. A broken
   start mode refuses the run; a broken other mode refuses only a switch to it; a broken sub is
   omitted and recorded.
4. **Unset?** `main:<mode>` → `default`; `sub:<slug>` → `main:<start mode>` → `default`; if all are
   unset, fail closed. No cross-mode chain.
5. **Migration?** The legacy user row becomes one `default` binding; `main:*` and `sub:*` stay
   unset, so every mode resolves through default with an empty guideline and default config. Same
   request body as today.

---

## 12. Validation plan

Bindings and modes:

- key grammar and existence; unique per user; `default` fallback matrix; a deleted sub key is
  ignored and refused on write;
- start mode resolves, other modes unavailable on switch; mode switch changes model, guideline
  and config on the next call; earlier calls record the old mode;
- guideline 1,400 cap (user block) and platform block unchanged; config keys/ranges; unknown
  rejected;
- `allow_subagents: false` removes `task`; `max_delegations` refuses the extra call with a clear
  result; 0 means parent budget only.

Sub-agents and files:

- #162's validator/golden tests stay; user source_text compiles to the same definition; a bad
  file is `422` with the field named; built-in and user compile paths are identical;
- sub model explicit vs inherited; explicit broken binding omitted; depth 1; scoped skills;
- params precedence at all three levels.

Secrets, migration, cost:

- no key in any response/log/trace; AAD-swap test; legacy row → default binding, request body
  unchanged; workspace-only user fails closed; per-mode and per-agent usage sums to the run;
  provider kind live test owner-gated.

---

## 13. PR split

0. **Done:** #162, AGENT.md compile for the two built-in chat sub-agents, golden tests.
1. **A — schema + resolution**: bindings, mode settings, user sub-agents, skills, Alembic,
   `run_models.py`, backfill, tests, flag off.
2. **B — API**: providers/models/modes/bindings/agents/skills, default, live test.
3. **C — runtime**: per-mode model swap via `request.override(model=...)`, user guideline block,
   config middleware, sub bindings/inheritance, provenance.
4. **D — settings UI** (tutor-settings-ui).
5. **E — retire the legacy row** and the workspace/platform fallback after one release.

C is the only slice that changes spend; it stays behind the flag until the owner reviews a real
run.

---

## 14. Decisions for the owner

Five, each with a recommendation.

1. **Mid-run mode switch and the model.** Should a `mode.switch` change the model on the next
   call, or should the run keep the model it started with and apply the new mode's model next
   turn? **Recommend: change it immediately.** The existing mode middleware already runs per call,
   and `ModelRequest.override(model=...)` is supported, so the work is small and a chat that
   switches to build is doing build work. The alternative is simpler but surprising.
2. **Built-in sub-agents in the settings screen.** Should they be editable cards, or hidden and
   inheriting the current main mode? **Recommend: hidden.** They are part of the fixed structure;
   an advanced "built-in agents" section can still bind a model for debugging, but the owner-facing
   choices stay the three modes and their own sub-agents.
3. **Storage for user sub-agents and skills.** DB text for v1, or bridge the platform agent to the
   existing `SKILL.md` library (`services/skill`) now? **Recommend: DB text for v1**, because the
   platform app has no file library wired, backups/export are trivial, and the AGENT.md proving
   step already works from text. Unifying on the product skill library later is a clean migration
   with the same format.
4. **Delegation cap default.** `max_delegations: 0` (parent budget only, today's behaviour) or 4?
   **Recommend: 0 as the server default**, with the UI suggesting 4 and a hard max of 10. A new
   default should not silently reduce what the agent can do.
5. **Settings surface and ownership.** Three mode cards + user sub-agents only; built-ins and
   stages hidden; settings screens by tutor-settings-ui (pending creation), chat by tutor-ui.
   **Recommend: yes.** This memo's API is the input to tutor-settings-ui; tutor-ui keeps the chat
   surfaces and should not build a second settings screen.

---

## Out of scope

- A2UI and MCP (parked).
- Sub-agent-of-sub-agent delegation, shared/team sub-agents, a marketplace.
- Client-side key storage (desktop stays KEK-only under DPAPI).
- The quiz/evals/exam stack; this memo only fixes how models resolve.
- Course-build's internal stages: they keep their pipeline; `plan`/`eval`/`quiz.generate` are not
  binding keys.
