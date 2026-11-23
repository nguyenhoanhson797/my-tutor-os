# Three-service E2E proof - 2026-11-20

Closes the last unproven column of the release: the **provider-on** pass. The suite now runs
twice with a real model and twice without one, on one tag set, with clean trees.

## Tag set

| repo | commit | tree |
|---|---|---|
| `mytutoros-web` | `c107aa741e3b78b36bf732d754d55f3f02ad60c7` | clean, `dirty.web = 0` |
| `mytutoros-api` | `c568e34dd59108bc9f708d64adea165278d37641` | clean, `dirty.api = 0` |
| `mytutoros-agent` | `4cd67e6dd03affa08a4702b62297eb92373c67fd` | clean, `dirty.agent = 0` |

`tagSetStable: true` for both modes. Tags remain owner-controlled; this run only recorded local
SHAs. The recorded web SHA is the code that ran; the store commits that record this proof come
after it, as before.

This pair replaces the `188599d` pair. That run is still in git history and its numbers are in
the failed-attempts log below; it carried one asterisk this pair does not - the harness reported
`web working tree is dirty (1 paths)` because the tracked `next-env.d.ts` held the `next dev`
variant and the production build rewrote it. See "Field-state consistency" for the fix.

## Results

| mode | run | journeys | unexpected | blockers | wall |
|---|---|---|---|---|---|
| provider **on** | run1 | 5/5 | 0 | 0 | 109 s |
| provider **on** | run2 | 5/5 | 0 | 0 | 101 s |
| provider **off** | run1 | 5/5 | 0 | 2 blocked | 97 s |
| provider **off** | run2 | 5/5 | 0 | 2 blocked | 94 s |

Artifacts, copied from `.e2e/evidence.json` immediately after each mode finished (the file is
overwritten per run):

- `docs/portfolio/evidence/2026-11-20-three-service-provider-on.json` - `outcome: passed`,
  `feMode: start`, `tagSetStable: true`, `dirty` all `0`, 0 blockers
- `docs/portfolio/evidence/2026-11-20-three-service-provider-off.json` - `outcome: passed`,
  `feMode: start`, `tagSetStable: true`, `dirty` all `0`, 2 blockers, both the intentional
  `provider turn: LLM_API_KEY is not set for the harness` annotation

## Field-state consistency (`ad3c02e`)

The owner's last UI ask was that every field look and behave the same. Two states did not:

- **Focus drew two rectangles.** `app/globals.css` gives every focusable a `:focus-visible`
  outline. On an affixed field (password, search with a prefix) the inner `<input>` drew that
  outline inside the wrapper's padding, on top of the wrapper's own ring, so the password
  field showed a ring within a ring while the plain email field showed one.
- **Autofill ignored the theme.** Chrome paints its own background over an autofilled field,
  so a saved credential was the one field on the page outside the theme.

The fix, recorded as a contract in `DESIGN_SYSTEM.md` ("Field states: one owner per state"):

- `shared/ui/antd-overrides.css` - `.ant-input`, `.ant-input-affix-wrapper input`,
  `.ant-input-number input` and `.ant-select input` draw no outline; the field root keeps the
  kit's `--shadow-focus` ring. One owner per state.
- `shared/ui/field-states.css` (new, imported by `globals.css`) - `input:-webkit-autofill`
  repaints with `--color-surface` / `--color-text`. It lives beside `antd-overrides.css`
  because `:-webkit-autofill` matches no element in jsdom, and that stylesheet's selectors are
  asserted against rendered markup.

Verified in the built app at `localhost:3000/signin`, not in source: focused email
(`.ant-input`) and focused password (inside `.ant-input-affix-wrapper-focused`) both report
`outline: none` on the inner element, a 3 px `rgb(6,6,6)` ring on the root, and the same
border colour. The autofill rule ships in the production CSS chunk with the token variables
intact; the browser's own autofill state still needs a human with a saved credential to
confirm the repaint, and that is stated as unproven below.

The repo's own guards rejected two earlier attempts, which is why the split exists: the
raw-design scan (`tests/design/no-raw-design-classes.spec.ts`) scans `app/` and excludes
`shared/ui/`, so an autofill rule in `globals.css` was a raw value in a scanned root; and
`tests/design/antd-selectors-live.spec.tsx` fails any selector that matches no rendered antd
markup. It also caught a `textarea` inside an affix wrapper, which no antd component renders -
removed rather than kept "just in case". The `.ant-picker` selector is deliberately absent
until a picker exists in the kit.

`c107aa7` follows it and changes no product code: `next-env.d.ts` now holds the build variant
(`.next/types`) that `npm run build` and `npm run typecheck` both write. It held the dev
variant, so every production build dirtied the tracked file and the harness reported
`web working tree is dirty (1 paths); the SHA is not the code that ran`. The run below is the
first with an unhidden clean tree.

## What "provider on" means here

The harness received `E2E_PROVIDER_KEY` for the run, the key preflight answered 200 before
anything started, and the key was forwarded to the Agent as `LLM_API_KEY`, with
`E2E_PROVIDER_BASE_URL=https://api.ai-box.vn/v1` and
`E2E_PROVIDER_MODEL=openai:qwen3.8-flash`. What the pair proves at `c107aa7`:

- On: the agent journey passes with `E2E_PROVIDER_AVAILABLE=1` and carries **no** blocked
  annotation. The spec only reaches that path after `POST /threads/{id}/runs -> 200` and its
  assertion that `main` grows by more than 20 characters once the learner's own turn appears.
- Off: the same journey passes with the turn blocked and annotated once per run - the
  deliberate `provider turn: LLM_API_KEY is not set for the harness` blocker, not a silent
  skip.

The per-request count is not re-measured here. The `188599d` run recorded 7 x
`POST https://api.ai-box.vn/v1/chat/completions -> 200 OK` in `agent.log`; this harness
overwrites `.e2e/logs/agent.log` on every invocation, so the provider-off run replaced it, and
the surviving archive under `.e2e/runs/{run1,run2}` is the off run's. The annotation-free pass
above is the evidence that survives at this SHA; the request count belongs to the earlier run
and is labelled as such.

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

- The `:-webkit-autofill` repaint with a human's saved credential. The rule ships and uses
  theme tokens, but Chrome's autofill state cannot be triggered from a fresh profile under
  automation, so a person signing in with a saved password is the only confirmation.
- Backup/restore and deletion-ledger replay on the real local MinIO.
- A release tag; tags stay with the owner.
- The rollback path with the new services stopped and the monolith on the same ports. The
  fallback itself was exercised separately
  ([`2026-11-20-rollback-exercise.md`](2026-11-20-rollback-exercise.md)).
