# Per-mode and per-agent models — design memo (item 77)

Status: **final design, no code** (all decisions settled, §14). This memo reconciles the earlier
roles memo with the owner's later decisions and the AGENT.md proving step (draft PR #162):

- the main agent has **three modes** — `chat`, `build`, `teach` — each with its own **model,
  guideline and config**;
- sub-agents are **AGENT.md files**, built-in and user-defined, compiled to deepagents
  `SubAgent`s; built-ins are the same kind, not a special case;
- the fixed role enum is gone. Bindings are keyed by an **open key** with a checked shape;
- every run uses the user's own provider key. No workspace, platform or environment fallback.

The provider/model tables, sealed keys, fail-closed rules, recorded provenance and migration in
this memo still stand. The answers carried over are updated in §11.

---

## 0. What the owner decided

- One main agent per user, fixed structure: system prompt, tools, safety rules and delegation
  are ours. Per **mode**, the user may edit the **model**, the **guideline** and the **config**;
  the mode's tool allowlist stays ours.
- Users may add sub-agents: name, description (what the master reads to choose), prompt/workflow,
  model, params, tools within our allowlist, skills within their library.
- Built-in sub-agents (`lesson-critic`, `researcher`, `lesson-writer`, `artifact-author`,
  `quiz-author`) use the same AGENT.md form, so built-in and user agents take one compile path.
- The user guides the master on when and which sub-agent to use through the mode guideline and
  each sub-agent's description; there is no separate "soul" store. A mode's guideline is the
  user's editable block, not a stored persona.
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

### 2.6 `platform_agent_subagents` (user-defined; built-ins are files, same schema)

One schema for built-ins and user agents: the **AGENT.md document is canonical**. A built-in is a
file in the package; a user agent is a row holding the same document text. The row also keeps the
validated projection and the sealed provider reference, which are the only things a document
cannot carry.

| column | type | notes |
| - | - | - |
| `id` | uuid PK | |
| `tenant_id`, `user_id` | uuid | |
| `source_text` | text(16,000) | **canonical** AGENT.md (frontmatter + body) |
| `source_sha` | text(64) | hash of `source_text`; cache key and provenance |
| `name` | text(40) | projection of frontmatter `name`; also the `sub:<slug>` |
| `description` | text(200) | projection; what the master reads to choose |
| `tools`, `skills`, `modes` | text[] | projections, for listing and filters |
| `budget` | jsonb | projection |
| `provider_id` | uuid FK restrict, null | sealed provider reference; never in the document |
| `enabled` | bool default true | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, lower(name))`; at most **10 stored**, **6 enabled**.

**One source of truth, two views.** The projection columns are written from the parsed document in
the same transaction as the save and are never edited directly, so an edit cannot leave the row and
the document disagreeing. Running always re-parses `source_text` (cached by `source_sha`); listing
and filtering read the columns. A consistency check — same parse, compare projections, report
`source_sha` drift — runs in `ops doctor` and as a startup assertion when the flag is on.

**What the document carries.** `name`, `description`, `model`, `params`, `tools`, `skills`,
`modes`, `budget` and the body (§5.1), so export/import and sharing carry everything meaningful.
The provider (`provider_id` + sealed key) is the one non-portable part: it is stripped on export,
and an imported agent is valid but unavailable until bound to one of the importer's providers.

**Storage choice.** DB text for v1, not the product file library: the platform's own per-user store
is the skill source, and the document format is deliberately identical. A bridge to the legacy
`services/skill` runtime is a separate slice only if the owner asks for it. On desktop, a folder
mirror of the same documents is the recommended later slice (§2.9); the DB stays canonical on both
cloud and desktop.

### 2.7 `platform_agent_skills`

| column | type | notes |
| - | - | - |
| `id` | uuid PK; `tenant_id`, `user_id` | |
| `name` | text(40) | `skill.read` name; frontmatter `name` |
| `description` | text(120) | prompt index line; frontmatter `description` |
| `body` | text(4000) | procedure; SKILL.md body |
| `enabled` | bool default true | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(tenant_id, user_id, lower(name))`; 20 per user. Names cannot shadow a built-in mode
card. Skills are text, never code.

**SKILL.md-compatible.** `name`, `description` and `body` map one to one onto the product's
`SKILL.md` frontmatter and body, so the same editor, preview and export work for both, and a
`SKILL.md` file imports without translation. Storage stays in this table for v1; the compatibility
is in the format, not the location.

**Who reads skills.** The master sees the user's enabled skills in its mode block and resolves
them with `skill.read`. v1 sub-agents do **not** get a `skill.read`: a sub-agent's `skills:`
list is parsed, validated against the user's library and stored, and the screen shows it
read-only, but it grants nothing until the runtime slice (§13 C) compiles a scoped `ReadSkillTool`
per sub-agent. That change needs no migration, because the field is already in the schema. Until
then a sub-agent cannot see any skill, the master's or its own — the narrower default.

The scoped tool is the only route, deliberately: a sub-agent's `skills` is **never** passed to
deepagents' `SubAgent.skills`, which expects filesystem source paths and would route around our
authorization. Skills stay text in the platform store; deepagents only ever sees the compiled
`BaseTool`.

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

### 2.9 Desktop folder mirror (storage shape)

The canonical unit is the document text everywhere. Cloud and desktop both run the same embedded
PostgreSQL and the same validator, so the DB row stays the source of truth; the desktop folder is
a second view, never a second backend.

| where | what |
| - | - |
| cloud | DB only; export/import of the same AGENT.md / SKILL.md text |
| desktop | DB plus a visible folder: `<home>/agents/<slug>/AGENT.md`, `<home>/skills/<name>/SKILL.md` |
| both | the document carries no provider id, key or compiled field; only names it may request |

Mirror rules for the later slice:

- written on save, byte-for-byte the stored `source_text`, atomic (temp file, then rename), never
  re-serialized from the parsed model;
- read at app start and on **Reload from folder**; v1 does not watch the folder;
- a per-item **last-synced hash** decides what changed. `source_sha` alone cannot say which side
  changed: compare each side with the hash from the last successful sync, held in a manifest beside
  the mirror or in one small column;
- both sides changed → conflict; the screen shows both documents, the user picks, "keep both"
  creates a new slug, and nothing is auto-merged;
- a file that fails the validator is listed with its error and the DB row is kept; it never
  deletes, disables or replaces a good agent at startup;
- a missing file is **not** a delete. Only an explicit delete in the UI removes the row and the
  file, so a half-copied folder or `git clean` cannot wipe the library;
- built-in slugs (`researcher`, `lesson-critic`, …) are refused in the folder, so a file cannot
  shadow a fixed agent;
- the folder is capped at 10 stored / 6 enabled and checked before import; extra folders are
  reported, not imported;
- a folder whose name disagrees with the document's `name` is refused. Renaming the folder renames
  the slug, so it is refused while a `sub:<slug>` binding exists, and the screen offers an explicit
  rebind instead.

**Security.** Every file is untrusted text through the same validator: it cannot add a tool, a
middleware, an `interrupt_on` or a key. Reads are UTF-8, capped at 16,000 characters before
parsing, and hash the exact bytes that were parsed (one read, no hash-then-reopen). Paths are built
only from a validated slug; symlinks, junctions and reparse points resolving outside the folder,
non-regular files, case-insensitive slug collisions on Windows and traversal are refused. The
folder is plaintext on the user's disk, so backup and sync tools will see it — which is the point.

**Not recommended:** a pure folder backend on desktop. It would mean a second implementation of
every API, a second validator path, no row locks and no per-user key boundary. The mirror gives the
same editor, git and backup story while keeping one store and one validator.

**Cost:** the sync manifest (or one `last_synced_sha` column), a conflict screen, Windows path
handling, and one writer — the app. No other schema change.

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
| `max_delegations` | int 0–10 | 4 | 0 = parent budget only; 1–10 = an explicit cap |

The owner chose a default cap of **4**, with every config value editable per mode. A non-zero cap
is enforced by a small middleware that counts `task` calls and refuses the extra one with a clear
tool result; `allow_subagents: false` removes `task` from the mode's tool list, so its description
cost disappears too.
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

**Shape of the per-mode master.** One master per user, represented by three binding rows
(`main:chat`, `main:build`, `main:teach`) plus one `platform_agent_mode_settings` row per mode,
rather than three master rows or one row with a JSON map. Reasons: the unique `(user, key)` rule
and the fallback matrix already work per key; a missing mode binding falls back to `default`
without a nested merge; and a binding edit cannot corrupt a sibling mode. The record is therefore
**per (agent, mode)**, one row per pair, with the mode carried in the key — not a typed per-mode
map inside one row. The master row itself is not stored — modes are code-defined, so there is
nothing to keep.

Fixed and editable, per mode:

| per mode | fixed (ours) | editable (user) |
| - | - | - |
| system prompt | platform preamble, safety rules | — |
| guideline | platform mode block, 1,400 chars | user guideline block, 1,400 chars |
| tools | task-type allowlist and mode filter | — |
| model | — | `main:<mode>` binding, else `default` |
| params | allowed keys and ranges | values inside them |
| config | key set, types and ranges | `allow_subagents`, `max_delegations` |

**Mid-run switches.** A `mode.switch` changes the model on the next model call, along with the
guideline and the tool filter (§14, decision 1). If the owner prefers the run to keep its start
model and apply the new mode's model next turn, that is one flag in the middleware: the resolver
keeps the start model and only the guideline/tools/config change. Either way, the mode a call ran
under is recorded, so the usage split stays correct.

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
binding params  >  AGENT.md params  >  model params  >  provider params  >  nothing
```

The document's `params` only apply to a `sub:<slug>` agent; main modes have no document, so their
chain starts at the binding. `AGENT.md params` beats the model/provider defaults because they are
the agent author's explicit intent, while a binding is the current user's override and wins.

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
2. validate frontmatter: `name`, `description`, `model`, `params`, `tools`, `skills`, `modes`,
   `budget`; reject unknown fields, unknown tools, unknown modes, name/directory mismatch for
   built-ins, a model/params shape that is not allowed, and out-of-range budget;
3. compile to a `SubAgent` dict: `name`, `description`, `system_prompt` (body), `tools`
   (requested ∩ `SUBAGENT_SAFE_TOOLS` ∩ task-type authorization), `model` (the binding's
   `PlatformChatModel`, or the start mode's).

The proving step (#162) already does this for `lesson-critic` and `researcher` — minus `model`
and `params`, which are additive — with golden tests pinning prompts, descriptions and per-task
tool sets. The runtime slice adds the binding's model and the mode filter; the compile path does
not change.

**Where the model lives.** The document may declare

```yaml
model: inherit            # default; or a wire model name such as gpt-4.1
params: {temperature: 0.2}
```

- `inherit` (or no `model`) means the model of the mode the run starts in, exactly today's
  behaviour for the built-ins.
- A wire model name must be served by the agent's provider binding (`sub:<slug>`); if no enabled
  provider serves it, the agent is omitted and recorded. When the binding names a model too, the
  binding wins over the document; when the binding names only a provider, the document's model is
  used if that provider serves it. No binding at all falls back to the start mode's provider and
  model, as today.
- `params` is the same typed map and ranges as §4.2, at most 8 keys; unknown keys are refused.
  Precedence stays binding > document `params` > model params > provider params, so a binding can
  override a document value without editing the document.
- The provider and its key are never in the document; they are the row's `provider_id` and the
  binding's sealed key. This is what makes export safe.
- `output` stays out of the schema; built-ins inherit.

No user-supplied `middleware`/`interrupt_on` is ever accepted, because a middleware could
re-introduce `task`. The server compiles those from the spec it builds. `response_format` is
accepted only when it validates against the platform's structured-output strategy for that agent;
anything else is refused with the field named.

`model: inherit` is a valid value, and so is the absence of `model`; both mean the start mode's
model. A wire model name must be a string, at most 200 characters.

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

v1 is **master-only**. The master sees the user's enabled skills and resolves them with
`skill.read`; a sub-agent has no skill tool at all, so it cannot reach the master's set or its
own list.

A sub-agent's `skills:` field is still part of the schema: it is parsed, checked against the
user's library (unknown name = save refused) and stored, and the screen shows it read-only with
"available in a later release". Slice C compiles a scoped `ReadSkillTool` from that validated
list — sub-agent reads its own skills only, the master's set stays unreachable — and no schema or
data change is needed then. Built-ins list no skills in v1.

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
| delegations per run | 4 default; 0 = parent budget; 1–10 configurable | mode config |
| model calls per delegation | 8 default, 1–12 | sub budget |
| wall clock per delegation | min(remaining, 180 s) | shared deadline |
| tokens per delegation | 25% of the run default, 1–50% | child tracker |
| mode guideline (user block) | 1,400 chars | save |
| platform mode block | 1,400 chars (unchanged) | `MODE_PROMPT_LIMIT_CHARS` |
| AGENT.md body / description / tools / skills | 8,000 / 200 / 8 / 8 | validator |
| AGENT.md model / params | wire name ≤ 200; 8 keys | validator |
| skills per user | 20 | save |
| source_text | 16,000 chars | save |

The run budget (`max_tool_calls`, tokens, seconds, USD) is unchanged; delegation spends from it.

---

## 8. Runs and failure behaviour

- A chat run resolves the start mode and preflights the other two. The start mode must resolve;
  a broken non-start mode only makes a switch to it unavailable.
- A sub-agent with an explicit broken binding, or a document model no bound provider serves, is
  omitted and recorded. An inherited sub uses the start mode; if the start mode is fine, it is
  offered.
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
GET    /api/v1/agent/agents/{slug}/export  -> portable AGENT.md (no provider id)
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
  "key": "sub:fact-check", "name": "fact-check",
  "description": "Checks numeric claims against the lesson",
  "builtin": false, "enabled": true, "available": true,
  "source_sha": "…", "source_text": "---\nname: fact-check\n…",
  "binding": {"provider_id": "…", "model": "gpt-4.1", "params": {}},
  "effective": {"model": "gpt-4.1", "source": "document"},
  "tools": ["lesson.search", "lesson.read"],
  "skills": [],
  "modes": ["chat", "build"]
}
```

- `effective.source` is `mode`, `default`, `main:<mode>`, `document` or `agent`; the screen shows
  the fallback truth without recomputing.
- A built-in card is `builtin: true, fixed: true`; it has no `source_text` edit and is hidden
  from the main list behind "built-in agents".
- `source_text` is returned for export and the editor; the provider id inside a binding is the
  only non-portable field and is dropped by `GET /agent/agents/{slug}/export`.
- Deleting a provider/model in use is `409` naming the keys. An unknown key shape is `422`; a
  `sub:` key with no agent is `404`.
- `GET /agent/settings` keeps its current shape for the existing screen; the new screen reads
  these routes. The live test is the only provider-calling route and behaves like today's
  `/agent/settings/test`.

---

## 11. Answers carried over (tutor-ui and the CTO)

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
6. **Where does a sub-agent's model live?** In its AGENT.md frontmatter: optional `model`
   (`inherit` or a wire name) and `params`, so export and sharing carry them. The provider and
   key live in the DB binding (`sub:<slug>`) and are stripped on export; an imported agent is
   valid but unavailable until bound. Absent `model` = inherit the run's start mode, today's
   behaviour.
7. **Skills for sub-agents?** v1 is master-only; a sub-agent's `skills:` list is validated and
   stored but grants nothing until slice C compiles a scoped `skill.read` per sub-agent. The
   format is `SKILL.md`-compatible, so the editor and export are shared from v1.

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
- the projection columns equal a fresh parse of `source_text` after every save, and a hand-edited
  row is reported by `ops doctor` via `source_sha` drift;
- export contains no provider id or key and re-imports to an unavailable-but-valid agent; binding
  it makes it available;
- `model: inherit` vs an explicit wire name; a name no enabled provider serves omits the agent and
  records it; document `params` are overridden by binding params;
- sub model explicit vs inherited; explicit broken binding omitted; depth 1; skills master-only in
  v1 (no `skill.read` reachable from a sub-agent); scoped skills in C;
- params precedence at all four levels.

Secrets, migration, cost:

- no key in any response/log/trace; AAD-swap test; legacy row → default binding, request body
  unchanged; workspace-only user fails closed; per-mode and per-agent usage sums to the run;
  provider kind live test owner-gated.

---

## 13. PR split

0. **Done:** #162, AGENT.md compile for the two built-in chat sub-agents, golden tests; #164, the
   seam test.
1. **A — schema + resolution**: bindings, mode settings, user sub-agents, skills, Alembic,
   `run_models.py`, backfill, tests, flag off.
2. **B — API**: providers/models/modes/bindings/agents/skills, default, live test.
3. **C — runtime**: per-mode model swap via `request.override(model=...)`, user guideline block,
   config middleware, sub bindings/inheritance, scoped skills per sub-agent, provenance.
4. **D — settings UI** (tutor-settings-ui).
5. **E — retire the legacy row** and the workspace/platform fallback after one release.
6. **F — desktop folder mirror** (optional, desktop only): manifest, conflict screen, explicit
   reload (§2.9). No schema change; ships as its own PR **after** the runtime slices.

C is the only slice that changes spend; it stays behind the flag until the owner reviews a real
run.

---

## 14. Decisions (final)

All item 77 decisions are settled. Storage was the last one.

| issue | decision | where it lands |
| - | - | - |
| mid-run mode switch | change the model on the next call | §3.3, `request.override(model=...)` |
| built-in sub-agents in the screen | hidden, advanced binding only | §2.8, §10 |
| delegation cap | default **4**, user-configurable | §3.2, §7 |
| storage | DB on cloud and desktop, plus a desktop **folder mirror** (§2.9) | §2.6, §2.9 |
| settings ownership | tutor-settings-ui owns settings, tutor-ui owns chat | §10 |

The mirror's six rules in §2.9 are the accepted spec: the document is canonical; the DB is the
store on both surfaces; saves write the folder and start/reload reads it; a last-synced hash
decides what changed and both sides changed is a conflict the user resolves; a missing file is not
a delete; files are untrusted text through the same validator. A pure folder backend is not
adopted. Cloud keeps export/import of the same documents.

Work order: the proving slices ship first (#162 built-in AGENT.md, validator and compile path,
#164 the seam test), then the runtime slices A–C and settings D. The folder mirror is a later,
separate PR after the runtime slices; nothing in §2.9 is built yet. The legacy `services/skill`
bridge stays out unless the owner asks.

---

## Out of scope

- A2UI and MCP (parked).
- Sub-agent-of-sub-agent delegation, shared/team sub-agents, a marketplace.
- Client-side key storage (desktop stays KEK-only under DPAPI).
- The quiz/evals/exam stack; this memo only fixes how models resolve.
- Course-build's internal stages: they keep their pipeline; `plan`/`eval`/`quiz.generate` are not
  binding keys.

