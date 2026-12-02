# 84 — The acceptance proof for own-account CLI backends (0.0.8 slice 2b)

This is the proof page for the own-account CLI backend feature: for every rule the
turn routing must satisfy, the exact command or test assertion that demonstrates it
— not prose. It also records what a human must do to prove a **real** turn on each
backend once the flags are on, the release-build flag step, and the gaps the code
cannot prove. No code changes are part of this doc.

Sources of truth:

- **Slice 2a (merged)** — `340abd99` / #256 on `main`: backend detection
  (`services/subagent/backend_probe.py`, `GET /agent/backends`), the saved choice
  (`platform_agent_model_settings`, migration 0035), save validation against a live
  probe (`PUT /agent/settings`).
- **Slice 2b (in review)** — `platform/agent/cli_backend.py`, the routing hook in
  `platform/agent/tasks.py`, and `tests/platform/agent/test_cli_backend.py`. The
  commands below name those files; they run the moment Lin's PR merges. Until then
  they run against that PR's head.
- Design: docs/design/83 (the plan), docs/design/82 (the terms verdict that decides
  selectability).

All pytest commands run from `monolith/application`. The web check suite and the
pre-merge gate (`pwsh monolith/runtime/mtos.ps1 check-pr <number>`) cover the whole
diff as usual; this page only lists the checks that prove the *behavior*.

## 1. The rules and their exact proof

The 2b test module injects every external seam — the probe, the registry lookup and
the session store — and scripts a `FakeBackend` connector, so **no real CLI is ever
spawned** by the tests. The refusal tests additionally booby-trap the registry seam
(`get_backend` raises `AssertionError`), so a turn that should never start cannot
silently reach a driver.

### 1.1 The selected backend is the one that answers; no real CLI is spawned

```
pytest tests/platform/agent/test_cli_backend.py::test_the_saved_choice_sends_the_turn_through_the_selected_backend
pytest tests/platform/agent/test_cli_backend.py::test_the_saved_model_reaches_the_backend
```

Asserted by the tests: the fake backend records exactly one consult whose question
is the learner's own message (`backend.calls[0]["question"] == "What should I
practise today?"`), the saved model reaches the backend's config (`"claude-x"`;
`""` when the save had `model = None`, which is the tool's own choice), and
`run.started` is recorded with `engine: "cli-backend"`, `backend: "claude"`. No
subprocess is launched anywhere in the module: the driver under test *is* the fake.

### 1.2 The provider path is untouched when no choice is saved

```
pytest tests/platform/agent/test_cli_backend.py::test_with_no_saved_choice_the_provider_path_is_unchanged
```

`run_backend_turn` is monkeypatched to raise `AssertionError("no saved choice, no
CLI turn")`; the test proves `run_platform_agent` ran exactly once, the answer came
from the provider loop, and the provenance is `adapter_version: "tool-loop-v1"`.
The saved-choice read itself is tenant- and user-scoped:

```
pytest tests/platform/agent/test_cli_backend.py::test_a_saved_choice_never_crosses_tenant_or_user
```

A workspace-scope row for one tenant answers its own actor and returns `None` for
the fixture's outsider tenant/user, in both directions.

### 1.3 The backend disappears between save and turn → refuse closed

```
pytest tests/platform/agent/test_cli_backend.py::test_a_backend_that_vanished_from_detection_refuses_closed
pytest tests/platform/agent/test_cli_backend.py::test_a_refused_backend_fails_the_task_without_a_retry
```

An empty probe answer (the saved id is no longer reported) yields
`status="error"`, `code="backend_refused"`, `reason="unknown_backend"`. At handler
level the refusal publishes only an `error` event — the recorded event kinds are
exactly `["error"]`, so the run envelope never opened — and `_stop_retries` is
called: both refusal codes (`backend_refused`, `cli_backend_failed`) are in
`_NO_RETRY_CODES`, so there is no retry storm.

### 1.4 Policy refusals: codex `policy_pending`, antigravity `policy_blocked`, opencode `provider_guard`

```
pytest tests/platform/agent/test_cli_backend.py -k no_longer_selectable
```

The parametrized rows assert, per backend, that a re-probed health that fails
`selectable_for_tutor` refuses with exactly that reason while the registry
booby-trap proves no driver started:

| backend | probed health | refusal reason |
| --- | --- | --- |
| codex | `policy="pending"`, signed in, available | `policy_pending` |
| antigravity | `policy="blocked"` | `policy_blocked` |
| opencode | `policy="conditions"`, signed in, available | `provider_guard` |
| claude | `signed_in=None` | `sign_in_unknown` |
| claude | not installed / not available | `not_available` |

The same answer is owned server-side by `selectable_for_tutor`
(`tests/services/test_backend_probe.py::test_opencode_waits_for_its_per_provider_guard`
and the policy rows beside it) and mirrored at save time by `PUT /agent/settings`
validation:

```
pytest tests/platform/agent/test_settings_http.py -k tutor_backend
```

A save whose live probe refuses the backend is rejected with a `tutor_backend`
field error and the stored row is unchanged.

### 1.5 Claude only when installed and its own auth says signed in

The last two rows of the parametrized refusal test above are the claude cases:
`signed_in=None` (status unreadable/unknown) refuses `sign_in_unknown`, and not
installed / not available refuses `not_available`. On the probe side,
`tests/services/test_backend_probe.py` scripts `claude auth status` and asserts the
`loggedIn` answer drives `signed_in` — an unknown sign-in is never a confirmation
(`backend_probe.selectable_for_tutor` refuses it).

### 1.6 Session continuity across two turns

```
pytest tests/platform/agent/test_cli_backend.py::test_the_next_turn_resumes_the_same_cli_session
```

Two turns on one conversation: the first consult runs with `session_id=None` and
returns `s1`; the second consult resumes `s1`; the store ends holding `s2`. The
store key embeds the backend id (`cli_backend.session_store_key`), so switching
backends never resumes the previous backend's CLI session. A conversationless turn
touches no store key:

```
pytest tests/platform/agent/test_cli_backend.py::test_a_conversationless_turn_does_not_touch_the_session_store
```

### 1.7 Telemetry: engine `cli-backend` with the backend id and model

```
pytest tests/platform/agent/test_cli_backend.py::test_the_handler_routes_a_saved_choice_to_the_cli_backend
```

The handler records exactly `["run.started", "content", "run.finished"]`;
`run.started` and `run.finished` both carry `engine: "cli-backend"` and
`backend: "claude"` (run.started also carries the saved model), the task
provenance carries `engine`, `backend` and `backend_model`, and usage is
`{"total_tokens": 0, "total_cost_usd": 0}` — a subscription turn is not priced per
token (docs/design/83). On a real turn the same payload is readable by the owner:

```
curl -s -H "Authorization: Bearer <session token>" \
  http://localhost:8000/api/v1/agent/tasks/<task_id>/events | jq .
```

(`platform/agent/router.py` `GET /agent/tasks/{task_id}/events`, owner-only.)

### 1.8 The full refusal set and the failed-run code

`backend_refused` reasons: `disabled` (deployment flag off —
`test_the_flag_off_refuses_the_saved_choice`), `unknown_backend`, `policy_pending`,
`policy_blocked`, `provider_guard`, `not_available`, `sign_in_unknown`. A backend
that started and failed — a CLI crash, or an empty answer — fails the turn with
`cli_backend_failed` and its own reason:

```
pytest tests/platform/agent/test_cli_backend.py::test_a_failed_cli_run_fails_the_turn_with_its_reason
pytest tests/platform/agent/test_cli_backend.py::test_a_backend_that_answers_nothing_fails_the_turn
```

## 2. Proving a real turn on each backend, by hand (flags on)

This is the part no fake can prove: that a real CLI subprocess, signed into a real
account, answers a learner. It needs the flags on and the stack up:

- Stack: `pwsh monolith/runtime/mtos.ps1 start` — never started by hand; the worker
  needs the agent gateway.
- Server flag: `PLATFORM_AGENT_BACKENDS_ENABLED=true` for the API **and** the worker
  (`monolith/deploy/.env.example` documents it; the desktop local profile sets it in
  `desktop/src/config.js`; shared/cloud profiles stay dark). One command to check:

  ```
  curl -s -H "Authorization: Bearer <session token>" http://localhost:8000/api/v1/agent/backends \
    | jq '.backends[] | {id, installed, signed_in, policy, selectable, selectable_reason}'
  ```

  `404` means the server flag is off (the same answer an older build gives — the
  section then shows "Backends are not enabled on this server yet.").
- Web flag: `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS=true` at web build time (section 3).

Shared limits, for every backend below: no API key, token or credential file is
touched — the CLI's own subprocess talks to the tool, and the product never reads a
credential or logs CLI output; a signed-out, uninstalled or policy-refused CLI must
stop the turn with its reason and never fall back to the provider engines; the turn
records 0 tokens / 0 USD.

### claude — the only selectable backend today

1. If signed out, sign in with the tool's own command *outside* the product
   (`claude auth status` shows the account; the product never starts a login).
2. Settings → Agent → "Your own AI subscriptions": the claude card reads
   "Detected — uses your own account"; the model control says "Use claude's own
   model" (claude lists no models until the ACP client lands). Click
   **"Use for tutoring"**; the card gains the "Used by your tutor" badge.
3. Learner chat: type **"What should I practise today?"**. The answer streams from
   the CLI into the chat (content deltas; thinking/tool rows if the CLI emits
   them). Look for the answer text and no provider attribution.
4. Continuity: send a second message that refers to the first ("continue"). The
   backend resumes the same CLI session (per conversation + backend).
5. Telemetry: read the turn's events with the `curl` from 1.7 — `run.started` /
   `run.finished` carry `"engine": "cli-backend"`, `"backend": "claude"`.
6. Refusal, not fallback: sign out with the tool's own command, reopen the chat,
   send a message. The turn must stop with `backend_refused` and reason
   `sign_in_unknown` or `not_available`, the chat shows the error, and the events
   log contains the error **only** — no `run.started` with
   `engine: "cli-backend"`, no provider answer.

### codex — selectable only when the terms verdict changes

Today the probe answers `selectable_reason: "policy_pending"`; the card reads
"Waiting on OpenAI" and cannot be chosen, and `PUT /agent/settings` with it fails.
When docs/design/82's verdict changes to allowed/conditions, prove a real turn with
the same six steps as claude, choosing the model from the card's own dropdown
(codex reports its catalog; a model the tool did not report is refused at save).
Until then the acceptance is rule 1.4: the save refuses and a stale saved choice
refuses the turn — which a human can confirm by observing that codex cannot be
selected in Settings at all.

### antigravity — never selectable

Policy is `blocked` (`policy_blocked`); the card reads "Not supported for automated
tutor sessions." The human proof is exactly that inertness: the card offers no
usable choice and the save refuses. No real turn is possible by design; revisit
only when the terms review changes.

### opencode — selectable only when the per-provider guard exists

`selectable_reason: "provider_guard"`; the card reads "Connect an approved provider
in opencode, then reopen Settings." The real-turn proof is deferred until the guard
that can tell which upstream path a model would use exists (docs/design/82: "if the
guard cannot tell, default the opencode backend off"). Until then, rule 1.4 is the
acceptance: it cannot be selected or saved.

## 3. The release-build flag step

`NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS` gates the Settings section only; it is a
**web build-time** flag, inlined via `next.config.js`'s `env` block
(`normalizeBoolean`, default off). `AGENT_BACKENDS_ENABLED` is computed once at
module load from the inlined value, so exporting the variable after a build changes
nothing — the release bundle must be **rebuilt** with the flag in its environment.

What must be true before it is flipped for a release build:

1. Slice 2b is merged: a saved choice must have a reader — otherwise the section
   saves a setting nothing consumes.
2. The server side is on in that deployment: `PLATFORM_AGENT_BACKENDS_ENABLED=true`
   for API and worker, and `GET /api/v1/agent/backends` answers `200` (the command
   in section 2). It answers `404` while off, and the section shows the honest
   "not enabled on this server yet" message.
3. Section 1's checks are green on the release commit (`check-pr` is the gate).

The one command that shows it, on a running release build while signed in:

```
curl -s "http://localhost:3000/settings" -H "Cookie: <session cookie>" \
  | grep -c "Your own AI subscriptions"
```

`1` = the section (titled "Your own AI subscriptions") mounted, so the flag was
inlined true; `0` = it did not. In the desktop window the same check is visual:
Settings → Agent shows the section. (The settings page is a client shell, so this
proof has a caveat — see the gaps.)

## 4. Gaps — what the code cannot prove

- **Real CLI conversations.** The fake connector proves routing, not drivers: no
  automated test drives `claude`/`codex`/`opencode`/`agy` end-to-end (they need
  accounts, by design). The real-turn proof is manual, section 2.
- **The read-failure branch of the saved-choice lookup.** When
  `AgentTaskHandler._saved_tutor_backend` cannot read the row (no database, table
  missing) it logs and keeps the provider path; only the no-saved-choice branch has
  a test. A regression there would fail open to the provider path, not to the CLI.
- **A started-then-failed CLI run at handler level.** `cli_backend_failed` is
  unit-proven on `run_backend_turn`, but no handler-level test asserts its full
  envelope (`run.started` followed by the error, and the `run.finished` payload).
- **The CLI answer's output-contract rejection.** `_run_cli_backend_task` validates
  the CLI text with the same `validate_output` a provider answer must satisfy and
  refuses without retry — implemented, but no dedicated test.
- **Bridge caps against a chatty real CLI.** `MAX_EVENTS = 400` / `MAX_TEXT = 2000`
  are proven on the bridge with synthetic events, not against a real CLI's volume.
- **Web-flag observability.** No build artifact prints the inlined
  `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS` value; the `curl` in section 3 depends on
  the signed-in settings shell, and the About page proves only the build commit,
  not its flags.
- **Session store across worker restarts.** Continuity is proven in-process; the
  store (`services.subagent.sessions`) with the new `tutor-backend` kind is reused
  code, not re-proven for persistence across restarts.
- **Probe format drift.** Detection is only as accurate as each tool's status
  output; the tests script today's formats, and an upstream format change fails
  detection (refusing closed, never falling back) until the reader is fixed.
