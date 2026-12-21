# Environment values the owner must provide

Every value on this page goes into `monolith/deploy/.env` on the server, mode 600,
never committed. The template is `monolith/deploy/.env.example`; the placeholder
strings (`REPLACE_WITH_...`, `example.invalid`) are what `deploy.sh` refuses.

This table names the source of each value, not the value. Do not paste a value
into chat, a log, an issue or a commit. "Generated" means
`monolith/deploy/scripts/generate-secrets.sh` writes it on the server and prints
only the key name.

Shapes below are formats, not real credentials.

## Required for the first deploy

| Variable | Where it comes from | Example shape | Notes |
| --- | --- | --- | --- |
| `PUBLIC_HOST` | the hostname you chose | `lesson.example.org`, `203.0.113.10.sslip.io` | Hostname only: no scheme, no trailing slash, no path. Must already resolve to the VM before the first deploy, because Caddy requests a certificate at startup. |
| `CADDY_TLS` | your decision, usually nothing | empty | Leave empty for automatic Let's Encrypt. Exactly `internal` is the local rehearsal CA only; `deploy.sh` refuses anything else. An empty value is correct and expected, not a missing one. |
| `APP_TAG` | set by `deploy.sh` from its tag argument | `v0.1.0` | Leave empty in `.env`. Compose refuses to start without the variable, and the deploy script exports the tag it is deploying. `local` is refused in production. |
| `PLATFORM_PROFILE` | the template | `free` | `free` is the only value allowed for a public single-VM host. `scale` is for the managed topology (`compose.managed.yaml`). |
| `POSTGRES_DB` | template default, keep it | `my_tutor_os` | Changing it after the first start needs a fresh database volume. |
| `POSTGRES_USER` | template default, keep it | `tutor` | Same caveat as `POSTGRES_DB`. |
| `POSTGRES_PASSWORD` | generated | 64 hex characters | `generate-secrets.sh` fills it. Never reuse it elsewhere; changing it after the first start needs the database re-initialised. |
| `REDIS_PASSWORD` | generated | 64 hex characters | Same as `POSTGRES_PASSWORD`. Used by `compose.prod.yaml` only; `compose.market.yaml` runs no Redis and does not read it. When `PLATFORM_REDIS_URL` is set the API refuses to start if Redis does not answer. |
| `MINIO_ROOT_USER` | generated | `tutor-<12 hex>` | Object storage admin, internal to the host. |
| `MINIO_ROOT_PASSWORD` | generated | 64 hex characters | Same. |
| `PLATFORM_SIGNING_KEY` | generated | 64 hex characters | Signs sessions and Google login state. Rotating it signs every user out. Generate on the server only; never copy it between environments. |
| `PLATFORM_S3_BUCKET` | template default, or your bucket name | `tutor-private` | `deploy.sh` creates the bucket in MinIO if it is missing. Keep it private. |
| `PLATFORM_S3_REGION` | provider console | `us-east-1` | MinIO accepts `us-east-1`. Cloudflare R2 uses `auto`; B2 and AWS use their own region. |
| `PLATFORM_MAX_USER_ASSET_BYTES` | template default | `209715200` | Per-account storage ceiling (200 MiB). Caddy also caps each request body at 32 MB. |
| `PLATFORM_UPLOADS_PER_MINUTE` | template default | `20` | Per-account upload rate limit. |
| `PLATFORM_SMTP_HOST` | SMTP provider console | `smtp.brevo.com`, `smtp.resend.com` | Hostname only. Must not be loopback: `deploy.sh` refuses `localhost`, `127.0.0.1`, `::1` because the rehearsal sink would silently swallow verification mail. |
| `PLATFORM_SMTP_PORT` | provider console | `587` | 587 with STARTTLS only. The adapter does not support implicit TLS on 465. |
| `PLATFORM_SMTP_USERNAME` | provider console | `smtp-login-name` | Often an account id or a generated key name. |
| `PLATFORM_SMTP_PASSWORD` | provider console | provider-generated key | Treat as a secret: it can send mail as your domain. |
| `PLATFORM_SMTP_FROM` | a sender address you verified | `no-reply@example.org` | The domain must have SPF and DKIM from the provider, or mail lands in spam. `deploy.sh` refuses an empty value. |
| `PLATFORM_MAIL_RELAY_URL` | relay host | `https://mail-relay.example.org` | Base HTTPS URL of `monolith/relay`. Setting it selects the relay; without a token the app self-registers on first run. |
| `PLATFORM_MAIL_RELAY_TOKEN` | optional | provider-generated secret | Static per-install HMAC secret. When unset, the app generates its own pair and registers with the relay. Treat as a secret; never put it in the web build. |
| `PLATFORM_MAIL_RELAY_INSTALL_ID` | optional | `monolith` | Install id used with a static token. Ignored when the app self-registers. Not secret. |
| `PLATFORM_MAIL_RELAY_INSTALL_STATE` | optional | `<runtime>/data/user/mail_relay_install.json` | Where a self-registered install id and secret are stored, owner-only. Deleting it re-registers on the next send. |
| `PLATFORM_MAIL_RELAY_TIMEOUT_SECONDS` | template default | `10` | HTTP timeout for one relay request. |
| `PLATFORM_SIGNUP_CHALLENGE` | template default, keep it | `turnstile` | `deploy.sh` refuses anything but `turnstile` for a public host. `off` is rehearsal-only. While `PLATFORM_TURNSTILE_VERIFY_SIGNUP` is off (the default), it also drives the legacy server-side sign-up check: `turnstile` verifies the token with Cloudflare, `off` does not. With the new flag on, the server check runs regardless of it. It does not control the browser widget: the web app shows the widget when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set. |
| `PLATFORM_TURNSTILE_VERIFY_SIGNUP` | operator decision, only after the sign-up widget is live | `false` | New boolean, default `false`. When `true`, the API verifies the sign-up request's `challenge_token` with Cloudflare before creating an account and refuses the sign-up on a missing token, a failed check, or an unreachable Cloudflare (503, reason logged, never the token). Needs `PLATFORM_TURNSTILE_SECRET_KEY`; the API refuses to start without it. Turning it on where the widget is not shown refuses every sign-up. |
| `PLATFORM_SIGNUP_MODE` | operator decision, per pilot phase | `open` | `open` (default) is today's behavior. `invite_only` refuses a new account unless a row in `platform_signup_allowlist` carries the address; manage the rows with `GET/POST/DELETE /api/v1/platform-admin/signup-allowlist` as an operator. A taken address answers exactly as before, so the sign-up response cannot be used to probe the invite list. Unset is `open`. |
| `PLATFORM_TURNSTILE_SECRET_KEY` | Cloudflare Turnstile, site settings | `0x4AAA...` | Server-side verification. Never put it in the web build. Required when `PLATFORM_SIGNUP_CHALLENGE=turnstile` or `PLATFORM_TURNSTILE_VERIFY_SIGNUP=true`; the API refuses to start without it. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile, site settings | `0x4AAA...` | Public: it is inlined into the sign-up page at build time. Changing it needs a web rebuild, so set it before the first deploy. |
| `NEXT_PUBLIC_TURNSTILE_ENABLED` | template default | `false` | Turns the sign-up Turnstile widget on. Off unless `true`/`1`, and it still renders nothing without the site key. Inlined at build time, so changing it needs a web rebuild. |
| `NEXT_PUBLIC_FEEDBACK_URL` | the owner's mailto address or form URL | `mailto:team@example.org` | Where the in-product "Send feedback" link points. Optional: unset renders no link. Only `https:` and `mailto:` are accepted; anything else is ignored. Inlined at build time, so changing it needs a web rebuild. |
| `NEXT_PUBLIC_MARKETPLACE_URL` | the marketplace service's origin | unset (marketplace off); no hosted origin is live yet | Where the Settings > General Marketplace account card signs in (device-code flow, bearer tokens). Optional: unset (the default) means this build has no marketplace connected and nothing talks to one; the desktop refuses activation with `marketplace_host_not_configured`. The desktop reads the same value at build time through `prepare-runtime` (see desktop/README.md). Origin only, no path; `https:` anywhere, `http:` only for this machine (`http://127.0.0.1:8000` is the local stub). Separate from the local API and its session cookie. Inlined at build time, so changing it needs a web rebuild. |
| `NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY` | the marketplace service's Ed25519 public key | unset (install refuses) | Public key, inlined at build time like `NEXT_PUBLIC_MARKETPLACE_URL`: the unpadded base64url of the raw 32-byte public key the service signs package and entitlement statements with (the stub prints its own with `python -m marketplace.signing`). The install path verifies both signed statements against this pinned key before importing anything; unset or malformed is fail-closed (`signing_key_not_pinned`), never a skipped check. Changing it needs a web rebuild. Pair with `NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID` to also pin the statements' `key_id`. |
| `NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID` | the pinned signing key's `key_id` | unset (key material only) | Optional companion to `NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY`: when set, a statement signed under any other `key_id` is refused even if the signature verifies. Inlined at build time. |
| `PLATFORM_GOOGLE_CLIENT_ID` | Google Cloud console, OAuth client (Web application) | `1234-abc.apps.googleusercontent.com` | Requires the exact redirect URI `https://<PUBLIC_HOST>/api/v1/auth/google/callback`, no trailing slash. |
| `PLATFORM_GOOGLE_CLIENT_SECRET` | Google Cloud console, same client | short random string | Secret. Rotating it signs out Google sessions only. |
| `BACKUP_AGE_RECIPIENT` | `age-keygen` on a machine that is not the server | `age1...` | Public key only. The private key stays offline, never on the server. `backup.sh` refuses to run without it: every part is streamed through `age`. |
| `BACKUP_RCLONE_REMOTE` | `rclone config` on the server as `deploy` | `b2remote:tutor-backups` | Name of a configured remote plus path. The remote's own keys live in `~deploy/.config/rclone/`, not in this file. |
| `BACKUP_RETENTION_DAYS` | template default | `30` | How long off-server sets are kept. |

## Optional: AI provider (the agent stays off for launch)

`compose.prod.yaml` hard-codes `PLATFORM_AGENT_ENABLED: "false"`. Nothing below
enables it; a reviewed compose change does. While the agent is off, the three
provider values may stay as placeholders, and `deploy.sh` skips their placeholder
check. The two price values are still checked, so they must not keep a
placeholder.

| Variable | Where it comes from | Example shape | Notes |
| --- | --- | --- | --- |
| `PLATFORM_LLM_BASE_URL` | provider console (OpenAI-compatible) | `https://api.provider.example/v1` | Must be HTTPS with no credentials, query or fragment; the API refuses anything else. |
| `PLATFORM_LLM_MODEL` | provider model list | `provider-model-id` | Exact id the provider expects. |
| `PLATFORM_LLM_API_KEY` | provider console | provider key | Rotate the key named in `HANDOFF.md` before enabling. Never commit it. |
| `PLATFORM_LLM_PRICE_IN_PER_MTOK` | provider price page | `0.15` | USD per million input tokens. Set both price values before enabling; the API applies the daily USD cap from them, and `platform/config.py` is the source of truth for how. |
| `PLATFORM_LLM_PRICE_OUT_PER_MTOK` | provider price page | `0.60` | Same, output tokens. |
| `PLATFORM_AGENT_DAILY_USD` | template default | `1.00` | Per-user rolling 24-hour spend cap. |
| `PLATFORM_AGENT_DAILY_TOKENS` | template default | `400000` | Per-user rolling 24-hour token cap. |
| `PLATFORM_AGENT_ENGINE` | template default | `tool_loop` | `langgraph` routes only the task types in `PLATFORM_AGENT_LANGGRAPH_TASKS` through the LangGraph adapter. |
| `PLATFORM_AGENT_LANGGRAPH_TASKS` | template default | `home_chat` | Comma-separated task types for the `langgraph` engine. |
| `PLATFORM_AGENT_BACKENDS_ENABLED` | template default | `false` | Read-only detection of the own-account backends (claude/codex/agy/opencode). While `false` or unset, `GET /api/v1/agent/backends` returns 404. Also gates saving the tutor's backend choice through `PUT /agent/settings` (`tutor_backend` answers the `disabled` field error while off). The desktop local profile sets it `true` (`desktop/src/config.js`); shared/cloud profiles keep it off. The web section additionally needs the bundle built with `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS=true`. |
| `PLATFORM_AGENT_ACTIVITY_ENABLED` | template default | `false` | The activity drawer's history API. While `false` or unset, `GET /api/v1/agent/activity/sessions` and `GET /api/v1/agent/activity/sessions/{id}/events` return 404. The desktop local profile sets it `true` (`desktop/src/config.js`); shared/cloud profiles keep it off. |
| `PLATFORM_AGENT_AGENT_SETTINGS_ENABLED` | template default | `false` | Boolean; on only when the value is `true` (case-insensitive; unset or any other value keeps it off). It gates the AI & Models modes/sub-agents settings section and its API routes: while off, `GET/PATCH /api/v1/agent/modes`, `GET/PUT /api/v1/agent/default`, the `/api/v1/agent/bindings` and `/api/v1/agent/agents` routes (and their model/test sub-routes) return 404, the settings section shows the "not available on this deployment yet" callout, `GET /api/v1/agent/provider-kinds` and the per-model add/edit/delete routes (`POST /api/v1/agent/providers/{id}/models`, `PATCH` and `DELETE /api/v1/agent/providers/{id}/models/{model_id}`) return 404, and the skills routes serve the workspace card library (`GET /agent/skills` lists it, `POST`/`PATCH` edit it by content or name, `DELETE` returns 404) instead of the caller's own cards. It is not only a UI flag: it also changes how a turn resolves at run time. With it on, the turn-start path walks the run catalog (`resolve_run_models`: the start mode's binding, the default binding, the mode's guideline and config, the enabled sub-agent documents and the owner's skills) instead of the legacy saved-profile path (`resolve_turn`); the start gate requires that the start mode resolves to an owned, enabled provider with a listed model and a sealed key that opens (refusing before any task row or spend; the agent-enabled policy still applies), billing becomes `byok` and is paid by the owner's own profile and key rather than the platform key, and the credential comes from the binding the resolver picked (one opened key per provider) instead of the user/workspace/platform key layers. A saved own-account CLI choice still carries its own start. The desktop local profile sets it `true` (`desktop/src/config.js`); shared/cloud profiles keep it off. |

## Off by default: Langfuse tracing

Present in `.env.example` so the values have a home when tracing is approved.
They are inert today: no code reads them, and `LANGFUSE_ENABLED=false` keeps that
true after a client is wired. Turning tracing on needs the privacy and
provider-terms review named in `docs/contracts/02-agent-api.md` (section on
Langfuse), because prompts and user content would leave the host.

| Variable | Where it comes from | Example shape | Notes |
| --- | --- | --- | --- |
| `LANGFUSE_ENABLED` | template default | `false` | Keep `false` for launch. |
| `LANGFUSE_PUBLIC_KEY` | Langfuse project settings | `pk-lf-...` | Empty while disabled. Sent from the browser only if a client is wired. |
| `LANGFUSE_SECRET_KEY` | Langfuse project settings | `sk-lf-...` | Empty while disabled. Server-side only; never in the web build. |
| `LANGFUSE_HOST` | Langfuse project settings | `https://cloud.langfuse.com` | Self-hosted Langfuse uses its own HTTPS origin. Empty means the client default. |

## Names that are not in `.env`

| Variable | Where it is set | Why not in `.env` |
| --- | --- | --- |
| `PLATFORM_AGENT_ENABLED` | `compose.prod.yaml`, literal `"false"` | The deploy scripts read this literal to decide whether the enabled-path checks apply. A passthrough would count as "on" and change the placeholder rules. |
| `LANGSMITH_TRACING` | `compose.prod.yaml`, `"false"` | Same reason: tracing stays off with the release, not with one operator's file. |
| `PLATFORM_AGENT_STATE_ROOT`, `PLATFORM_DELETION_LEDGER_PATH`, `PLATFORM_STAGED_OBJECTS_PATH`, `MYTUTOROS_HOME` | `compose.prod.yaml` | Container paths. Setting them from `.env` would point the app outside its volume. |

## Rules that avoid the usual failures

- One `.env`, on the server, mode 600. Do not keep a copy in the repository, a
  note, a password manager export or a chat log.
- Generate, do not invent: `generate-secrets.sh` is idempotent and replaces only
  its own placeholders. Re-running it never overwrites a value you set.
- Changing `PUBLIC_HOST` after the first deploy means new certificates, a new
  Google redirect URI and new links in already-sent mail. Decide it once.
- Changing `NEXT_PUBLIC_TURNSTILE_SITE_KEY` needs a web rebuild: it is baked in.
  Changing the secret key does not.
- `deploy.sh` stops with the key names that still hold a placeholder. That error
  is a list of this table's rows, not a bug.
