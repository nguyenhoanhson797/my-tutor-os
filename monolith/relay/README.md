# MyTutorOS mail relay

A small standalone FastAPI service that turns three *fixed* identity mail
templates into Brevo SMTP messages. The desktop app and the monolith hold an
install id and a per-install HMAC secret; the Brevo key lives only here.
Installs are either listed by the operator in `RELAY_INSTALLS` (dev/ops) or
registered themselves once on first run (`/v1/installs/register`), so a public
installer no longer needs a secret baked into it.

It is **not** an open relay:

- the caller cannot choose a subject, body, sender or recipient domain:
  templates are rendered server-side and the only variable is the opaque token;
- every request must be signed by a known install, listed or registered;
- every install, recipient and source IP has a sliding-window limit, and the
  whole relay has a global hourly and daily ceiling;
- registration has its own per-IP and global limits and a hard install cap;
- the body is capped at 4 KiB.

## Request contract

`POST /v1/messages` with a JSON body holding exactly these six fields, plus one
optional field:

```json
{
  "install_id": "desktop-prod",
  "template": "verification",
  "to": "learner@example.com",
  "token": "opaque-single-use-token",
  "nonce": "random-unique-per-request",
  "issued_at": 1760000000,
  "base_url": "https://app.example.test"
}
```

`template` is one of `verification`, `recovery`, `already_registered`.
`issued_at` is Unix seconds. `nonce` is unique per attempt (`secrets.token_urlsafe(24)`
in the monolith client). For `already_registered`, which carries no token, the
client sends `-`.

`base_url` is optional and old clients omit it. When present it must be an
absolute `http`/`https` URL with no credentials, query, fragment or whitespace
(200 characters at most): it says *where the calling install's own web app
lives*, and the relay renders the same link-bearing bodies the SMTP path
renders for that address. Verification mail then carries
`<base_url>/verify-email?token=…`; recovery mail carries
`<base_url>/signin` plus the token (the web app takes the recovery token in a
form, never in the address). The field is signed like every other field, and a
client that omits it keeps the historical token-only bodies.

The signature header is `X-Relay-Signature: sha256=<hex>`. It is an
HMAC-SHA256 over the **canonical body**, defined as the six fields serialised
with sorted keys, compact separators and UTF-8:

```python
body = json.dumps(
    payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
).encode()
signature = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
```

Responses:

| Status | Meaning |
| --- | --- |
| 202 | Rendered and handed to the provider |
| 400 | Malformed body, invalid template or invalid recipient |
| 401 | Unknown install, bad signature, clock skew over 300 s |
| 409 | Replayed nonce for this install |
| 413 | Body over 4 KiB |
| 429 | Per-install, per-recipient or per-IP limit; `Retry-After` is set |
| 502 | Provider refused or was unreachable |

Error bodies are `{"error": "<code>"}` and never echo the address, token or
provider exception.

## First-run registration

`POST /v1/installs/register` lets an installed app obtain its own id and secret.
The endpoint exists only when `RELAY_STATE_PATH` is set; otherwise it answers
`404 {"error":"not_found"}`.

Body, exactly these two fields (anything else, a missing field, a duplicate key
or a malformed value is `422 {"error":"invalid_registration"}`):

```json
{
  "install_id": "k3m…26 lowercase base32 chars",
  "install_secret": "43 url-safe characters from 32 random bytes"
}
```

- `install_id` matches `[A-Za-z0-9._-]{8,100}`; `install_secret` is 32–256
  characters of `[A-Za-z0-9_-]`.
- New pair: `201` with
  `{"install_id": …, "limits": {install_hourly, install_daily, recipient_hourly, ip_hourly, global_hourly, global_daily}}`.
  The secret is never echoed, logged, or returned.
- Same id **and** same secret again: `200` with the same body, no second
  registry entry. This is the recovery path for a lost response or an app
  retry, so an app can never be locked out by its own retry.
- Same id with a different secret: `409 {"error":"registration_refused"}`. The
  body names nothing, so it gives no hint beyond the status.
- Registration never sends mail.

Registration limits (in memory, separate from the send limits):

| Scope | Default | Env |
| --- | --- | --- |
| Per source IP | 3/day, 10/month | `RELAY_REGISTRATION_PER_IP_DAILY`, `RELAY_REGISTRATION_PER_IP_MONTHLY` |
| Gap between two registrations from one IP | 60 s | `RELAY_REGISTRATION_GAP_SECONDS` |
| All IPs together | 50/day | `RELAY_REGISTRATION_GLOBAL_DAILY` |
| Hard total | 1000 installed ids | `RELAY_REGISTRY_MAX_INSTALLS` |

A refusal is `429 {"error":"registration_refused"}` with `Retry-After`. A
`409`/`429` body never says whether an id exists. The hard total is the size of
the persisted registry; the month window is a rolling 30 days. Every number in
this table is an env setting: raising `RELAY_REGISTRY_MAX_INSTALLS`, for example,
takes effect on the next start with the same state file, no code change.

**Accepted trade-off.** The global registration limit is shared, so a flood of
bogus registrations can exhaust the 50/day allowance and refuse **new** installs
for the rest of that day. Already-registered installs keep sending within their
own limits, because registration and send counters are separate. This is
accepted and documented rather than hidden; raise the env limits to trade abuse
headroom for availability.

The source IP is resolved exactly like the send path: the peer address, or with
`RELAY_TRUST_PROXY=true` the **last** `X-Forwarded-For` entry (the one a single
trusted proxy appends). The client-supplied earlier entries are never used.

### State file

`RELAY_STATE_PATH` holds `install_id -> sealed secret` as JSON with a random
per-file salt. Each secret is sealed with AES-GCM under a 32-byte key derived
from `RELAY_REGISTRY_KEY` by HKDF-SHA256 (info `relay-install-secret-v1`); the
install id is the associated data. **No usable secret is stored at rest**, and
the file is written atomically (temp file in the same directory, `fsync`,
`os.replace`, mode `0600`).

- The file is loaded at startup. If it is unreadable, not valid JSON, has an
  unsupported version, or cannot be opened with the current
  `RELAY_REGISTRY_KEY`, the relay logs one `mail_relay registry:` line naming
  the file and the reason (never its contents) and refuses to start. It never
  starts with an empty registry.
- Back it up with the registry key: the file alone cannot be restored without
  the same key.
- Changing `RELAY_REGISTRY_KEY` without the matching state file fails closed;
  restore the old key, or remove the state file to start over. With a fresh
  file **every install re-registers** on its next send. Deleting only the state
  file has the same effect.
- The relay process needs write access to the directory. In the Docker image
  the file must live in a volume writable by uid 10001.
- One registry, one process: two relays must not share a state file, and a
  second replica would not see the first one's writes.

### Revocation

`RELAY_REVOKED_INSTALLS` is a comma-separated list of install ids, checked on
every `/v1/messages` call and on registration. A revoked id answers exactly
like an unknown one: `401 {"error":"unknown_install"}` on send and
`429 {"error":"registration_refused"}` on registration. Revocation applies when
the relay is restarted with the id added; there is no admin endpoint, and
revoking does not remove the sealed secret from the state file.

## Templates

| Purpose | Subject | Body without `base_url` | Body with `base_url` |
| --- | --- | --- | --- |
| `verification` | `My Tutor OS verification` | `Use this single-use token within 30 minutes:\n<token>` | `Open this link within 30 minutes to verify your email address. It works once:\n<base>/verify-email?token=<token>` |
| `recovery` | `My Tutor OS recovery` | `Use this single-use token within 30 minutes:\n<token>` | `To reset your password within 30 minutes, open <base>/signin, choose "Forgot password?", then "I have a recovery token", and enter this single-use token:\n<token>` |
| `already_registered` | `My Tutor OS: account already exists` | fixed paragraph, no token | same (the base URL is ignored) |

The link-bearing bodies are byte-for-byte the ones the monolith's
`identity_message` renders for the same base URL, and the link construction
matches `mytutoros.platform.identity.links`. The relay never imports the
monolith; tests on both sides pin the equality, so a drift fails locally.

**Rolling back.** Reverting the relay to the previous image restores the
token-only bodies and turns the optional field away: a client that still sends
`base_url` gets `400 invalid_request` and retries once without it, so a relay
rollback degrades mail to the old token-only text without failing sends.

## Limits

| Scope | Default | Env |
| --- | --- | --- |
| Per install | 5/hour, 20/day | `RELAY_INSTALL_HOURLY`, `RELAY_INSTALL_DAILY` |
| Per recipient | 3/hour | `RELAY_RECIPIENT_HOURLY` |
| Per source IP | 20/hour | `RELAY_IP_HOURLY` |
| All installs | 100/hour, 250/day | `RELAY_GLOBAL_HOURLY`, `RELAY_GLOBAL_DAILY` |
| Clock skew | 300 s | `RELAY_CLOCK_SKEW_SECONDS` |
| Body | 4096 bytes | `RELAY_MAX_BODY_BYTES` |

The global daily default (250) stays below Brevo Free's 300/day, so one relay
cannot drain the plan even if every install stays inside its own limit.

**Single-instance limitation.** Nonces and counters (send and registration) live
in this process's memory; the Docker image runs exactly one uvicorn worker. The
registry is persisted, but counters are not. A second replica would not see the
first one's nonces or counters, so a replay or a burst could slip through, and
two replicas must never share one `RELAY_STATE_PATH`. Horizontal scaling
requires moving both to shared state (Redis), which is deliberately out of
scope for v1. Restarting the process also clears the nonce cache and the
registration counters; the 300 s clock window still bounds a captured request.

If the relay sits behind a proxy, set `RELAY_TRUST_PROXY=true` so the per-IP
bucket uses the **last** `X-Forwarded-For` entry, which a single trusted proxy
appends. Only enable it when the proxy appends the peer address and cannot be
bypassed; otherwise leave it off (all requests share one bucket).

## Environment

All configuration is env-only. Secret names: never commit values.

| Name | Required | Purpose |
| --- | --- | --- |
| `RELAY_INSTALLS` | when registration is off | JSON object `{"install-id": "secret"}`; secrets ≥16 chars. Optional when `RELAY_STATE_PATH` is set, and still wins over the registry for the same id. |
| `RELAY_PROVIDER` | no (`brevo`) | `brevo` or `fake` (tests only) |
| `RELAY_BREVO_KEY` | when `brevo` | Brevo SMTP key; startup fails closed without it |
| `RELAY_BREVO_LOGIN` | when `brevo` | Brevo SMTP login |
| `RELAY_BREVO_FROM` | when `brevo` | verified sender address |
| `RELAY_BREVO_FROM_NAME` | no (`My Tutor OS`) | display name |
| `RELAY_BREVO_HOST` / `RELAY_BREVO_PORT` | no | default `smtp-relay.brevo.com:587` |
| `RELAY_LOG_SALT` | recommended | salt for the recipient and install hashes; ephemeral if unset |
| `RELAY_TRUST_PROXY` | no (`false`) | use the last `X-Forwarded-For` entry behind a trusted proxy |
| `RELAY_STATE_PATH` | to enable registration | path of the JSON registry; must be writable and durable |
| `RELAY_REGISTRY_KEY` | with the state path | ≥16 chars key material; derives the sealing key, never logged |
| `RELAY_REVOKED_INSTALLS` | no | comma-separated install ids refused on send and registration |
| `RELAY_REGISTRATION_PER_IP_DAILY` | no (`3`) | registrations per source IP per day |
| `RELAY_REGISTRATION_PER_IP_MONTHLY` | no (`10`) | registrations per source IP per rolling 30 days |
| `RELAY_REGISTRATION_GAP_SECONDS` | no (`60`) | minimum gap between two registrations from one IP |
| `RELAY_REGISTRATION_GLOBAL_DAILY` | no (`50`) | registrations per day over all IPs |
| `RELAY_REGISTRY_MAX_INSTALLS` | no (`1000`) | hard cap on registered installs |
| `RELAY_GLOBAL_HOURLY` | no (`100`) | sends per hour over all installs |
| `RELAY_GLOBAL_DAILY` | no (`250`) | sends per day over all installs |

`RELAY_INSTALLS`, `RELAY_REGISTRY_KEY`, the Brevo key and the log salt are
excluded from the settings dataclass representation. `RELAY_STATE_PATH` and
`RELAY_REGISTRY_KEY` must be set together, or neither. At least one of
`RELAY_INSTALLS` and `RELAY_STATE_PATH` must be set; with registration on,
an empty `RELAY_INSTALLS` is valid and no static install is needed.

## Logs

One line per accepted or refused request:

```
mail_relay install=desktop-prod template=verification result=delivered recipient_hash=4f2c...
mail_relay_register install_hash=9a1e... result=registered
```

`recipient_hash` and `install_hash` are salted HMAC-SHA256 prefixes. A
registration line never carries the install id or secret in clear; a send line
keeps the short install label so an operator can read which listed install was
active. The address, token, body, Brevo key and provider exception are never
logged. Access logging is disabled in the Docker command; the audit line is the
record.

## Run and test

```sh
# local, fake provider, no network, static installs only
RELAY_PROVIDER=fake \
RELAY_INSTALLS='{"dev":"dev-secret-0123456789"}' \
RELAY_LOG_SALT=dev-salt \
python -m uvicorn relay.app:create_default_app --factory --port 8080

# a public relay: registration only, no static install
# (dev key only; use a real one in prod, on a durable volume)
RELAY_PROVIDER=fake \
RELAY_LOG_SALT=dev-salt \
RELAY_STATE_PATH=./relay-state.json \
RELAY_REGISTRY_KEY=dev-registry-key-0123456789 \
python -m uvicorn relay.app:create_default_app --factory --port 8080

# both: static dev/ops installs plus registration
RELAY_PROVIDER=fake \
RELAY_INSTALLS='{"dev":"dev-secret-0123456789"}' \
RELAY_LOG_SALT=dev-salt \
RELAY_STATE_PATH=./relay-state.json \
RELAY_REGISTRY_KEY=dev-registry-key-0123456789 \
python -m uvicorn relay.app:create_default_app --factory --port 8080
```

```sh
python -m pip install -r requirements-dev.txt
python -m pytest
```

The relay tests use `FakeProvider`; the monolith tests use a loopback HTTP stub.
Neither reaches Brevo or the network.

## Docker

```sh
docker build -t mytutoros-mail-relay monolith/relay
docker run --rm -p 8080:8080 --env-file relay.env mytutoros-mail-relay
```

The image runs as uid 10001, one uvicorn worker, no access log. It imports only
`relay`; it must not import the monolith.

Hosting choices, monthly cost, Brevo sender/domain verification and the exact
SPF, DKIM and DMARC records are in
[`docs/operations/MAIL_RELAY.md`](../../docs/operations/MAIL_RELAY.md).
