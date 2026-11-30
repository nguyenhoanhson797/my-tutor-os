# 83 - Own-account agent backends (0.0.8)

## Goal

MyTutorOS 0.0.8 must let a user run the tutor agent on an AI subscription they already
have, the way MausBot does: Claude, Codex, Antigravity and OpenCode, through their CLI or
ACP, signed in with the user's own account.

## Hard requirement

- The user does **not** configure a provider, key or model id again. The product detects
  what is installed and signed in, and lists each backend's **native** models.
- Existing CLI sessions are reused; no second login inside MyTutorOS.
- API-key providers stay available and unchanged as a fallback.

## Scope

1. Backend registry: one adapter per backend (claude, codex, antigravity/agy, opencode),
   CLI mode and ACP mode where the tool offers it.
2. Detection and health: binary present, version, signed-in state, per-backend capability
   (streaming, tools, images, model switch).
3. Native model list: read from the backend itself (ACP `session/new` model list, CLI
   `models` command, or its config), never a hand-maintained table.
4. Auth hand-off: start the backend's own login on demand, show the URL/device code in the
   product, never store the subscription token.
5. Settings/UI: one page listing detected backends with model pickers; no provider form
   for these.
6. Fallback and errors: backend missing, signed out, rate-limited, CLI too old.

## Acceptance

- On a clean Windows install with `claude`, `codex` and `opencode` installed and signed in,
  the product offers all three plus their native model lists with zero manual entry.
- A model chosen in the picker is the model the next turn actually uses (proved by a trace).
- No subscription token is written to the database, logs or the installer.

## Sequencing

After 0.0.7 ships. Discovery and design may run in parallel with 0.0.7 hardening.
Slice 1 below is detection only (no turn routing, no runtime change), so it runs in
parallel with the 0.0.7 gate lane.

## Slice 1 — detection, health and the native model list

Ships `mytutoros/services/subagent/backend_probe.py` and one read-only route. It answers
"what is on this machine" and stops there: no ACP client, no login flow, no turn routing,
no UI.

### Flag

`PLATFORM_AGENT_BACKENDS_ENABLED` (default **off**), read in
`PlatformSettings.agent_backends_enabled` from the environment at process start. While it
is off, the route answers the standard `404 not_found` envelope, exactly as an older build
without the route would. Turning it on needs a restart.

### Route

`GET /api/v1/agent/backends` — the platform API's `agent_backends` domain. Auth is the
same as the other platform agent settings routes: a session plus a verified actor, so an
anonymous caller gets `401` before the flag is consulted. `Cache-Control: no-store`,
because the answer changes the moment a user signs in.

The response is the contract agreed with the web side:

```json
{"backends":[{"id":"claude|codex|antigravity|opencode","label":"Claude Code",
"installed":true,"version":"2.1.332","signed_in":true,"mode":"acp|cli",
"policy":"allowed|conditions|pending|blocked","available":true,
"models_source":"cli|acp|none","models":[{"id":"gpt-5.4","label":"GPT-5.4"}],
"reason":"not_installed|signed_out|models_require_acp|error"}]}
```

- Exactly four backends, in the order above.
- `signed_in: null` means unknown. `available` is false only when a turn cannot run:
  the binary is missing, the tool's own status command says signed out, or the
  backend's policy is `blocked`.
- `reason` is `null` when nothing needs explaining. `models_require_acp` means the models
  are not listable without an ACP `session/new`, which this slice does not build —
  it is not an error.
- `models_source` is `cli` when the tool listed its own models, `none` otherwise. `acp`
  is reserved for the slice that adds the ACP client.

### Policy

Detection answers "what is on this machine"; `policy` answers "what may this product
use". It is copied from Vera's terms review (docs/design/82) and is never derived from a
probe, so a healthy binary can still be unusable:

| Backend | Policy | Meaning |
| --- | --- | --- |
| claude | `conditions` | Allowed with the user's own installed binary and sign-in; no token storage, no proxying |
| codex | `pending` | Sign in with ChatGPT awaits OpenAI's confirmation; it must not become the default backend |
| antigravity | `blocked` | google-antigravity/antigravity-cli#1493 permits interactive ACP only when a human drives the session and prohibits `agy acp` as a worker inside a third-party harness — the tutor is that harness |
| opencode | `conditions` | Allowed per provider: Claude through the Claude Agent provider, ChatGPT through Sign in with ChatGPT, no shared keys, no resale |

**A `blocked` backend never reports `available: true`**, even when installed and signed in.
Detection stays on for all four so the answer remains honest ("it is here, but we may not
use it") rather than hiding a fact. The review is a code change here until it is moved into
config; a policy change is a one-line edit per backend.

### How each field is obtained

| Field | Source |
| --- | --- |
| installed | `shutil.which` on PATH (PATHEXT, so a Windows `.cmd` shim counts), then the known install directories (`~/.local/bin`, `%APPDATA%\npm`) |
| version | the tool's own `--version`, reduced to the first version-shaped token |
| signed_in | `claude auth status` (`loggedIn` JSON), `codex login status` (text), `opencode auth list` (credential rows). `agy` has no non-interactive status command (google-antigravity/antigravity-cli#1069), so it stays `null` |
| mode | `cli` for claude/codex/opencode (the drivers already exist), `acp` for agy (ACP-only) |
| policy | set from Vera's terms review (docs/design/82), never probed |
| models | `codex debug models` (JSON, with `--bundled` when the network refresh answers nothing) and `opencode models` (one `provider/model` slug per line). claude and agy return `none` + `models_require_acp` |

The binary name is not written down twice: each spec names the existing driver in
`services.subagent.registry` and takes its `cli_command`.

### Safety

- No token, key, cookie or auth file is opened, parsed, logged, returned or stored. The
  only account answer is the boolean the tool's own status command prints.
- Policy is applied where the answer is built: a `blocked` backend's `available` is false
  before any caller sees it, so the web side cannot offer it by mistake.
- The response never echoes a status command's raw output; a test feeds a fake
  `access_token` through and asserts it cannot appear.
- The runner is injected (`CommandRunner`), so tests script every command: no real CLI is
  spawned and no prompt is sent. A test also forbids file writes during detection.
- The answer describes the host, not a tenant. That is correct for the local and desktop
  profiles; it is why the route defaults off in a shared deployment.
- Not in this slice: rate limiting, login hand-off, ACP, and any change to turn routing.

### Proof

- `tests/services/test_backend_probe.py`: not installed, signed out, claude/agy
  `models_require_acp`, Codex's six-model catalog (and the bundled fallback), opencode's
  slug parse, a failing model command as `error`, no echoed credential, no disk writes,
  binary discovery, version parsing, every backend's policy, and a blocked backend staying
  unavailable even when a status command says it is signed in.
- `tests/platform/agent/test_backends_http.py`: flag off → 404, anonymous → 401, and the
  exact wire contract (including `policy`) with a scripted probe. Runs against throwaway
  PostgreSQL + Redis, as the other platform agent routes do.
