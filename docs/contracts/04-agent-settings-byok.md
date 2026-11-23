# Agent settings, BYOK and limits — HTTP contract (v1, proposed)

Contract between the agent backend (`monolith/application`, branch base `local-trunk`) and the
settings screen owned by `tutor-ui`. Written before implementation so the screen can be built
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

Spend rules: platform-key usage counts against the per-user, per-tenant, global daily and global
monthly ceilings. BYOK usage is metered (`usage` rows carry `billing = "byok"`) but is exempt from
the USD ceilings; token limits still apply to every source.

## 3. Endpoints

### `GET /api/v1/agent/settings`
Returns the resolved configuration for the caller. Never a key.

```json
{
  "configured": true,
  "provider": "openai",
  "model": "gpt-4o-mini",
  "base_url": null,
  "key_source": "workspace",
  "key_last4": "b3f9",
  "key_updated_at": "2026-11-23T10:00:00Z",
  "prices": {"in_per_mtok": 0.15, "out_per_mtok": 0.60, "source": "table"},
  "limits": {
    "global": {"daily_usd": 15.0, "monthly_usd": 200.0, "source": "env"},
    "tenant": {"daily_usd": 10.0, "monthly_usd": 120.0, "source": "tenant"},
    "user":   {"daily_usd": 1.0,  "daily_tokens": 400000, "source": "default"}
  },
  "allow_platform_key": false,
  "agent_enabled": false,
  "permissions": {"can_edit_settings": true, "can_write_workspace_key": false},
  "providers": [
    {"id": "openai", "label": "OpenAI", "models": ["gpt-4o-mini", "gpt-4.1"]},
    {"id": "anthropic", "label": "Anthropic", "models": ["claude-sonnet-4"]}
  ]
}
```

`permissions` is computed for the caller in the active tenant, so the screen hides the admin caps
form and the workspace scope instead of provoking a 403. `providers` is the server's supported
list (a curated table in config, not a live provider call); an empty list means the screen falls
back to free text.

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

`prices.source` is `"table"` for a configured entry. An unknown model under a USD cap **fails
closed**: the turn is refused with `provider_unavailable`, `details.reason = "unknown_price"`
(review gate R5) and the screen shows that reason on the field. Outside a USD cap the token cap
alone applies.

### `PUT /api/v1/agent/settings`
Admin only. Body: `provider`, `model`, optional `base_url`, optional `limits` (`tenant`
layer; platform layer requires platform admin). Validates `base_url` is `https://` with no
credentials, query or fragment — the existing `_require_https` rule. Returns the new
`GET` body. `422 validation_error` with field-level `errors` otherwise.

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
`out_per_mtok`, `updated_by`, timestamps). One forward migration, nullable at first, no key
material in defaults (M1); downgrade drops both tables and is documented as destructive (M2).
Unique keys: `(tenant_id, user_id, scope)` and `(provider, model)`, so a race cannot leave two
active keys for one scope (M3).

Key rotation (S6): the KEK is a single 32-byte secret; the v1 format has no per-row data key, so
rotating the KEK means re-encrypting every row with a small script that decrypts with the old
key and writes with the new one. The plan is recorded in the runbook before the first real key
is stored; until then the KEK is treated as permanent.

Backups carry ciphertext only. Restoring on a new host requires the KEK from the secret store;
without it every stored key is unreadable and the agent reports `not_configured` (S5).

Audit rows carry `action` (`settings_saved`, `key_saved`, `key_rotated`, `key_deleted`,
`limits_changed`), actor, scope, provider, model and changed field names — **never the key and
never `last4`** (L5).

## 5. Open questions for the owner

1. Are global ceilings editable from the screen, or env-only plus a read-only display?
2. Does a workspace admin's key override a user's own key, or stay below it?
3. Is `allow_platform_key` per workspace (as written) or a single platform-wide switch?
4. Retention: keep an audit row forever, or 12 months?

## 6. One conflict to settle before implementation

The QA gate says (C2) "the USD cap applies only with both price keys; without them the token cap
still holds". PR #16 changes that on purpose, following the CTO brief: usage is priced at a
documented fallback when a price is missing, so the USD cap always binds. Both cannot be true.
Either #16 stands and C2 is read as "the token cap still holds" (it does), or #16 is reverted and
R5 — unknown price fails closed under a USD cap — becomes the only price guard. Decided by the
CTO with QA before any price table ships.
