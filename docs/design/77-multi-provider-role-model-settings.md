# Multi-provider, per-role model settings — design memo (item 77)

Status: **proposal, no code**. Written 2026-11-26 for the owner's approval. Nothing here is
implemented; the API section is the shape to agree with `tutor-ui` before either side builds.

Goal: a member may add several providers, several models per provider, typed params per provider,
and choose which model runs each role. Every run resolves its role against that member's own
providers and fails closed when a role has none. No shared or server key path.

---

## 0. What exists today (so the memo is grounded)

| Piece | Today | Where |
| - | - | - |
| Stored choice | **one row per scope** (`user` or `workspace`): provider, model, base_url, one sealed key | `platform_agent_model_settings`, contract 04 |
| Precedence | user row → workspace row → environment (`PLATFORM_LLM_*`), platform key only when an admin allows it | `model_settings.resolve_metadata` / `resolve_credential` |
| Turn credential | one `ResolvedTurn(provider, model, base_url, api_key, binding, billing)` per run | `turn_credentials.resolve_turn` |
| Call sites | label loop, tool-free host, LangGraph completion, course build, deepagents | `loop.py:922`, `tasks.py:843/1294`, `course_build.py:1390`, `deepagents_runner.py:689` |
| Sealing | AES-256-GCM, fresh nonce, AAD `tenant\|scope\|provider`; KEK from `PLATFORM_AGENT_KEY_ENCRYPTION_KEY` | `keyvault.py` |
| Desktop | the desktop never holds a provider key; it generates the **KEK** and DPAPI-wraps it (`Electron safeStorage`) | `desktop/src/secrets.js` |
| Engines | deepagents (default), label loop, LangGraph | `PLATFORM_AGENT_ENGINE` |
| Task types | `builder_chat`, `learner_chat`, `home_chat`, `recommend`, `assist_block/quiz/explain`, `course_build`; legacy `tutor`, `outline`, `draft_blocks` | `policy.py` |
| Sub-agents | `lesson-writer`, `artifact-author`, `quiz-author`, `lesson-critic` (course build); `lesson-critic`, `researcher` (deepagents) | `course_build.py:119`, `deepagents_runner.py:99` |

The single most important fact: **one model currently does everything.** Sub-agents, the critic,
quiz authoring and the learner chat all share the turn's resolved credential. Roles introduce
choice; they do not introduce new tools or new context.

---

## 1. Data model

Three new tables plus one binding table. All are **user-scoped** in v1: `tenant_id` + `user_id`,
never a workspace id. Workspace and platform keys stay on the legacy row for display only (see
§6), because the owner's decision is that the user's own key pays.

### 1.1 `platform_agent_providers`

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid, FK | the owner |
| `name` | text(60) | user label, e.g. "Work OpenAI" |
| `kind` | text(40) | catalog id: `openai`, `anthropic`, `google`, `openai-compatible`, … |
| `base_url` | text(500) null | required for `openai-compatible`; override otherwise |
| `api_format` | text(20) null | `auto` unless the kind has several protocols |
| `params` | jsonb `{}` | typed defaults for this provider, §3 |
| `key_ciphertext`, `key_last4`, `key_updated_at` | | as today |
| `aad_version` | smallint default 2 | `1` only for rows migrated from the legacy table, §4 |
| `enabled` | bool default true | a disabled provider can be kept for history |
| `created_at`, `updated_at` | timestamptz | |

Constraints: unique `(tenant_id, user_id, lower(name))`; `kind` must be in
`provider_catalog` for this deployment (the catalog is already environment-narrowable); at most
**10 providers per user** (cap enforced at write, same style as other rails).

### 1.2 `platform_agent_provider_models`

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `provider_id` | uuid FK cascade | |
| `model` | text(200) | the wire name, e.g. `gpt-4.1` |
| `display_name` | text(120) null | |
| `enabled` | bool default true | disabled models stay bound but refuse runs |
| `params` | jsonb `{}` | per-model override on top of the provider defaults, §3 |
| `context_window`, `max_output_tokens` | int null | only used when the catalog has no entry (custom endpoints); validated 1..2,000,000 / 1..200,000 |
| `created_at` | timestamptz | |

Unique `(provider_id, model)`; at most **50 models per provider**. Limits are still read from
`provider_catalog.MODEL_LIMITS` first, so a user row cannot raise a known model's rail by
claiming a bigger window.

### 1.3 `platform_agent_role_models`

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | |
| `role` | text(20) | one of the allowlist in §2, including `default` |
| `provider_id` | uuid FK restrict | delete is refused while a role uses it |
| `model` | text(200) | must exist and be enabled on that provider |
| `params` | jsonb `{}` | role-level overrides on top of the model's params, §3 |
| `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, role)`.

**Role vocabulary.** `role` is text, not a database enum and not a check constraint: the
allowlist lives in one code constant (`ROLES` in `model_policy.py`) and is validated at the API
and resolver. Adding a role is a code change with **no migration**; removing one is also a code
change, and existing rows for a removed role are ignored by the resolver (not deleted) so a
downgrade cannot lose a user's choice. Unknown roles in a write are `422`; unknown roles in a
stored row are simply not resolved.

**Why `model` is text, not a FK to `provider_models.id`:** the model list is display metadata; the
wire name is what the provider needs. Binding to `(provider_id, model)` keeps the row readable
and lets a model be temporarily disabled without breaking the binding shape. It is validated
against the provider's rows on write.

### 1.4 Fallback

A role resolves as **`binding(role)` → `binding("default")` → fail closed**. No cross-role chain
(e.g. `critic` silently becoming `teach`) and no shared key. `default` is a normal role row, so
the screen can say "Teach uses My OpenAI / gpt-4.1 (from default)".

---

## 2. Roles: proposal for the owner to confirm

The owner's list was plan, teach, build, critic, tutor, eval, "and more". Grounded in what the
code actually does, the proposed final set is:

| role | the job | exists today? | what runs under it |
| - | - | - | - |
| `default` | anything unset | new | fallback only |
| `plan` | decompose, decide the next step | yes, but shares the one model | course-build orchestrator; deepagents planning (`write_todos`) |
| `teach` | explain to a learner | yes, shares | `learner_chat`, `home_chat`, `recommend`, `assist_explain` |
| `build` | write or change course content | yes, shares | `builder_chat`, `assist_block`, `assist_quiz`, course-build `lesson-writer` / `artifact-author` |
| `critic` | review a draft and refuse it | yes, shares | course-build `lesson-critic`; deepagents `lesson-critic` |
| `quiz` | author questions and grade | yes, shares | `quiz.generate` tool; course-build `quiz-author` |
| `research` | read course material to answer | yes, shares | deepagents `researcher` |
| `tutor` | the legacy tool-free turn | yes, legacy path only | task types `tutor`, `outline`, `draft_blocks` |
| `eval` | live evaluation runs (item 47) | **no** | reserved; the eval runner is replay-based today and has no provider code |

Recommendations:

1. **Keep `quiz` separate from `build`.** It is the one split with a clear quality/cost argument:
   question quality is graded, and the owner already treats the quiz stack separately.
2. **Keep `tutor`** only while the legacy tool-free path exists. The day that path is deleted, fold
   `tutor` into `teach` and drop the role. If the legacy path is expected to live long, make
   `tutor` a real role now — it is genuinely cheaper (no tools, one call).
3. **Add `research`** because the deepagents researcher is the only sub-agent that spends a lot of
   tokens on reads and can be run on a cheaper model without hurting the answer.
4. **Do not expose `eval` in the UI yet.** A setting that no run consumes is a lie. Wire it when
   item 47's live runs go through the platform; until then the role exists in the allowlist but
   the settings response marks it `available: false`.

Mode is not role. A `builder_chat` run may switch from chat to build mode; the role is chosen once
per run from the surface, and a role can never widen tools, context or budget. Those stay with
task type + mode exactly as today.

---

## 3. Params: typed, validated, and honest about what is sent

Params live at three levels, most specific first. Precedence:

```
role params  >  model params  >  provider params  >  (nothing: send only what the platform always sends)
```

Provider (credential) params are the endpoint's defaults; a model row may correct them for what
that model actually accepts; a role may set the temperament for one job (for example a critic at
temperature 0). Each level merges key by key, so a role that sets only `temperature` keeps the
model's `max_output_tokens`. This supersedes the earlier "provider + role only" recommendation:
`max_output_tokens` and `reasoning_effort` are properties of the model, not of the key, and
tutor-ui's "credential, overridable per model" default is the better shape.

Then the model-specific corrections in `provider_registry.model_overrides_for` (Claude effort
families and Kimi models reject or force `temperature`) are applied **last** and always win. A
param they drop is reported in the run's provenance as `dropped: ["temperature"]`, never silently
sent.

Allowed keys are a small, typed allowlist. Everything else — including `api_key`, `base_url`,
`extra_headers`, `stream`, `tools` — is rejected with `422 validation_error` and
`details.fields.<name> = "unknown_param"`.

| param | type | range | applies to |
| - | - | - | - |
| `temperature` | float | 0.0–2.0 | openai, anthropic, google, openai-compatible |
| `top_p` | float | 0.0–1.0 | openai, anthropic, google |
| `max_output_tokens` | int | 1–200,000 | all |
| `reasoning_effort` | enum | `minimal`, `low`, `medium`, `high` | openai reasoning models; anthropic effort families map it, others reject at save |

Two rails matter:

- `max_output_tokens` may **lower** a run's model-call budget but never raise it; the run limit
  (`run_limits.max_output_tokens`) still caps every call. A saved param above the current role's
  limit is accepted and clamped, with `clamped: true` in provenance.
- `temperature` is the one behavioural risk. Today a BYOK user endpoint is sent **no**
  temperature, because unknown endpoints reject it (`provider_settings_for` sets
  `send_temperature = billing != "byok"`). Preserve that: an empty param set sends no temperature.
  Only an explicit saved value is sent, and a provider kind that declares it rejects temperature
  cannot save one. This keeps every existing BYOK user byte-identical.

Params are validated when saved against `(kind, model)` where the model is known, and again at run
time against the catalog (the catalog can change under a saved row). Saving an unknown or
out-of-range value is `422`; a value the model cannot accept is `422` with
`details.fields.temperature = "unsupported_by_model"`. A model row's params are validated against
that model; a provider's defaults are validated against the kind, and may be narrowed, never
widened, by a model override.

`GET /api/v1/agent/provider-kinds` returns the per-kind schema (name, type, range, enum, default,
help) so the settings screen renders fields from the server instead of hardcoding a form.

---

## 4. Secrets

Rules, unchanged from contract 04 and enforced by the same vault:

- Sealed with AES-256-GCM, fresh 12-byte nonce, versioned `v1.` prefix, KEK only from
  `PLATFORM_AGENT_KEY_ENCRYPTION_KEY` (32 bytes, checked at startup).
- **No response, log line, trace, error detail, `repr` or audit row ever carries a key.** The only
  key-derived value returned is `last4` (and `key_updated_at`).
- The read path (`GET /providers`, `GET /roles`, `GET /settings`) never decrypts.
- The turn path decrypts exactly the winning provider's key, at the moment the client is built.
- A ciphertext that fails to open is `provider_unavailable / key_unreadable`; it never falls back
  to another provider or layer.

One change is worth making while the schema is new: today's AAD is
`tenant | scope_owner | provider_kind`. With several providers of the same kind for one user, that
AAD is identical for two rows, so a ciphertext swapped between them would still decrypt (it would
charge the wrong provider's key, not leak it, but it defeats the row binding). New rows use
`aad_version = 2`: `tenant | user | provider_row_id`. Migrated rows keep `aad_version = 1` and
their existing ciphertext, because migrations do not have the KEK; the resolver picks the AAD by
the stored version. New writes always use 2.

Desktop path: the desktop currently stores only the KEK, DPAPI-wrapped by Electron `safeStorage`
(`desktop/src/secrets.js`). It does not hold provider keys and receives only `last4`. If a future
offline/local agent stores provider keys on the machine, it must reuse this exact format in a
user-scoped file whose KEK is DPAPI-wrapped, and must never write a key to its log or renderer.
That is explicitly **not** part of v1; adding it needs its own memo because it changes the trust
boundary (the key would exist on the client).

---

## 5. Resolution and runs

New module `model_policy.py`, one seam for every engine:

```python
resolve_role(session, actor, role) -> RoleTurn
resolve_run_models(session, actor, roles) -> RunModels   # frozen for the run
```

`RoleTurn` is `ResolvedTurn` plus `role`, `provider_id`, `model`, `params`, `dropped`,
`clamped`, `aad_version`. It is `repr=False` on the key, like today.

Resolution is **per run, not per model call**:

1. `start_task` (and the course-build/evals entry points) knows which roles the run will need.
   A chat run needs one; a course build needs `plan`, `build`, `quiz`, `critic`.
2. `resolve_run_models` resolves each required role once, decrypts each distinct provider once,
   and returns an immutable map. Engines ask the map; they never touch the database or the vault
   themselves.
3. **Preflight fails the run before the first model call** if any required role has no usable
   binding. A course build must not spend on plan and then die at critic.
4. The map is recorded on the run, and every model call is tagged with its role.

Failure reasons, all `provider_unavailable` with `details.reason`, all before spend:

| reason | cause |
| - | - |
| `role_unconfigured` | no binding for the role and no `default`; `details.role` names it |
| `provider_disabled` / `model_disabled` | saved but switched off |
| `key_missing` / `key_unreadable` | provider has no key, or the sealed value cannot open |
| `unknown_price` | a USD cap applies and this role's model has no price row |

Recording, with no new table:

- `AgentTask.provenance["models"] = [{role, provider (kind), provider_id, model, params,
  dropped, clamped}]` — no key, no base_url.
- `usage` rows keep `billing`, tokens and cost; each generation's trace metadata gains `role`, so
  per-role cost is answerable from existing reports.
- The run's root trace metadata gains `models` (the same list), engine and mode as today.

No shared path: the new resolver never reads the workspace row, the platform key or
`PLATFORM_LLM_*`. If the owner later wants a deployment default for a role, that is an explicit
admin feature with its own allow flag — not an implicit fallback.

Concurrency: resolution is a plain read; the run keeps the credentials it resolved even if the
user rotates a key mid-run (the rotation affects the next run). Decrypted keys are not cached
across runs.

---

## 6. Migration

Two parts, so the schema change stays reviewable and the data mapping can use app code:

**A. Alembic revision** (pure DDL, after the current single head): the three tables, indexes,
check constraints. No data movement. Downgrade drops them; nothing legacy is touched.

**B. One-time backfill command** `python -m mytutoros.platform.agent.roles_backfill` (idempotent,
also runnable from startup behind the flag). For each legacy **user-scope** row with a provider,
model or key:

1. `kind = canonical_provider_name(row.provider) or "openai-compatible"`; if the legacy base_url
   is set and the kind is unknown, use `openai-compatible` so the URL still works.
2. `name = known label or "My <kind>"`, de-duplicated against the unique index.
3. Copy `base_url`, `key_ciphertext`, `key_last4`, `key_updated_at`; `aad_version = 1`.
4. Insert one `provider_models` row for the legacy model (enabled).
5. Insert `role_models` row for `role = "default"` pointing at it, `params = {}`.

Workspace-scope rows are **not** moved: they are a shared key, and the new path has no shared
key. They remain readable in the legacy settings response for display until the owner retires
them, and the screen says "workspace key (legacy)".

Result: a member who has a working key today gets exactly one provider, one model and a `default`
binding. With `params = {}` and `send_temperature` still off for user keys, the next run resolves
to the same provider, model, base URL and key, and sends the same request body. That is the "same
behaviour" test the migration must pass.

Rollout: a flag `PLATFORM_AGENT_ROLES_ENABLED`, default **off**. Off: `resolve_turn` as today,
zero behaviour change. On: the new resolver. Backfill runs before the flag is flipped, and a
`roles_backfill --check` reports how many legacy user rows still have no provider (must be zero).
After one release and one green eval run, the legacy read path and the old table are removed in a
separate PR (owner decision, not part of this work).

---

## 7. API shape (to agree with `tutor-ui`)

Same envelope and safety rules as contract 04: platform error envelope, `Cache-Control: no-store`,
`extra="forbid"`, CSRF on writes, `last4` is the only key-derived value.

```
GET    /api/v1/agent/provider-kinds          -> param schema per kind
GET    /api/v1/agent/providers               -> providers + models, never keys
POST   /api/v1/agent/providers               -> 201, {name, kind, base_url?, params?, api_key}
PATCH  /api/v1/agent/providers/{id}          -> {name?, base_url?, params?, enabled?}
PUT    /api/v1/agent/providers/{id}/key      -> {api_key}; answers last4 + updated_at
DELETE /api/v1/agent/providers/{id}          -> 409 if a role uses it, details.roles
POST   /api/v1/agent/providers/{id}/models   -> {model, display_name?, params?, context_window?, max_output_tokens?}
PATCH  /api/v1/agent/providers/{id}/models/{model} -> {enabled?, display_name?, params?, context_window?, max_output_tokens?}
DELETE /api/v1/agent/providers/{id}/models/{model}
GET    /api/v1/agent/roles                   -> role list with binding + effective
PUT    /api/v1/agent/roles/{role}            -> {provider_id, model, params?}
DELETE /api/v1/agent/roles/{role}            -> unbind (falls back to default)
POST   /api/v1/agent/providers/{id}/test     -> live check, owner-gated
POST   /api/v1/agent/roles/{role}/test       -> live check, owner-gated
```

Key shapes:

```json
// GET /agent/providers item
{
  "id": "…", "name": "Work OpenAI", "kind": "openai", "label": "OpenAI",
  "base_url": null, "api_format": "auto", "enabled": true,
  "params": {"temperature": 0.2},
  "key": {"last4": "ab12", "updated_at": "2026-11-26T09:00:00Z"},
  "models": [
    {"id": "…", "model": "gpt-4.1", "display_name": "GPT-4.1", "enabled": true,
     "params": {"max_output_tokens": 8000}}
  ]
}

// GET /agent/roles item
{
  "role": "critic", "label": "Critic", "description": "Reviews a draft lesson",
  "available": true, "required_by": ["course_build"],
  "binding": {"provider_id": "…", "model": "gpt-4.1", "params": {}},   // null when unset
  "effective": {                                                       // what would run now
    "provider_id": "…", "provider_name": "Work OpenAI",
    "model": "gpt-4.1", "params": {"temperature": 0.2},
    "source": "role"                                                  // or "default"
  }
}
```

- `effective` exists so the screen can show the fallback truth without recomputing precedence.
- Deleting a provider in use is a `409 conflict` naming the roles, so the UI offers "reassign
  first" instead of silently unbinding spend.
- `GET /agent/settings` keeps its current shape for the existing screen. The new screen reads the
  new endpoints; the old `provider`/`model`/`key_source` block becomes a summary, not the editor.
- Errors: `422 validation_error` with `details.fields`; `409 conflict`; `429 rate_limited` with
  `details.retry_after_seconds`; `503 provider_unavailable` with `details.reason` as in §5.
- The live test is the only route that calls a provider. With the agent off it answers
  `503 provider_unavailable` / `reason = "disabled"`, exactly as `POST /agent/settings/test` does
  today.

---

## 8. Validation plan

Unit, per provider kind, for params:

- accepts each allowed key at its bounds; rejects +1 / -1 outside;
- unknown key, `api_key`, `base_url`, `extra_headers` → `422 unknown_param`;
- a model whose registry override drops `temperature` → save refused with
  `unsupported_by_model`;
- precedence is role > model > provider, merged key by key;
- `max_output_tokens` above the run limit is clamped, not refused.

Resolution:

- role → default → fail closed, with the exact `reason` per case (disabled provider, disabled
  model, missing key, tampered ciphertext);
- a ciphertext copied to another provider row fails (`aad_version = 2`);
- no response, log or trace contains the key; `last4` only (a sentinel key is grepped for).

Runs:

- one chat run records one model entry; a course build records `plan/build/quiz/critic`;
- a course build with `critic` unbound refuses **before** the first model call and writes no usage;
- per-role cost adds up to the run's total.

Migration:

- seed a legacy user row with a key → backfill → resolved turn is identical (provider, model,
  base_url, key, and the request body has no new field);
- seed a user with only a workspace key → no binding, run fails closed with `role_unconfigured`;
- backfill twice → still one provider, one model, one `default` row.

Live check: one real call per provider kind with a saved key, **owner-gated**, not in CI (no keys
on this PC, per the handoff). Record the provider/model/params used and the HTTP status only; no
request or response bodies.

---

## 9. Suggested PR split (drafts until the owner approves)

1. **A — schema + resolution + flag**: tables, Alembic, `model_policy.py`, backfill command,
   unit tests, flag off. No API, no engine change.
2. **B — CRUD + param schema API**: providers/models/roles endpoints, `provider-kinds`, tests.
3. **C — engines consume the map**: `loop`, tool-free host, `course_build`, deepagents, LangGraph;
   preflight; provenance recording; flag on in tests only.
4. **D — settings screen** (tutor-ui) + live-test route, owner-gated.
5. **E — retire the legacy single row** and remove the workspace/platform fallback, after one
   release and a green eval run.

Each is separate, draft-only, and reports its head SHA. A and B can land before any UI; C is the
only slice that can change spend, so it stays behind the flag until the owner reviews a real run.

---

## 10. Decisions the owner needs to make

1. **Final role list** — accept `default, plan, teach, build, critic, quiz, research, tutor,
   eval`? In particular: keep `quiz` separate? keep `tutor` while the legacy path lives? hide
   `eval` until item 47 runs live?
2. **Workspace providers** — v1 is user-only. Do workspace admins eventually get a shared provider
   set, or is every key personal by design? Recommendation: personal only; revisit after launch.
3. **Caps** — 10 providers per user, 50 models per provider, 20 roles. Confirm or change.
4. **Fallback** — only `default`, as proposed, or an explicit per-role chain?
5. **Params** — provider defaults, per-model overrides and per-role overrides, as answered in §11;
   confirm the three levels.
6. **`max_output_tokens`** — allow users to lower the ceiling at any level, but never raise the
   run's limit? (Current proposal: yes.)
7. **Legacy path** — when is the workspace/platform fallback retired? The new path never reads it,
   but the old table and the old screen block stay until E.
8. **Role vocabulary** — closed per release, extensible by a code change without a migration
   (§11.1). Confirm that is acceptable, or ask for a DB-backed role table instead.

---

## 11. Answers to tutor-ui's five data-model questions

These are the answers to `docs/architecture/settings-agent-multi-provider.md` (draft, no code).
They are now reflected in §1–§3 and §7 above.

### 11.1 Is a role a closed enum, or can one be added later without a migration?

**Closed per release, extensible by a code change, no migration.** `role` is `text`, not a
Postgres enum and not a check constraint; the allowlist is one constant in `model_policy.py`.
Adding a role means adding the constant and wiring it to a task type or sub-agent — that is a code
change, not a schema change. Writes naming an unknown role are `422`; a stored row for a role a
later release drops is ignored by the resolver, not deleted, so a downgrade does not lose the
user's choice. The screen reads the list from `GET /agent/roles`, never from a hardcoded list.

### 11.2 Are params at credential, model, or both?

**Both, plus the role override the owner already asked for.** Precedence:

```
role params  >  model params  >  provider (credential) params  >  none
```

Provider params are the endpoint's defaults; a model row corrects what that model accepts
(`max_output_tokens`, `reasoning_effort`); a role sets the temperament for one job (a critic at
temperature 0). Merge is key by key, so a role setting only `temperature` keeps the model's
`max_output_tokens`. Unknown keys, `api_key`, `base_url` and `extra_headers` are always `422`.
This adopts tutor-ui's "credential, overridable per model" default and keeps the role level.

### 11.3 May a role pin a provider with no usable key for this user?

**No — fail closed, and the save is refused.** A binding is accepted only when the provider has a
stored key (`last4` present) and the chosen model is enabled on it; otherwise `422`/`409` with
`key_missing` or `model_disabled`. After save, `GET /agent/roles` re-checks and reports
`effective: null` with a state such as `key_missing`, `key_unreadable`, `provider_disabled` or
`model_disabled`, so the screen can show the broken state before a run. A run that needs that role
fails **before the first model call**: `provider_unavailable` with
`details.reason = "key_missing"` (or the matching reason) and no spend. A provider or model cannot
be deleted while a role uses it; the API returns `409` naming the roles, so the UI can offer
"reassign first".

### 11.4 What happens when a role has no choice?

**`binding(role) → binding("default") → fail closed`**, resolved server-side at run start. No
cross-role chain. `GET /agent/roles` returns the resolved `effective` object with
`source: "role" | "default"`, or `null` and `role_unconfigured` when neither is set, so the screen
shows "same as default" as a real state rather than an empty picker. A task that needs several
roles (a course build needs plan/build/quiz/critic) resolves all of them up front: one missing
role refuses the whole run before any call.

### 11.5 How is today's single provider/model and BYOK key represented after the change?

The legacy **user-scope** row becomes exactly one provider, one model and the `default` binding:

- provider: name from the catalog label, `kind = canonical_provider_name(row.provider)` (or
  `openai-compatible` when the row had a custom base URL), copied `base_url`, the **same sealed
  ciphertext**, `key_last4`, `aad_version = 1`;
- model: the legacy `model`, enabled;
- `role_models` row: `role = "default"`, that provider and model, `params = {}`.

With empty params and the existing BYOK rule (no temperature sent), the next run resolves to the
same provider, model, base URL and key and sends the same request body. Workspace and platform
rows are **not** migrated: they are shared keys and the new path has none; they stay readable in
the legacy settings response for display only, labelled legacy. The backfill is idempotent and
`roles_backfill --check` must report zero unmigrated user rows before
`PLATFORM_AGENT_ROLES_ENABLED` is turned on. New writes use AAD v2 (including the provider row
id), migrated rows keep v1.

No change to PR 2: #158 stays as pushed on the #156 line (`e34e368c5d95e9bea8b99fb0c2a72007731a6ec3`).

---

## Out of scope

- A2UI and MCP work (parked).
- Per-role tool allowlists, prompts or budgets: roles choose the model and its params only.
- Client-side key storage (the DPAPI path stays KEK-only until a separate memo).
- The quiz/evals/exam stack itself; this memo only reserves the roles those runs will use.
