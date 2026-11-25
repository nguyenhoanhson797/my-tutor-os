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
sender or arbitrary destination. Per-install, per-recipient and per-IP limits
bound abuse, and logs hold a salted recipient hash instead of the address.
The full contract is in [`monolith/relay/README.md`](../../monolith/relay/README.md).

This document covers deployment choices and the DNS work Brevo needs. It does
not create a Brevo account, a domain, DNS records or any cloud resource, and
nothing here has been deployed.

## What the owner must provide

1. A domain you control (existing domain is fine; `example.com` below is a
   placeholder).
2. A Brevo account. Brevo requires either **a verified sender address** or an
   **authenticated domain**. A verified sender is enough to test; authenticate
   the domain before real learner mail, because unauthenticated mail can be
   rewritten to Brevo's domain and fail DMARC.
3. One relay host or serverless service with a public HTTPS URL, outbound TCP
   587 and a single instance (nonces and counters are in memory).
4. Four environment secrets on the relay: `RELAY_INSTALLS`,
   `RELAY_BREVO_LOGIN`, `RELAY_BREVO_KEY`, `RELAY_BREVO_FROM`. On the monolith:
   `PLATFORM_MAIL_RELAY_URL`, `PLATFORM_MAIL_RELAY_TOKEN`,
   `PLATFORM_MAIL_RELAY_INSTALL_ID`. Names only; values never go in git.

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
   login or sender is missing. Send one test through the monolith or a signed
   `curl` and inspect the receiving mailbox's `Authentication-Results`:
   `spf=pass` or `dkim=pass` for your domain, and `dmarc=pass`.
7. Keep DMARC at `p=none` while reading reports. Once DKIM passes consistently,
   move to `p=quarantine`, then `p=reject`. Do not jump to reject on day one.

## Operational notes

- **One instance only.** Replay protection and rate limits are in process
  memory. Do not scale the relay to two replicas or two uvicorn workers without
  moving nonces and counters to shared storage (out of scope).
- **Proxy header.** On Fly/Render/Cloud Run, set `RELAY_TRUST_PROXY=true` only
  if the platform appends the real peer address to `X-Forwarded-For`; the relay
  trusts the **last** entry, so a client-supplied first value cannot win. If in
  doubt leave it off; otherwise the per-IP limit becomes one global bucket.
- **Logs.** Keep the relay's audit line and ship it somewhere durable. It holds
  install id, template, result and a salted recipient hash, never the address,
  token or key. Set a stable `RELAY_LOG_SALT` or hashes change on restart.
- **Rotation.** Rotate a per-install secret by adding the new value to
  `RELAY_INSTALLS` under a new install id, shipping it to the client, then
  removing the old id. Rotate the Brevo SMTP key in the relay env and restart.
- **No invites.** Course invites go to a third party and carry a link; they are
  deliberately out of scope for this relay until the owner approves a template.
- **Bounces and complaints.** Brevo owns the return path on shared IPs; monitor
  its dashboard for bounces. Do not raise the per-recipient limit to work
  around a bounce loop.
