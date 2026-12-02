# Identity mail relay

Item 58. The desktop app and the monolith send verification, recovery and
"account already exists" mail. Asking each learner to configure Gmail SMTP puts
a mail credential in the installer and in every profile, so the product now has
one small relay service in `monolith/relay`:

```
desktop / monolith ── HTTPS + HMAC ──▶ monolith/relay ── SMTP 587 ──▶ Brevo
   (install id + secret)                 (Brevo key only here)
```

The relay is not an open relay. It renders three fixed templates; the only
variable is the opaque single-use token. The caller cannot set a subject, body,
sender or arbitrary destination. Per-install, per-recipient, per-IP and global
limits bound abuse, and logs hold a salted recipient hash instead of the
address. An installed app no longer needs a secret baked into it: on first run
it registers itself with the relay and stores the returned pair locally (see
[First-run registration](#first-run-registration)). The full contract is in
[`monolith/relay/README.md`](../../monolith/relay/README.md).

This document covers deployment choices and the DNS work Brevo needs. It does
not create a Brevo account, a domain, DNS records or any cloud resource, and
nothing here has been deployed.

## First-run registration

**What the app does.** With `PLATFORM_MAIL_RELAY_URL` set and no
`PLATFORM_MAIL_RELAY_TOKEN`, the monolith does not need a pre-shared secret:

1. On the first send only (lazy, behind a lock, so two threads never register
   twice) it looks for its install state file.
2. If there is no file, it generates `install_id` = 16 random bytes as lowercase
   base32 (26 characters) and `install_secret` = 32 random bytes, URL-safe
   base64. It POSTs both to `<relay>/v1/installs/register`.
3. It writes `{install_id, install_secret, relay_url, created_at}` to
   `PLATFORM_MAIL_RELAY_INSTALL_STATE`, default
   `<runtime home>/data/user/mail_relay_install.json`, atomically (temp file in
   the same directory, `fsync`, replace) with mode `0600` and a parent directory
   at `0700`.
4. Every later send reuses that pair and signs exactly as before (HMAC-SHA256
   over the canonical body, unique nonce, ±300 s clock window).

`PLATFORM_MAIL_RELAY_INSTALL_ID` is ignored in this mode; it is only used with a
static token. With `PLATFORM_MAIL_RELAY_TOKEN` set the behaviour is unchanged:
the token is the secret and no file is read or written.

**Recovery.** If a send answers `401` (the relay's state file was wiped, or it
restarted with a fresh one), the client re-registers the **same** stored id and
secret once and retries the send once. If that also fails it raises the existing
`PlatformError("service_unavailable")`; there is no unbounded retry.

**Failure.** A failed registration, an unreadable or corrupt state file, or a
state file that cannot be written raises `service_unavailable` and **no message
is sent**. The secret never appears in a log line, an error message or an
exception repr.

**What is stored where.** The install id and secret live only in that file
(owner-only) and, sealed, on the relay. Deleting the file makes the app
register a new install on its next send; the old registry entry stays until an
operator removes it or it is revoked.

**Source IP.** The registration per-IP limits use the peer address; only with
`RELAY_TRUST_PROXY=true` does the relay take the **last** `X-Forwarded-For`
entry (the one a single trusted proxy appends). Earlier entries are
client-supplied and never used, and the send path resolves the address the same
way.

## Relay state file and revocations

The relay keeps `install_id -> sealed secret` in `RELAY_STATE_PATH`:

- each secret is sealed with AES-GCM under a 32-byte key derived from
  `RELAY_REGISTRY_KEY` by HKDF-SHA256 (info `relay-install-secret-v1`); the
  per-file random salt sits beside the entries and the install id is the
  associated data, so **no usable secret is stored at rest**;
- the file is written atomically (`0600`), loaded at startup, and must live on
  a volume writable by uid 10001 in the Docker image;
- **backup means file + key.** Restoring the file without the same
  `RELAY_REGISTRY_KEY` cannot work; the relay refuses to start rather than
  silently dropping installs.
- **A bad file fails loudly.** If the file is unreadable, not valid JSON, has
  an unsupported version, or cannot be decrypted with `RELAY_REGISTRY_KEY`, the
  relay logs one `mail_relay registry:` error line naming the file and the
  reason (never its contents) and refuses to start. It never starts with an
  empty registry.
- **A missing file is a fresh registry.** The relay starts with nothing
  registered: installs that were registered re-register on their next send
  (within the per-IP registration cap) and any id it does not know is refused,
  never trusted.
- **Rotation.** Changing `RELAY_REGISTRY_KEY` alone leaves the file
  undecryptable and the relay fails closed at startup. Remove the state file
  (or restore the old key) to continue: with a fresh file, every install
  re-registers on its next send. Deleting the state file has the same effect.
- A relay restart keeps the registry but clears the in-memory nonce cache and
  the send/registration counters.

**Revocation.** Add the install id to `RELAY_REVOKED_INSTALLS`
(comma-separated) and restart the relay. This is the only revocation mechanism:
there is no admin endpoint. A revoked id answers exactly like an unknown one:
`401 {"error":"unknown_install"}` on send and
`429 {"error":"registration_refused"}` on registration — so a revoked client
learns nothing beyond "refused". Revocation does not remove the sealed secret
from the state file; delete or re-key the file if that matters.

## What the owner must provide

1. A domain you control (existing domain is fine; `example.com` below is a
   placeholder).
2. A Brevo account. Brevo requires either **a verified sender address** or an
   **authenticated domain**. A verified sender is enough to test; authenticate
   the domain before real learner mail, because unauthenticated mail can be
   rewritten to Brevo's domain and fail DMARC.
3. One relay host or serverless service with a public HTTPS URL, outbound TCP
   587 and a single instance (nonces and counters are in memory).
4. Relay environment: `RELAY_BREVO_LOGIN`, `RELAY_BREVO_KEY`,
   `RELAY_BREVO_FROM`, and at least one of `RELAY_INSTALLS` (a static dev/ops
   install) or `RELAY_STATE_PATH` + `RELAY_REGISTRY_KEY` (self-registration).
   A public relay normally runs registration only, with **no** static install,
   plus a durable writable volume for the state file. On the monolith:
   `PLATFORM_MAIL_RELAY_URL` alone (registration) **or**
   `PLATFORM_MAIL_RELAY_URL` + `PLATFORM_MAIL_RELAY_TOKEN` (static install),
   and optionally `PLATFORM_MAIL_RELAY_INSTALL_STATE`. Names only; values never
   go in git.

### Limits to decide

| Limit | Default | Env |
| --- | --- | --- |
| Sends per install | 5/hour, 20/day | `RELAY_INSTALL_HOURLY`, `RELAY_INSTALL_DAILY` |
| Sends per recipient | 3/hour | `RELAY_RECIPIENT_HOURLY` |
| Sends per source IP | 20/hour | `RELAY_IP_HOURLY` |
| Sends over all installs | 100/hour, 250/day | `RELAY_GLOBAL_HOURLY`, `RELAY_GLOBAL_DAILY` |
| Registrations per IP | 3/day, 10/month | `RELAY_REGISTRATION_PER_IP_DAILY`, `RELAY_REGISTRATION_PER_IP_MONTHLY` |
| Gap between registrations from one IP | 60 s | `RELAY_REGISTRATION_GAP_SECONDS` |
| Registrations over all IPs | 50/day | `RELAY_REGISTRATION_GLOBAL_DAILY` |
| Installed ids ever | 1000 | `RELAY_REGISTRY_MAX_INSTALLS` |

The global daily default is below Brevo Free's 300/day on purpose. The hard
install cap is the persisted registry size; clearing the state file resets it,
which is also how an operator would recover from a mistaken cap.

**Accepted trade-off: a registration flood can block new installs.** The 50/day
global registration limit is shared by every source address, so a burst can
exhaust it and refuse **new** installs for the rest of that day (`429` with
`Retry-After`). Installs that are already registered keep sending within their
own limits, because registration counters and send counters are separate. This
is accepted and stated plainly: without a global cap, one caller could grow the
registry to the 1000-install limit and lock out new installs anyway. An owner
who wants more headroom raises `RELAY_REGISTRATION_GLOBAL_DAILY` (plus the
per-IP limits) and accepts the added abuse surface; the numbers are settings,
not code.

## Retiring Mailpit (the plan)

Mailpit today is the desktop's loopback identity-mail sink (SMTP 47025, inbox
47026, one `mailpit.exe` in the runtime). Verification and recovery mail it
delivers is only ever readable on the same machine, and an install that wants
real mail has no path. The relay was built for real mail; what it still lacked
was links. This is the plan to retire the loopback sink, in four steps that can
each stop without breaking the previous one.

**Step 1 — relay link support (this change, merged before anything else).**
The relay contract gains one optional, signed field, `base_url` (absolute
http/https origin, no credentials, query, fragment or whitespace, ≤200 chars).
With it the relay renders byte-for-byte the bodies the SMTP path renders
(`identity_message`): verification carries `<base>/verify-email?token=…`,
recovery carries `<base>/signin` plus the token. Without it nothing changes:
old clients get the historical token-only bodies. The monolith client
(`RelayIdentityMail`) sends its `PLATFORM_PUBLIC_BASE_URL` as `base_url` and,
if an older relay refuses the seventh field with a 400, retries once without
it, so a relay rollback degrades the text instead of failing sends. The desktop
gains the wiring without switching: `config.js` reads an optional
`config/mail-relay.json` (`{"relayUrl": "https://…"}`) into
`PLATFORM_MAIL_RELAY_URL`; with no file the desktop keeps Mailpit, exactly as
today.

**Step 2 — provider and DNS (owner, once; no code).** Follow the two sections
below on this page: create the Brevo account, verify a **sender address** to
test, then **authenticate the domain** for production and publish the records
from "Exact records (manual flow)" — the ownership `brevo-code` TXT, the two
DKIM CNAMEs (`brevo1`/`brevo2._domainkey`), and the DMARC TXT. Use the CNAME
pair, not the legacy DKIM TXT. SPF needs no record from us (see "SPF, and why
it is different on Brevo shared IPs"). Provision the relay host (Fly.io 256 MB
or Hetzner CX23 per "Hosting options") with `RELAY_PROVIDER=brevo`,
`RELAY_BREVO_LOGIN`/`KEY`/`FROM`, `RELAY_LOG_SALT`, and registration on
(`RELAY_STATE_PATH` + `RELAY_REGISTRY_KEY` on a durable volume); put it behind
TLS and set `RELAY_TRUST_PROXY=true` only if the proxy overwrites
`X-Forwarded-For`. Smoke-test with one real address, then confirm the
`mail_relay` audit line and the DMARC report, before any learner mail.

**Step 3 — switch the desktop (one committed file).** Commit
`desktop/config/mail-relay.json` with the relay's public URL and cut the next
release. Verification and recovery mail then goes through the relay: a desktop
sign-up sends real mail whose link opens the local app at
`http://127.0.0.1:47010/verify-email?token=…`, and recovery mail points at the
sign-in page with the token to paste. Invites are out of scope here: they are
free-form subject/body (`SmtpMailSender`), which the relay's fixed-template
contract deliberately refuses, so Mailpit stays shipped until invites get
either their own relay template or another home.

**Step 4 — remove Mailpit (only after a release has proven the relay).** Drop
`mailpit.exe` from the runtime and delete the loopback SMTP settings only when
the relay release has been in the field long enough that no supported install
still needs the sink, because after this step there is no local fallback.

**Rollback at every step.** Before step 4 the loopback sink is still present:
deleting `config/mail-relay.json` (or reverting the file) and restarting the
app returns verification mail to Mailpit with the same links it always had —
the SMTP path never changed. The relay side rolls back by redeploying the
previous image (clients degrade to token-only bodies per step 1). After step 4
there is no sink left, which is why step 4 waits.

## Hosting options at 50 users

Assumptions: 50 registered learners, roughly 150-300 identity mails per month
(a verification at sign-up plus an occasional recovery), one relay instance,
one provider. Prices are list prices checked in November 2026, excluding tax;
confirm before buying.

| Option | Relay monthly cost | Free tier | Notes |
| --- | --- | --- | --- |
| **Fly.io**, one `shared-cpu-1x` 256 MB Machine, always on | **$2.19/month** compute; egress is cents at this volume | Yes: Free plan gives $5 of usage each month after adding a card, so this fits at **$0** | Managed TLS and `*.fly.dev` hostname; one Machine matches the single-instance design. Outbound 587 works for standard SMTP providers (community reports Gmail 587; some providers block Fly IPs, so send one test). |
| **Google Cloud Run**, min instances 0, max instances 1 | **$0** at this volume within the free tier; roughly **$5-10/month** if kept warm with one minimum instance | Yes: 2M requests, CPU and memory free allowance each month; billing account still required | Managed HTTPS. Port 587 is allowed; port 25 is blocked by Google (not used here). Scale-to-zero means a cold start of a few seconds and loses the in-memory nonce cache on restart; keep `max-instances=1` or the replay/limit guarantees break. |
| **Hetzner Cloud CX23** (2 vCPU/4 GB) with IPv4 | **€5.99/month incl. IPv4** (about **$6.50**), no free tier | No | Full control, 20 TB traffic, predictable. You run the OS, Caddy/nginx for TLS and the container. Outbound 587 is allowed; Hetzner restricts port 25 on new accounts, which this design does not use. Availability has been limited in 2026. |
| Render Free (for comparison) | $0 | Yes | **Not suitable for Brevo SMTP:** Render blocks outbound ports 25, 465 and 587 on Free web services, so the relay cannot reach `smtp-relay.brevo.com:587`. A paid Render instance may allow 587, but confirm before choosing it. |

Brevo itself:

| Brevo plan | Cost | Allowance | Fit for 50 users |
| --- | --- | --- | --- |
| Free | **$0** | 300 emails/day, 100k contacts, "Sent with Brevo" footer | 150-300/month is far below 300/day; enough |
| Starter | **from $9/month** | 5,000/month, no daily cap; logo removal is an add-on | Only if volume grows past 300/day or the footer must go |

Typical total: **$0-2.19/month** on Fly (Brevo Free), **$0** on Cloud Run at
this volume, or about **$6.50/month** on Hetzner. Add a domain if you do not
own one (roughly $10-15/year, not included above). Brevo counts transactional
and campaign mail against the same allowance.

## Brevo sender and domain verification

Brevo will not send for an unverified sender. There are two levels:

- **Verified sender (quick test):** add `no-reply@example.com` under
  *Settings → Senders, Domains, IPs → Senders*, click the confirmation link
  Brevo emails you, and use exactly that address in `RELAY_BREVO_FROM`. This is
  enough for a smoke test but not enough for reliable production mail: without
  an authenticated domain, DMARC has no aligned DKIM signature and Brevo may
  rewrite the visible sender.
- **Authenticated domain (required for production):** add `example.com` under
  *Domains*, choose manual authentication (or the automatic flow if offered),
  and publish the records Brevo shows. Keep the records in place; Brevo rotates
  DKIM keys through the CNAMEs.

### Exact records (manual flow)

Replace `example.com` with your domain. Copy the values Brevo displays; the
targets below show the pattern, and the hash/prefix differs per account.

| Purpose | Type | Host | Value |
| --- | --- | --- | --- |
| Brevo ownership code | TXT | `example.com` (`@`) | `brevo-code:<code-from-Brevo>` |
| DKIM 1 (current) | CNAME | `brevo1._domainkey.example.com` | `b1.example-com.dkim.brevo.com` |
| DKIM 2 (current) | CNAME | `brevo2._domainkey.example.com` | `b2.example-com.dkim.brevo.com` |
| DMARC | TXT | `_dmarc.example.com` | `v=DMARC1; p=none; rua=mailto:dmarc@example.com; adkim=r; aspf=r; pct=100` |
| DKIM (older accounts) | TXT | `mail._domainkey.example.com` | `v=DKIM1; k=rsa; p=<public-key-from-Brevo>` |

Notes:

- Use either the two DKIM **CNAMEs** or the single legacy DKIM **TXT**, never
  both. The CNAME pair is 2048-bit and lets Brevo rotate keys without a DNS
  change; prefer it.
- Brevo's manual flow may also show a `brevo-code` TXT; it proves ownership and
  must stay while the domain is authenticated.
- In Cloudflare, set the DKIM CNAMEs to **DNS only** (grey cloud), not proxied,
  and disable CNAME flattening for them. Enter host names in the short form if
  your provider appends the zone; `brevo1._domainkey.example.com.example.com`
  is a common silent failure.
- One DMARC record per name. If one already exists, edit it rather than adding
  a second. Brevo's setup requires a `rua` tag; you may list your own address
  and `mailto:rua@dmarc.brevo.com` together.

### SPF, and why it is different on Brevo shared IPs

Brevo's shared-IP return path is a Brevo domain (for example
`*.brevosend.com`), so SPF is evaluated against Brevo's record, not yours. On
shared IPs you do **not** need to add Brevo to your root SPF, and adding
`include:spf.brevo.com` does not make SPF align with your `From:` domain. DMARC
passes through the DKIM signature, which is why domain authentication matters.

- If you already publish SPF for other senders, keep exactly one record and add
  nothing for Brevo. Example of an existing record:
  `v=spf1 include:_spf.google.com ~all`.
- If you want SPF alignment too, enable Brevo's **branded subdomain** (for
  example `mail.example.com`) in the domain setup and publish the exact CNAME
  and any A/SPF records Brevo shows for that subdomain. The return path then
  sits on your domain and both SPF and DKIM align. Do not guess this target;
  copy it from the Brevo dashboard.
- Legacy/optional only: `v=spf1 include:spf.brevo.com ~all` is syntactically
  valid, but on shared IPs it does not improve DMARC alignment and is not
  required by Brevo.

### DNS setup steps

1. In Brevo: *Settings → Senders, Domains, IPs → Domains → Add domain*, enter
   `example.com`, choose manual authentication.
2. At your DNS provider, add the `brevo-code` TXT, both DKIM CNAMEs (or the one
   legacy TXT), and the `_dmarc` TXT exactly as shown. Leave TTLs at the
   provider default.
3. Wait for propagation (minutes to a few hours), return to Brevo and click
   **Verify**. Fix any host-name doubling or proxied CNAME before retrying.
4. In Brevo: *Senders → Add a sender*, verify `no-reply@example.com` from its
   inbox. Set `RELAY_BREVO_FROM=no-reply@example.com` to the same address.
5. Create an SMTP key under *SMTP & API → SMTP*. Use the SMTP login Brevo
   shows (usually the account email) as `RELAY_BREVO_LOGIN` and the key as
   `RELAY_BREVO_KEY`. The key is shown once; store it in the relay host's
   secret manager, never in git or a screenshot.
6. Start the relay with `RELAY_PROVIDER=brevo`; it fails closed if the key,
   login or sender is missing. For self-registration also set
   `RELAY_STATE_PATH` (a durable directory, not `/tmp`) and a long random
   `RELAY_REGISTRY_KEY`, then start and confirm `/healthz` answers. Send one
   test through the monolith or a signed `curl` and inspect the receiving
   mailbox's `Authentication-Results`: `spf=pass` or `dkim=pass` for your
   domain, and `dmarc=pass`.
7. First-run check: with only `PLATFORM_MAIL_RELAY_URL` on the monolith (no
   token), send one verification. Expect one `mail_relay_register … result=registered`
   line, one `mail_relay … result=delivered` line, and a
   `mail_relay_install.json` that is owner-only. A second send must not log a
   second registration.
8. Keep DMARC at `p=none` while reading reports. Once DKIM passes consistently,
   move to `p=quarantine`, then `p=reject`. Do not jump to reject on day one.

## Operational notes

- **One instance only.** Replay protection and every counter (send and
  registration) are in process memory. The registry itself is on disk, but a
  second replica would not see the first one's nonces or counters, and two
  replicas must never share one `RELAY_STATE_PATH`. Do not scale out without
  moving nonces and counters to shared storage (out of scope).
- **Proxy header.** On Fly/Render/Cloud Run, set `RELAY_TRUST_PROXY=true` only
  if the platform appends the real peer address to `X-Forwarded-For`; the relay
  trusts the **last** entry, so a client-supplied first value cannot win. The
  same resolution feeds both the send and the registration per-IP buckets. If
  in doubt leave it off; otherwise the per-IP limit becomes one global bucket.
- **Logs.** Keep the relay's audit lines and ship them somewhere durable. A send
  line holds install id, template, result and a salted recipient hash; a
  registration line holds a salted install hash and result, never the id or the
  secret. Neither holds the address, token or key. Set a stable
  `RELAY_LOG_SALT` or hashes change on restart.
- **Rotation.** Rotate a static per-install secret by adding the new value to
  `RELAY_INSTALLS` under a new install id, shipping it to the client, then
  removing the old id. Registered installs have no shared secret to rotate:
  revoke the id and let the client re-register. Rotate the Brevo SMTP key in
  the relay env and restart. Rotating `RELAY_REGISTRY_KEY` requires removing or
  re-sealing the state file (see above).
- **No invites.** Course invites go to a third party and carry a link; they are
  deliberately out of scope for this relay until the owner approves a template.
- **Bounces and complaints.** Brevo owns the return path on shared IPs; monitor
  its dashboard for bounces. Do not raise the per-recipient limit to work
  around a bounce loop.

## What is still single-instance, and what was not tested

- **Single instance.** Nonces, send counters and registration counters live in
  one process's memory. The registry is a single JSON file and is not safe to
  share between replicas. There is no Redis path yet.
- **Storage.** The state file is atomic and owner-only on POSIX; on Windows
  `0600` is best-effort and not asserted by the tests. Backups are the operator's
  job; there is no scheduled export or re-seal tool.
- **Not tested here:** a real Brevo send, any DNS propagation, TLS termination,
  a real proxy's `X-Forwarded-For` behaviour, Fly/Cloud Run/Hetzner deployment,
  multi-replica behaviour, disk-full handling, and a long-running key rotation.
- **Registration is unauthenticated by design.** It is bounded by the per-IP,
  global and total limits, but a determined caller with many addresses can
  still fill the 1000-install cap. An operator can raise the cap, delete the
  state file, or put the relay behind a WAF/turnstile terminator; none of that
  is implemented in the relay.
