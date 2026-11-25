# MyTutorOS mail relay

A small standalone FastAPI service that turns three *fixed* identity mail
templates into Brevo SMTP messages. The desktop app and the monolith hold an
install id and a per-install HMAC secret; the Brevo key lives only here.

It is **not** an open relay:

- the caller cannot choose a subject, body, sender or recipient domain:
  templates are rendered server-side and the only variable is the opaque token;
- every request must be signed by a known install;
- every install, recipient and source IP has a sliding-window limit;
- the body is capped at 4 KiB.

## Request contract

`POST /v1/messages` with a JSON body holding exactly these six fields:

```json
{
  "install_id": "desktop-prod",
  "template": "verification",
  "to": "learner@example.com",
  "token": "opaque-single-use-token",
  "nonce": "random-unique-per-request",
  "issued_at": 1760000000
}
```

`template` is one of `verification`, `recovery`, `already_registered`.
`issued_at` is Unix seconds. `nonce` is unique per attempt (`secrets.token_urlsafe(24)`
in the monolith client). For `already_registered`, which carries no token, the
client sends `-`.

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

## Templates

| Purpose | Subject | Body |
| --- | --- | --- |
| `verification` | `My Tutor OS verification` | `Use this single-use token within 30 minutes:\n<token>` |
| `recovery` | `My Tutor OS recovery` | `Use this single-use token within 30 minutes:\n<token>` |
| `already_registered` | `My Tutor OS: account already exists` | fixed paragraph, no token |

`monolith/application/tests/platform/identity/test_relay_mail.py` asserts these
strings equal `identity_message()` so the SMTP path and the relay cannot drift.

## Limits

| Scope | Default | Env |
| --- | --- | --- |
| Per install | 5/hour, 20/day | `RELAY_INSTALL_HOURLY`, `RELAY_INSTALL_DAILY` |
| Per recipient | 3/hour | `RELAY_RECIPIENT_HOURLY` |
| Per source IP | 20/hour | `RELAY_IP_HOURLY` |
| Clock skew | 300 s | `RELAY_CLOCK_SKEW_SECONDS` |
| Body | 4096 bytes | `RELAY_MAX_BODY_BYTES` |

**Single-instance limitation.** Nonces and counters live in this process's
memory; the Docker image runs exactly one uvicorn worker. A second replica
would not see the first one's nonces or counters, so a replay or a burst could
slip through. Horizontal scaling requires moving both to shared state (Redis),
which is deliberately out of scope for v1. Restarting the process also clears
the nonce cache; the 300 s clock window still bounds a captured request.

If the relay sits behind a proxy, set `RELAY_TRUST_PROXY=true` so the per-IP
bucket uses the **last** `X-Forwarded-For` entry, which a single trusted proxy
appends. Only enable it when the proxy appends the peer address and cannot be
bypassed; otherwise leave it off (all requests share one bucket).

## Environment

All configuration is env-only. Secret names: never commit values.

| Name | Required | Purpose |
| --- | --- | --- |
| `RELAY_INSTALLS` | yes | JSON object `{"install-id": "secret"}`; secrets ≥16 chars |
| `RELAY_PROVIDER` | no (`brevo`) | `brevo` or `fake` (tests only) |
| `RELAY_BREVO_KEY` | when `brevo` | Brevo SMTP key; startup fails closed without it |
| `RELAY_BREVO_LOGIN` | when `brevo` | Brevo SMTP login |
| `RELAY_BREVO_FROM` | when `brevo` | verified sender address |
| `RELAY_BREVO_FROM_NAME` | no (`My Tutor OS`) | display name |
| `RELAY_BREVO_HOST` / `RELAY_BREVO_PORT` | no | default `smtp-relay.brevo.com:587` |
| `RELAY_LOG_SALT` | recommended | salt for the recipient hash; ephemeral if unset |
| `RELAY_TRUST_PROXY` | no (`false`) | use `X-Forwarded-For` behind a trusted proxy |

`RELAY_INSTALLS`, the Brevo key and the log salt are excluded from the settings
dataclass representation.

## Logs

One line per accepted or refused request:

```
mail_relay install=desktop-prod template=verification result=delivered recipient_hash=4f2c...
```

`recipient_hash` is a salted HMAC-SHA256 prefix. The address, token, body,
Brevo key and provider exception are never logged. Access logging is disabled
in the Docker command; the audit line is the record.

## Run and test

```sh
# local, fake provider, no network
RELAY_PROVIDER=fake \
RELAY_INSTALLS='{"dev":"dev-secret-0123456789"}' \
RELAY_LOG_SALT=dev-salt \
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
