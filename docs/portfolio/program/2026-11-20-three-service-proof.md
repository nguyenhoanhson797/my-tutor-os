# Three-service E2E proof - 2026-11-20

Closes the last unproven column of the release: the **provider-on** pass. The suite now runs
twice with a real model and twice without one, on one tag set, with clean trees.

## Tag set

| repo | commit | tree |
|---|---|---|
| `mytutoros-web` | `188599d468256c4fa8224f74072f29cff9570bb7` | clean |
| `mytutoros-api` | `c568e34dd59108bc9f708d64adea165278d37641` | clean |
| `mytutoros-agent` | `4cd67e6dd03affa08a4702b62297eb92373c67fd` | clean |

`tagSetStable: true`. Tags remain owner-controlled; this run only recorded local SHAs.

## Results

| mode | run | journeys | unexpected | wall |
|---|---|---|---|---|
| provider **on** | run1 | 5/5 | 0 | 113 s |
| provider **on** | run2 | 5/5 | 0 | 111 s |
| provider **off** | run1 | 5/5 | 0 | 105 s |
| provider **off** | run2 | 5/5 | 0 | 99 s |

Artifacts, copied from `.e2e/evidence.json` immediately after each mode finished (the file is
overwritten per run):

- `docs/portfolio/evidence/2026-11-20-three-service-provider-on.json` - `outcome: passed`,
  0 blockers
- `docs/portfolio/evidence/2026-11-20-three-service-provider-off.json` - `outcome: passed`,
  2 blockers, both the intentional `provider turn: LLM_API_KEY is not set` annotation

## What "provider on" means here

The harness received `E2E_PROVIDER_KEY` for the run and forwarded it to the Agent as
`LLM_API_KEY`, with `E2E_PROVIDER_BASE_URL=https://api.ai-box.vn/v1` and
`E2E_PROVIDER_MODEL=openai:qwen3.8-flash`. Evidence that a real turn happened, not a
placeholder:

- `agent.log`: 7 x `POST https://api.ai-box.vn/v1/chat/completions -> 200 OK` across the two
  runs.
- `POST /threads/{id}/runs -> 200`, and the spec's assertion that `main` grows by more than
  20 characters after the learner's own turn appears in the thread.
- `E2E_PROVIDER_AVAILABLE=1`; a blocked turn would have been annotated instead of passed.

With the key absent, the same journey passes with the turn **blocked and annotated**, which
is the correct provider-off result rather than a silent skip.

## What it took to get a trustworthy run

Three attempts failed before this one, and none of them failed on the product:

1. **The reset cleared the wrong keys** (`188599d`). The BE keeps
   `mt:rl:signin-fail:<email>` and `mt:rl:signin-lock:<email>`; the harness cleared
   `mt:rl:login-ip:*` and `mt:lock:signin:*`, which are the monolith's names. The failure
   counters and locks therefore survived every run: `be.log` showed 11 x
   `POST /auth/token -> 429`, and a run that lost a couple of attempts locked the account for
   the next one.
2. **The agent assertion measured the wrong page** (`188599d`). The home's cold open is a
   briefing stage that morphs into a thread on the first turn, so `main` legitimately shrinks
   before the answer streams. The spec compared the thread against the briefing and failed on
   a fresh database while passing on a reused one. It now measures growth from the thread.
3. **Dev-mode compiles lost races.** `web.log` had 31 abort/timeout events and compiles up to
   30.9 s; the builder's `Add module` waits 20 s. These runs use `--fe start` with a
   production build, which removed the class: 99-113 s per pass instead of 4-5 minutes.

## Reproduction

```powershell
$key = ((Get-Content monolith\deploy\.env | Where-Object { $_ -match '^PLATFORM_LLM_API_KEY=' }) -split '=',2)[1].Trim()
$env:E2E_PROVIDER_KEY = $key
$env:E2E_PROVIDER_BASE_URL = 'https://api.ai-box.vn/v1'
$env:E2E_PROVIDER_MODEL = 'openai:qwen3.8-flash'
cd mytutoros-web
node scripts/three-service-e2e.mjs --runs 2 --fe start
```

For the provider-off pair, omit the three `E2E_PROVIDER_*` variables. The build must be made
with the harness's public env (`NEXT_PUBLIC_API_BASE=http://127.0.0.1:8000`,
`NEXT_PUBLIC_AGENT_BASE=http://127.0.0.1:8002`, `NEXT_PUBLIC_AGENT_TRANSPORT=true`).

## What this does not prove

- Backup/restore and deletion-ledger replay on the real local MinIO.
- A release tag; tags stay with the owner.
- The rollback path with the new services stopped and the monolith on the same ports. The
  fallback itself was exercised separately
  ([`2026-11-20-rollback-exercise.md`](2026-11-20-rollback-exercise.md)).
