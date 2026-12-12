# Agent settings, BYOK and limits — HTTP contract (v1, proposed)

Contract between the agent backend (`monolith/application`, branch base `main`) and the
settings screen owned by the web UI. Written before implementation so the screen can be built
against fixed shapes. Numbers marked **assumption** are for the owner to confirm.

Rules that hold for every endpoint here:

- Error envelope is the platform one: `{"code","message","details","request_id"}`, with
  `Cache-Control: no-store`. Validation failures are `422 validation_error` and carry
  `details.fields` (`{"api_key": "required"}`) so the screen can mark the field.
- `429 rate_limited` carries `details.retry_after_seconds` (integer).
- A key is **write-only**. No response, log line, trace, error detail or `repr()` may contain it.
  The only key-derived value ever returned is `last4`.
- Request bodies are `extra="forbid"`; writes require the CSRF token (`X-CSRF-Token`) and a
  verified actor.

## 1. Scope and permissions
| Actor | May read | May write |
|---|---|---|
| Any verified member | own resolved settings, usage, own key metadata | own BYOK key (save, test, rotate, delete) |
| Workspace admin | tenant settings, tenant usage, tenant key metadata, audit | tenant provider/model/limits, tenant key, platform-key allow flag |
| Platform admin | everything | platform defaults, global ceilings, price table, `allow_platform_key` |

Tenant isolation: a caller may only address the tenant of their active membership. A non-member
gets `404 not_found`, never `403`, so tenant ids are not probeable.

## 2. Resolution order (server side, per request)

1. **user key** for the requested provider,
2. **workspace key**,
3. **platform key**, only when `allow_platform_key` is true for that workspace,
4. otherwise `503 provider_unavailable`, `details.reason = "not_configured"`.

The chosen source is reported as `key_source`: `"user" | "workspace" | "platform" | "none"`.
Provider, model, base URL and price resolve top-down with the same precedence, then fall back to
the environment defaults (`PLATFORM_LLM_*`).

Spend rules (layered caps, `spend_limits.resolve`): a turn is held to the **minimum of every
spend layer that is set** — the member's own caps, the workspace's member default, the
workspace caps and the operator ceiling (`PLATFORM_AGENT_DAILY_USD` /
`PLATFORM_AGENT_DAILY_TOKENS`). A null or absent value inherits (drops out of the minimum);
zero is invalid and refused at save time; on a tie the outermost layer wins, so the ceiling
always wins. Platform-key usage counts against the USD layers; **BYOK usage still counts
tokens but never platform USD**, so a BYOK turn skips every USD check and keeps the token
checks. The workspace caps also bound the workspace's aggregate spend, and the product-wide
ceilings (`PLATFORM_AGENT_GLOBAL_*`, minuted with a saved global row) bound every tenant
together; a refusal names the layer that was hit
(`details.layer = self | member_default | workspace | ceiling`).

The **saved ceilings are enforced**: the start gate (`tasks.start_task`, and the course-build
admission in `course_build._admit`) resolves the stored layers through `spend_limits` and
refuses a turn before any row exists. The **platform-key flag is enforced**: each run resolves
user key, then workspace key, then the platform key only when `allow_platform_key` is true
(`turn_credentials.resolve_turn`). Tenant and global rows resolve in the `limits` block for
display; the `limits.spend` block is the layered read model below.

## 3. Endpoints

### `GET /api/v1/agent/settings`
Returns the resolved configuration for the caller. Never a key.

```json
{
  "configured": true,
  "provider": "openai",
  "model": "gpt-4o-mini",
  "base_url": null,
  "base_url_override": null,
  "base_url_source": "none",
  "key_source": "workspace",
  "key_last4": "b3f9",
  "key_updated_at": "2026-11-23T10:00:00Z",
  "prices": {"in_per_mtok": 0.15, "out_per_mtok": 0.60, "source": "table"},
  "limits": {
    "global": {"daily_usd": 15.0, "monthly_usd": 200.0, "source": "env"},
    "tenant": {"daily_usd": 10.0, "monthly_usd": 120.0, "daily_tokens": 300000, "source": "tenant"},
    "user":   {"daily_usd": 1.0,  "daily_tokens": 400000, "source": "default"},
    "spend": {
      "self":           {"daily_usd": null, "monthly_usd": null, "daily_tokens": null, "monthly_tokens": null, "source": "inherit"},
      "workspace":      {"daily_usd": 10.0, "monthly_usd": 120.0, "daily_tokens": null, "monthly_tokens": null, "source": "workspace"},
      "member_default": {"daily_usd": 2.0,  "monthly_usd": null,  "daily_tokens": 300000, "monthly_tokens": null, "source": "member_default"},
      "ceiling":        {"daily_usd": 1.0,  "monthly_usd": null,  "daily_tokens": 400000, "monthly_tokens": null, "source": "env"},
      "members": [
        {"user_id": "…", "name": "Teammate", "daily_usd": 0.5, "monthly_usd": null, "daily_tokens": null, "monthly_tokens": null}
      ],
      "effective": {
        "daily_usd": 1.0, "monthly_usd": 120.0, "daily_tokens": 300000, "monthly_tokens": null,
        "layers": {"daily_usd": "ceiling", "monthly_usd": "workspace", "daily_tokens": "member_default", "monthly_tokens": null}
      }
    },
    "model_limits": {
      "max_input_chars": 24000, "prompt_max_chars": 4000,
      "message_max_chars": 8000, "max_output_tokens": 5000,
      "sources": {"max_input_chars": "default", "prompt_max_chars": "default",
                  "message_max_chars": "default", "max_output_tokens": "default"}
    }
  },
  "allow_platform_key": false,
  "agent_enabled": false,
  "permissions": {"can_edit_settings": true, "can_write_workspace_key": false, "can_edit_global": false,
                  "can_edit_workspace_caps": true, "can_edit_member_caps": true, "can_edit_own_caps": true},
  "providers": [
    {"id": "openai", "label": "OpenAI", "models": ["gpt-4o-mini", "gpt-4.1"], "default_base_url": "https://api.openai.com/v1"},
    {"id": "anthropic", "label": "Anthropic", "models": ["claude-sonnet-4"], "default_base_url": "https://api.anthropic.com/v1"}
  ]
}
```

`permissions` is computed for the caller in the active tenant, so the screen hides the admin caps
form and the workspace scope instead of provoking a 403. `can_edit_global` is the **platform
admin** flag, separate from the tenant admin role: a tenant owner has `can_edit_settings` and
`can_write_workspace_key` but never `can_edit_global`, so the screen must not show a global-ceiling
control to them even when it shows the tenant form. The spend-cap flags separate the three edit
surfaces: `can_edit_workspace_caps` and `can_edit_member_caps` follow the workspace admin role
(and the desktop's local owner has all of them true), while `can_edit_own_caps` is true for every
member — their saves are still bounded by the layers above them.
`members` in `limits.spend` is the workspace roster with each member's own saved caps, filled
only for a workspace admin and empty for everyone else.
`limits.model_limits` is the read-only size line: the per-run input and output sizes a turn
uses now (resolved from the selected model, the workspace row and the member's own row), each
with the layer that set it. No route writes these; the screen renders them read-only.
`providers` is the server's supported list (a
curated table in config, not a live provider call); an empty list means the screen falls back to
free text. Each entry carries `default_base_url` (`null` for `openai-compatible`), which the screen
uses as the Base URL placeholder and hint when nothing is inherited: the catalog is the only copy
of those defaults, so the screen never restates them.

`base_url` is the endpoint a turn would use, after user, workspace and environment. `PUT /settings`
writes the caller's own row when they have one, else the workspace row (the read path resolves
user-first, so writing the other row would store values that never win). The screen therefore
renders the Base URL field from `base_url_override` (that row's stored value, `null` when it
inherits) and uses `base_url` only as the placeholder. `base_url_source` names the winning layer
(`user`, `workspace`, `env` or `none`) so the form can say what an empty field inherits; it exists
because the value alone cannot say which layer it came from.

`agent_enabled` mirrors `PLATFORM_AGENT_ENABLED`. Settings and key storage **work while it is
false**: read, save, rotate and delete of provider/model/limits and keys all succeed, so a user
can configure everything before the agent is switched on. Only two things refuse: `POST /settings/test`
(`503 provider_unavailable`, `details.reason = "disabled"`) and any model turn. Nothing builds a
provider client at startup.

### Base URL (applies to `PUT /settings` and every stored URL)
`https://` only; no userinfo, query or fragment (existing `_require_https`); and the host must
not resolve to loopback, private (`10/8`, `172.16/12`, `192.168/16`), link-local (`169.254/16`),
CGNAT (`100.64/10`) or their IPv6 equivalents. Resolution happens on save and again before a
provider client is built, so a DNS rebind cannot pass (review gate P2). The deploy keeps an
egress rule denying `169.254.0.0/16` from the app container (P4), so a regression here is not
sufficient to reach the metadata endpoint.

`configured` is false when no key resolves; `key_last4` is then `null`, and no other key-derived
field is ever returned (review gate A2).

A stored key that cannot be opened (wrong KEK, a ciphertext copied into another row) refuses a
turn with `503 provider_unavailable`, `details.reason = "key_unreadable"`; it never falls back to
another layer, because that would bill a different owner (R6).

`prices.source` is `"table"` for a configured entry, `"fallback"` for the documented estimate
(only when no USD cap applies), and `"unset"` when a USD cap applies and the model has no price.
Under a cap an unknown model **fails closed**: the turn is refused with
`503 provider_unavailable`, `details.reason = "unknown_price"`,
`details.action = "set_model_price"`, and the screen shows that reason on the field (review gate
R5). The fallback is for display/estimates only; it must never stand in for a cap. Outside a USD
cap the token cap alone applies.

### `PUT /api/v1/agent/settings`
Tenant admin only. **Partial update**: an absent field is left unchanged, so saving only caps does
not need to repeat the pair. Body fields: `provider`, `model`, `base_url`, and `limits` with a
`tenant` layer only (`daily_usd`, `monthly_usd`, `daily_tokens`). The save lands on the caller's
own row when they have one, else on the workspace row: the read path resolves user-first, so
writing the workspace row while a personal row exists would store values that never win and the
form would snap back. Key columns are never written here; a provider change on a row that holds a
key re-seals it for the new provider (AAD binds the provider), leaving it untouched if it cannot
be opened. The audit row's `scope` follows the row written (`user` or `workspace`). `null` clears
where clearing is
meaningful: `base_url: null` removes the override, and a limit `null` clears it so the scope
inherits. `provider: null` or `model: null` is `422 validation_error` with
`details.fields.<field> = "required"` - the pair cannot be cleared while the agent is configured.
Every limit must be **greater
than zero**; a non-positive value is `422
validation_error`, `details.fields = {"limits.tenant.daily_usd": "must_be_positive"}` (same for
`monthly_usd` and `daily_tokens`), because `0` caps everything at zero and reads as a mistake.
Validates `base_url` is
`https://` with no credentials, query or fragment **and that its host resolves only to public
addresses** - but only when the caller actually changes it. The screen sends `base_url` only when
the field differs from `base_url_override`; the value it displays while inheriting comes from
`base_url`/`base_url_source` and is never echoed. An unchanged value that does arrive (an older
client) is ignored, not revalidated and not written as an override. Returns the new `GET` body.
`422 validation_error` with `details.fields` otherwise. Saving the same values again writes no
audit row.

The `limits.tenant` read model always carries `daily_tokens` (null when no tenant override is
set), so a cap the route accepts is visible on the same screen that wrote it. `source` is
`tenant` when any tenant cap is set, `unset` otherwise.

This route is tenant-scoped, so a `global` layer or `allow_platform_key` is refused here with
`422`, `details.fields = {"limits.global": "separate_route"}` (or
`{"allow_platform_key": "separate_route"}`) even for a platform admin. Global settings have their
own route so a tenant admin's screen can never reach them.

### `PUT /api/v1/agent/settings/global`
Platform admin only. Body: optional `daily_usd`, `monthly_usd`, `allow_platform_key`; omitted
fields are left unchanged and `null` restores the environment default. Values must be **greater
than zero**: `0` is not a supported "no ceiling" yet, because the config refuses a zero ceiling
and no turn path consumes the saved rows, so accepting it would document a state with no effect.
A non-positive value is `422 validation_error` with
`details.fields = {"limits.global.daily_usd": "must_be_positive"}` (same for `monthly_usd`). The
request schema deliberately carries no numeric constraint: a Pydantic `gt` failure returns a bare
`422` with no field details, and the screen needs the field key. Returns the new `GET` body.
`403 forbidden` for anyone without the platform operator flag. An audit row `limits_saved` is
written at `scope = "global"`. The saved USD ceilings are **enforced** on the turn path: the
global gate holds every tenant to the smaller of the environment ceiling and this row.

### `PATCH /api/v1/agent/settings/limits`
Saves one layered spend cap per call. Body:

```json
{"scope": "member", "user_id": "…", "daily_usd": 0.5, "monthly_usd": null,
 "daily_tokens": null, "monthly_tokens": 800000, "daily_tasks": null}
```

`scope` is `"self"` (the caller's own caps), `"workspace"` (the whole workspace's caps) or
`"member"`. **`"member"` with a `user_id` is that one member's own row; `"member"` without a
`user_id` is the workspace's member default** — the policy members inherit when they set
nothing of their own. `"member_default"` is accepted as the explicit alias for that same
default layer, and the GET reports it under `limits.spend.member_default`. Every cap field is
optional; an absent field is left unchanged and `null` inherits (clears the stored value).
`daily_tasks` (the daily task allowance) rides the same scopes and layers; it is stored with
the run limits and resolved by `run_limits.daily_task_limit` (member default between the
workspace row and a member's own override; a member's own value is the allowance only on a
BYOK run). Returns the new `GET` body.

PR B (item 29) adds three fields on the same body, stored in the same run-limits JSONB (no
migration): `credits_per_1k_tokens` (the credit price per 1,000 tokens of platform-funded
usage), `monthly_credits` (the total credit budget per calendar month) and `rpm` (task
starts per rolling minute). The price is workspace-scope only (`422` with
`details.fields = {"<scope>.credits_per_1k_tokens": "workspace_only"}` elsewhere) and resolves
workspace row → `PLATFORM_AGENT_CREDITS_PER_1K_TOKENS` → default 1.0. The two caps resolve as
the minimum of the set layers (operator env cap `PLATFORM_AGENT_MONTHLY_CREDITS` /
`PLATFORM_AGENT_RPM`, workspace, member default, self), so a member can only lower their own
cap; unset monthly credits mean uncapped and unset RPM defaults to 60. They are enforced at
task start (`spend_limits.enforce_credits_rpm`) for platform-funded turns only: BYOK usage is
charged no credits and BYOK starts count toward neither cap. Refusals are `429 rate_limited`
with `details.scope` `"credits"` or `"rpm"`, the winning `layer`, `limit` and
`retry_after_seconds`. The GET reports them under `limits.spend.credits` with this member's
`spent_credits_month` and `rpm_used_last_minute`.

- Permissions: `self` for any member; `workspace`, the member default and any member's row for
  a workspace admin (a platform admin qualifies everywhere). Everyone else gets
  `403 forbidden`.
- A `user_id` that is not a member of the caller's workspace answers `404 not_found` — never
  `403`, so ids from another workspace are not probeable (the cross-tenant rule).
- A `self` save that names another `user_id` is `422`,
  `details.fields = {"user_id": "not_self"}`.
- Zero and negative values are refused with `"must_be_positive"`; a value above the bound its
  layer leaves is refused with `"above_ceiling"` and `details.ceiling` set to that bound (`0`
  never means "no cap"; `null` inherits). The bounds are the layers above the one being saved:
  a member is bounded by the member default, the workspace caps and the operator ceiling; the
  workspace caps are bounded by the product-wide ceilings (`PLATFORM_AGENT_GLOBAL_*`, minuted
  with a saved global row). Token fields have no aggregate ceiling in the environment, so a
  workspace token cap is unbounded; `daily_tasks` is bounded by its rail (2000).
- Each changed field is audited as `limits_saved` with its
  `limits.spend.<scope>.<field>` name.

### `PUT /api/v1/agent/settings/key`
Save or rotate the caller's key (a workspace admin's call affects the workspace scope).

```json
{"scope": "user", "provider": "openai", "model": "gpt-4o-mini", "base_url": null, "api_key": "sk-..."}
```

`scope` is `"user"` (default) or `"workspace"` (admin only). `model` and `base_url` are optional
per-scope overrides; when omitted the scope inherits the layer below it, then the tenant
settings, then the environment.
- Encrypted with AES-256-GCM before insert; the key comes from the server secret
  (`PLATFORM_AGENT_KEY_ENCRYPTION_KEY`, base64 32 bytes), never from git and never from the
  database. Startup refuses when it is absent, so there is no plaintext mode.
- AAD binds the ciphertext to `tenant_id | scope_id | provider`, so a ciphertext copied between
  rows fails to decrypt (review gate S4).
- Nonce is 12 random bytes per write; ciphertext is stored with a version prefix
  (`v1.` + base64(nonce || ciphertext)) so the format can rotate (S1, S2).
- The response is metadata only: `{"provider","scope","last4","updated_at"}`.
- An empty `api_key` is `422`; the same key re-saved is idempotent (no audit row).

### `DELETE /api/v1/agent/settings/key?scope=user`
Deletes the stored key for that scope. `204`. Works even while the agent is disabled.
Audit entry `key_deleted`.

### `POST /api/v1/agent/settings/test`
One cheap call with the resolved credential: `{"ok": true, "latency_ms": 320}` or
`{"ok": false, "code": "provider_unavailable", "reason": "invalid_key"|"model_not_found"|"timeout"}`.
Two reasons were added during implementation and the screen should treat any non-`ok` the same:
`request_failed` (transport error) and `provider_error` (any other non-2xx status). A saved URL
that fails the safety check just before the call answers
`503 provider_unavailable`, `details.reason = "unsafe_endpoint"`.
Never echoes provider error bodies (they can contain the key). Rate limited per user **and** per
tenant, bounded timeout, one request, no retries (review gate P5). While the agent is off it
refuses with `503 provider_unavailable`, `details.reason = "disabled"`: it is the only settings
route that would call a provider, and none may run before enablement (G1).

### `GET /api/v1/agent/usage?tz=Asia/Ho_Chi_Minh`
`{"timezone": "Asia/Ho_Chi_Minh", "today": {"usd": 0.21, "tokens": 18400, "turns": 7}, "month": {"usd": 1.40, "tokens": 121000, "turns": 42}, "caps": {"user_daily_usd": 1.0, "tenant_daily_usd": 10.0, "global_daily_usd": 15.0, "global_monthly_usd": 200.0}, "by_billing": {"platform": 0.18, "byok": 0.03}}`.

`today` and `month` are the UTC windows the caps are enforced on; `tz` only changes the label
the screen prints, not the accounting. Any `tz` the server cannot resolve is `422`.

## 4. Storage

New table `platform_agent_model_settings` (`tenant_id`, `user_id` nullable, `scope`,
`provider`, `model`, `base_url`, `key_ciphertext`, `key_last4`, `key_updated_at`, `updated_by`,
timestamps) and `platform_agent_model_prices` (`provider`, `model`, `in_per_mtok`,
`out_per_mtok`, `updated_by`, timestamps). One forward migration
(`0024_agent_model_settings`), nullable at first, no key material in defaults (M1); downgrade
drops both tables and is documented as destructive (M2). Unique keys: `(tenant_id, user_id,
scope)` and `(provider, model)`, so a race cannot leave two active keys for one scope (M3).

The member-default scope and `monthly_tokens` arrive in migration `0035_agent_spend_limits`.

Two more tables, added because the caps and the flag need persistence (migration
`0025_agent_policy_settings`):

- `platform_agent_policy_settings` — `scope` (`global` | `tenant` | `user` |
  `member_default`), nullable
  `daily_usd`, `monthly_usd`, `daily_tokens`, `monthly_tokens`, `allow_platform_key`,
  `updated_by`, timestamps (migration `0035_agent_spend_limits` widened `scope`, added
  `monthly_tokens` and the `member_default` scope with its own unique index).
  A missing row — or a null field — means "fall back to the layer above, then the
  environment", so an empty table reproduces the env-only caps. `global` rows have NULL tenant
  and user; `member_default` rows have a tenant and a NULL user; the spend layers are resolved
  by `spend_limits.resolve` as the minimum of every layer that is set.
- `platform_agent_settings_audit` — one typed, append-only row per write:
  `id`, `tenant_id`, `actor_id`, `actor_role` (the role at the time, because roles change),
  `action`, `scope`, `provider`, `model`, `changed_fields` (JSONB, field names from a fixed
  vocabulary), `created_at`; indexes `(tenant_id, created_at)` and `(actor_id, created_at)`.
  `action` is checked against `settings_saved`, `key_saved`, `key_rotated`, `key_deleted`,
  `limits_saved`; `scope` against `user`, `workspace`, `tenant`, `global`. There is deliberately
  **no `last4` and no free-text summary**, and `changed_fields` is validated in code so a later
  contributor cannot put a value in it. SQLAlchemy `before_update` and `before_delete` listeners
  raise: updating or deleting a row is a bug, not an edit. There is **no FK cascade** from tenant
  or user deletion, so deleting a workspace does not erase the evidence of what was done in it.
  A hard workspace delete must call the settings service's guard before deleting: it counts audit
  rows and returns `409 conflict`, `details.reason = "audit_history"`, "not deleted by this route,
  contact the platform operator". It does not say "archive", because `platform_tenants` has no
  `deleted_at` and no archive path exists; adding one and filtering reads is a separate change.
  Account deletion is unaffected because it tombstones the user rather than deleting the row.

Key rotation (S6): the KEK is a single 32-byte secret; the v1 format has no per-row data key, so
rotating the KEK means re-encrypting every row with a small script that decrypts with the old
key and writes with the new one. The plan is recorded in the runbook before the first real key
is stored; until then the KEK is treated as permanent.

Backups carry ciphertext only. Restoring on a new host requires the KEK from the secret store;
without it every stored key is unreadable and the agent reports `not_configured` (S5).

Audit rows carry `action` (`settings_saved`, `key_saved`, `key_rotated`, `key_deleted`,
`limits_saved`), actor, actor role, scope, provider, model and changed field names — **never the
key and never `last4`** (L5). Retention: 365 days, per the owner; the purge job is not written
yet, so nothing is deleted in the meantime.

A provider change on a scope re-seals that scope's stored key, because the AAD names the
provider; without that, changing the picker would silently orphan the key.

## 5. Owner decisions (questions from v1, now closed)

1. Global ceilings are editable by a platform admin in settings, with the environment values as
   defaults; they are not env-only.
2. The user's own key wins; the workspace key is used only when the member has none.
3. `allow_platform_key` is platform-wide, set by a platform admin.
4. Audit rows are kept 365 days.

## 6. The pricing conflict, resolved

The QA gate said (C2) "the USD cap applies only with both price keys; without them the token cap
still holds". #16 originally answered that with a documented fallback price so the cap always
bound. The owner has settled it: under a USD cap an unknown price **fails closed** with
`unknown_price` and `action = "set_model_price"`, because a fallback can undercount a real bill.
The fallback survives only as a display/estimate for an uncapped deployment, flagged
`prices.source = "fallback"`. #16 and #18 implement the same rule; both must agree before merge.

## 7. Workspace skills (added v1.1)

The tutor's built-in skill cards are code (`platform/agent/modes.py`), one set per mode. A
workspace can add its own cards and switch them on or off; the tutor honours the switch on the
next turn - a disabled card is not offered at all: its line leaves the prompt's skill index and
`skill.read` refuses the name. Rows live in `platform_agent_workspace_skills` (migration 0036);
account deletion never erases them (they belong to the workspace; deletion inventory EXEMPT).

Routes, mounted under `/api/v1`, same envelope rules as above:

| Route | Who | What |
|---|---|---|
| `GET /agent/skills` | any verified member | `{"skills": [...]}` - the workspace's rows first, then the built-ins read-only (`source: "builtin"`, `mode` names the mode that carries them, `enabled: true`). List answers never contain a card body. |
| `POST /agent/skills` | workspace admin | `{"content": "<SKILL.md text>", "name"?, "description"?}` -> `201` one skill view. Frontmatter `name`/`description` are read from the file; payload values win. Other frontmatter keys are ignored. |
| `PATCH /agent/skills/{name}` | workspace admin | `{"enabled": bool}` -> the skill view. Built-in names are refused `422 {"name": "builtin_not_toggleable"}`; an unknown name (or another workspace's) is `404 not_found`. |

A skill view is `{name, description, enabled, source, added_by, added_at, updated_at}` for
workspace rows; the preview of a body is a follow-up route, not a list field.

Caps and refusals (`422 validation_error`, `details.fields`):

- `name`: slug `^[a-z0-9][a-z0-9-]{0,39}$`; `required` / `too_long` / `invalid` / `reserved`
  (a built-in card's name) / `already_added`.
- `description`: `required` / `too_long` (over 120 chars after whitespace collapse).
- `content`: `required` / `too_long` (over 4000 chars) / `invalid_frontmatter`
  (unclosed fence, a non-mapping line, or a closing fence not followed by a newline).
- `skills`: `too_many` (6 per workspace).

The caps are the prompt budget made policy: the run's index adds at most six
`- name: description` lines (name <= 40, summary <= 120), pinned by
`modes.WORKSPACE_SKILL_INDEX_BUDGET_CHARS` tests. The runtime loads at most six enabled rows
even if the table is edited by hand. A skills read that fails degrades to the built-in cards
only - guidance, not authority - and logs a warning.
