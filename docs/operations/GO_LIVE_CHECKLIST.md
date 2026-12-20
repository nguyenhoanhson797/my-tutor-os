# Go-live checklist: first testers, free tier first

One page for the launch: what the owner must provide or click, how the test host is
sized on a free tier, what the backup and restore plan is, and what alerts must be
live before anyone outside the owner gets the URL.

Status: **partly provisioned**. Mail is live and Google sign-in is configured on
the live marketplace host: the service sends real mail today (direct SMTP through
Brevo on port 587 STARTTLS, `From: support@mytutoros.com`, no reply-to override,
so replies go to that address), and the Google OAuth client is in place. The
steps below are still a click list for a **new** host: no Oracle account, VM,
bucket, Turnstile widget or Sentry project was created while writing this, and
those parts apply to the free-tier test host rather than to the host already
serving.

Related: `docs/operations/CLOUD_MVP_RUNBOOK.md` (server steps, deploy, rollback),
`docs/operations/MAIL_RELAY_SETUP_mytutoros.md` (mail, current state) and
`monolith/deploy/IMAGES.md` (pinned images). Re-read this page before launch: the
mail and Google sign-in lines were verified on 2026-12-20; the rest is unstarted.

---

## 0. Two hosts, one stack

| Stage | Host | Why |
| --- | --- | --- |
| Test (now) | Oracle Cloud Always Free, Ampere A1, 2 OCPU / 12 GB, Ubuntu 24.04 | zero cost, enough to prove the full journey with real mail and real sign-in |
| Launch (later) | any 8 vCPU / 16 GB VM (Hetzner CPX41/CX42 or equivalent) | ClamAV wants 4 GB, builds want cores, and a single free ARM instance is a single point of failure |

The same `monolith/deploy/compose.prod.yaml`, `Caddyfile` and scripts are used for both. The
only difference is `.env` (host name) and, at launch, the domain.

**Hard requirement for the free-tier host:** the ClamAV image must be arm64. The
pinned `clamav/clamav:1.4.3` is an amd64-only manifest; the deploy-hardening PR
(#4) moves the service to the multi-arch `1.4-debian` tag. Without that change,
`docker compose up` on the ARM host fails with `no matching manifest for
linux/arm64/v8`, and `api` never starts because it waits for `clamav` to be healthy.

**Profile.** `monolith/deploy/compose.prod.yaml` defaults `PLATFORM_PROFILE` to
`local`. Set `PLATFORM_PROFILE=free` on the test host: with `local`, the API starts
even when Redis, SMTP, object storage or Google sign-in are misconfigured, so a
broken sign-up looks fine until someone tries it. With `free`, the profile report
refuses the boot, and the rate-limit store (Redis when `PLATFORM_REDIS_URL` is set, else the PostgreSQL table) is also checked at startup.

---

## 1. Free-tier limits, checked against provider docs (2026-11-23)

Every number here was read on the provider's own page on that date. Re-check before
relying on it, and treat "free" as "free while the limits hold".

| Service | Free allowance | What it means for this stack | Source |
| --- | --- | --- | --- |
| Oracle Always Free compute | **2 OCPU / 12 GB total** Ampere A1 (1500 OCPU-hours + 9000 GB-hours per month). Not 4/24 — that figure is outdated. Also 2× AMD micro (1 GB each, too small) | one A1 instance at 2/12. A 1 OCPU/6 GB instance also fits, but is too small for ClamAV + Postgres + Next | Oracle *Always Free Resources* docs |
| Oracle block storage | 200 GB total (boot + block), 47–50 GB minimum boot volume | give the instance a **100 GB** boot volume: Docker images, builds and `/var/backups` do not fit in 50 GB | same |
| Oracle egress | 10 TB/month outbound | not a constraint at 50 users | same |
| Oracle idle reclamation | a free instance can be reclaimed if, over 7 days, 95th-percentile CPU **and** network **and** memory are all under 20% | the stack idles at ~6–9 GB of 12 GB, i.e. well over 20% memory, so it should not qualify. Keep an eye on it; a reclaimed instance means restore-from-backup onto a new one | same |
| Oracle capacity | "out of host capacity" on ARM is common | retry in another availability domain, or retry later. Upgrading to Pay As You Go keeps Always Free resources free and improves availability | same |
| Oracle port 25 | blocked outbound by default (exemption request needed) | irrelevant here: mail goes out on **587**, which is open | same |
| Oracle object storage | 20 GB combined tiers, 50k requests/month | alternative backup target if B2/R2 needs a card | same |
| Docker Hub pulls | 100 pulls / 6 h unauthenticated per IPv4; 200 / 6 h with a free account | a first build pulls ~8 images; authenticate `docker login` on the VM to double the limit | Docker docs, *Usage and limits* |
| Brevo | 300 transactional emails/day, 100k contacts, no card, "Sent with Brevo" footer, 1,000 req/s | primary SMTP choice: 587 STARTTLS relay, which is exactly what the adapter supports | Brevo free-plan FAQ + pricing |
| Gmail SMTP | ~500 recipients/day on a personal account, app password + 2FA required, sends *as* a gmail.com address | works as a fallback for a 2–3 person smoke test only; poor deliverability and no domain auth | Google support, sending limits |
| Google OAuth (testing mode) | up to 100 test users; consent and refresh tokens expire after 7 days; unverified-app warning screen | fine for a 50-person test with sign-in only (no refresh token is needed for identity), but every tester re-consents weekly | Google, *Manage App Audience* |
| Cloudflare Turnstile | free, one widget per sitekey with an explicit hostname list | must add the exact hostname; changing host means editing the widget | Cloudflare Turnstile docs |
| Backblaze B2 | first 10 GB stored free, egress free up to 3× stored | rclone target; no card for the free 10 GB | Backblaze pricing |
| Cloudflare R2 | 10 GB-month, 1M Class A / 10M Class B per month, egress free | alternative rclone target; the account needs billing enabled before the bucket works, so expect a card on file | Cloudflare R2 pricing |
| sslip.io | wildcard DNS for `<dashed-ip>.sslip.io`, resolves anywhere, free | a hostname without buying a domain. It is **not** on the Public Suffix List, so all names count as one registered domain for Let's Encrypt (50 certs/week — plenty for one host). Google accepts it because the rule is about the *TLD* (`io`) being on the list | publicsuffix.org list (checked: no `sslip.io` entry), Google OAuth redirect-URI rules |

### Hostname: sslip.io or one cheap domain

| | `23-45-67-89.sslip.io` | `learn.example.org` (~$1–10/year) |
| --- | --- | --- |
| Cost / setup | free, zero DNS work | registrar + A record |
| TLS | Let's Encrypt HTTP-01 works (ports 80/443 open) | same |
| Google OAuth | redirect URI accepted | same, and it looks trustworthy on the consent screen |
| Verification mail links | long IP-shaped links, higher spam suspicion | normal links |
| Survives an IP change | **no** — new VM means new hostname, new Turnstile hostname, new Google redirect URI, re-issued certificate | yes, just repoint the A record |
| Turnstile | add the exact hostname to the widget | same |

Recommendation: sslip.io is fine to prove the journey in a day. If testers will be
invited by email for more than a week, buy the domain first — changing the host
later touches Google, Turnstile, mail links and the certificate.

---

## 2. What the owner must provide or click

Nothing below can be done by a bot: each item is an account action, a payment
decision or a value only the owner holds. Values go into `monolith/deploy/.env` on the server
(mode 600, never committed, never pasted in chat). Each variable, its source and its
shape are tabulated in `docs/operations/ENV_VARIABLES.md`.

| # | Item | Owner clicks | Value goes to / lands in | Verified by |
| --- | --- | --- | --- | --- |
| 1 | Oracle Cloud account | sign up, tenancy in the home region, upgrade to Pay As You Go if ARM capacity keeps failing | — | a running A1 instance: Ubuntu 24.04, 2 OCPU, 12 GB, 100 GB boot, public IPv4 |
| 2 | Network rules | VCN security list / NSG: ingress 22 (your IP only), 80, 443 | — | `curl -I http://<host>` answers from outside |
| 3 | SSH key holder (+ optional second holder) | paste the public key at instance creation; name who holds it | `authorized_keys` on the VM | second login works before closing the first |
| 4 | Hostname | nothing (sslip.io) **or** register a domain and add an A record with the VM IPv4, DNS-only if Cloudflare | `PUBLIC_HOST` | `dig +short <host>` shows the VM IP |
| 5 | SMTP: Brevo account, sender domain | create account, verify the sending domain (SPF + DKIM records), create an SMTP key | `PLATFORM_SMTP_HOST`, `_PORT=587`, `_USERNAME`, `_PASSWORD` (the SMTP key), `_FROM` | STARTTLS from the api container succeeds; one real sign-up mail lands in a real inbox, not spam |
| 6 | Google OAuth client | Google Auth Platform → create project → audience **External / Testing** → add test users → create client type *Web application* → authorized redirect URI `https://<PUBLIC_HOST>/api/v1/auth/google/callback` | `PLATFORM_GOOGLE_CLIENT_ID`, `PLATFORM_GOOGLE_CLIENT_SECRET` | "Continue with Google" on `/signin` returns signed in; a non-test-user account is refused |
| 7 | Turnstile | Cloudflare account → Turnstile → add site with the exact hostname → copy both keys | `PLATFORM_TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (build-time!) | `/signup` renders the widget; submitting without solving it is refused |
| 8 | Backup target | B2 bucket (or R2 bucket), application key scoped to that bucket, then `rclone config` **on the server** as user `deploy` | `BACKUP_RCLONE_REMOTE`, `BACKUP_AGE_RECIPIENT`, `BACKUP_RETENTION_DAYS=30` | `rclone lsd <remote>` lists it; one manual `backup.sh` exits 0 and `rclone check` passes |
| 9 | Backup encryption keypair | `age-keygen` on a trusted machine that is **not** the server; keep the private key offline | only the public `age1...` line goes in `BACKUP_AGE_RECIPIENT` | the restore rehearsal decrypts a set on the second machine |
| 10 | MinIO licence decision | accept AGPL for MinIO as shipped, or approve a swap to an S3-compatible provider via `PLATFORM_S3_*` | recorded in the launch notes | noted in the go/no-go record |
| 11 | Provider key rotation | revoke and reissue the LLM key named in `HANDOFF.md` (agent stays off, but the key must still be rotated) | `PLATFORM_LLM_API_KEY` (unused while the agent is off) | old key answers 401 at the provider |
| 12 | Second machine for the restore rehearsal | any Linux box with Docker, or a throwaway Hetzner CX22 for a day | — | section 5 passes |
| 13 | Alert accounts | UptimeRobot (or Healthchecks) + Healthchecks for backups; Sentry optional | monitor URLs, `BACKUP_HEALTHCHECK_URL` | one real alert received and acknowledged |
| 14 | Budget ceiling | one number per month, including LLM if the agent is ever enabled | recorded in the launch notes | — |

Two things the owner does **not** need: Firebase/Supabase (identity is the app's own
FastAPI + PostgreSQL layer) and a Cloudflare proxy in front of Caddy (it breaks the
Let's Encrypt HTTP-01 challenge unless Full (strict) is configured, and it hides the
client IP the rate limiter uses).

---

## 3. Ordered sequence (free-tier test)

Owner-only click list, in this order, with the variable each value feeds:
`docs/operations/FREE_TIER_GO_LIVE_CLICKS.md`.

| When | Who | Step |
| --- | --- | --- |
| D-5 | owner | items 1–3, 5–7, 13; decide 4, 8, 10, 14 |
| D-4 | operator | `sudo monolith/deploy/free-tier-bootstrap/bootstrap.sh --tag <tag> --ssh-key <key.pub> --repo-url <url>`: `deploy` user, key-only SSH, ufw 22/80/443, unattended upgrades, Docker Engine + Compose, 2 GB swap, checkout, `.env` + `generate-secrets.sh`. README: `monolith/deploy/free-tier-bootstrap/README.md` |
| D-4 | operator | `docker login` (pulls limit), then fill the owner values in `monolith/deploy/.env` from `docs/operations/ENV_VARIABLES.md`; `PLATFORM_PROFILE=free` is required (compose and `deploy.sh` refuse a missing profile, there is no fallback) |
| D-3 | operator | `monolith/deploy/scripts/deploy.sh <tag>`; expect the first run on a new architecture to need one fix; record the smoke output |
| D-3 | operator | verify Turnstile, Google, real mail and the full CSP in a browser with the console open; the page list and the directive to add for each failure is `docs/operations/CSP_SMOKE.md` |
| D-3 | operator | alerts live (section 6), backup timer on, one manual backup verified with `rclone check` |
| D-2 | operator | restore rehearsal on the second machine (section 5), all seven checks |
| D-1 | operator | full journey with the agent off: sign up → verify mail → create course → upload an image → invite → accept → quiz → reload |
| D-0 | owner | open the URL to the first testers only |

Rollback: `deploy.sh <previous-tag>`. Migrations are forward only; if the previous
release cannot run on the migrated schema, restore the last backup instead.

---

## 4. Off-server backup plan

`monolith/deploy/scripts/backup.sh`, nightly at 03:15 local time via a systemd timer:

| Artefact | Contents | Size at 50 users |
| --- | --- | --- |
| `postgres.dump.age` | `pg_dump -Fc` custom format | tens of MB |
| `minio-data.tar.age` | all uploaded assets | grows with uploads |
| `deeptutor-state.tar.age` | upstream SQLite/JSON state (single worker) | small |
| `SHA256SUMS`, `meta.txt` | integrity + provenance (`app_tag`, retention) | KB |

- Destination: one off-server bucket, one prefix per set (`<remote>/<UTC stamp>/`),
  30-day retention, pruned by the script. B2's free 10 GB holds about 30 daily sets
  at this size; R2's 10 GB-month works the same way but needs billing enabled.
- Encryption: `age` to the owner's public key. The server holds **only** the public
  key. Without the offline private key no backup is readable — and none can be
  restored.
- Order of a run: stop `api` and `worker` → dump → archive → restart writers → write
  `SHA256SUMS` → `rclone copy --checksum` → `rclone check --one-way --checksum` →
  prune local and remote. A failed check or prune fails the run.
- Cost of consistency: a few minutes of API downtime at night. The web app and Caddy
  keep serving.

### The gap that must be closed before the URL is shared

The deletion ledger (and the staged-object registry) are **not** backed up on
purpose: a restore must never reverse a deletion. But they currently exist only on
the VM, so losing the VM loses the record that certain accounts were deleted. Proposal
(owner picks the destination; small implementation task):

1. nightly, archive the ledger separately with the same `age` key;
2. copy it to a **different prefix** with a longer retention (suggest 365 days);
3. never restore it automatically — the restore rehearsal mounts it read-only on
   purpose.

Until that exists, say it in the launch notes: the ledger lives on one disk.

### RPO / RTO

- RPO: up to 24 h (last night's set).
- RTO: ~1–2 h on a replacement VM — provision, runbook §3, deploy the same tag,
  restore, verify, repoint DNS (or a new sslip.io host).
- Both are honest for an MVP. Neither is a reason to skip the rehearsal.

### Verification cadence

- Nightly: automated (script + Healthchecks ping).
- Weekly (5 min): `journalctl -u tutor-backup.service --since '7 days ago'` shows
  seven completions; `rclone lsf <remote>` shows the expected sets.
- Monthly: decrypt + `pg_restore --list` of the newest set on the second machine.
- Quarterly: full seven-check rehearsal.

Never run `docker compose down -v`, `docker volume prune`, or delete remote sets by
hand.

---

## 5. Restore rehearsal (second machine)

Prerequisites: Docker + Compose v2, the same app image tag as the backup, the newest
set copied from the off-server destination, the `age` identity file in a path outside
the repository, and a copy of the live deletion ledger.

```bash
cd /opt/my-tutor-os/deploy
RESTORE_AGE_IDENTITY=/secure/path/backup-identity.txt \
RESTORE_DELETED_EMAIL=... RESTORE_DELETED_PASSWORD=... \
RESTORE_KEEPER_EMAIL=...  RESTORE_KEEPER_PASSWORD=... \
  ./scripts/restore-rehearsal.sh /path/to/backup-set --deleted-subject <uuid>
```

Pass criteria (all seven, exit 0): `SHA256SUMS` verifies; `pg_restore --exit-on-error`
succeeds; object and state volumes restore; the restored API answers
`GET /api/v1/ready` 200 inside the scratch network; the deleted account row is back
in the restored database; the live ledger still records that account as deleted; and
the restored API refuses that account's correct password while accepting the keeper's.

Record in the launch notes: date, set name, account UUID, exit code, wall-clock time
(that number is the RTO evidence). Cadence: before launch, then quarterly, then after
any change to `backup.sh`.

Use accounts that exist in the backup with known passwords. A set taken before those
accounts had passwords cannot run check 7.

---

## 6. Uptime, backup and disk alerts

Free tiers are enough. Order of work: monitors before the URL is shared, backup check
with the first backup, Sentry when the code lands.

### 6.1 Uptime (UptimeRobot free: 5-minute interval)

| Monitor | URL | Expect | Catches |
| --- | --- | --- | --- |
| API | `https://<host>/api/v1/ready` | 200 | Caddy down, API down, **PostgreSQL down**, **Redis down when a `PLATFORM_REDIS_URL` is set** (not the PostgreSQL rate-limit table) |
| Web | `https://<host>/learn` | 200 | Next.js down, bad deploy |

`/api/v1/health` is liveness only: a static `{"status":"ok"}` that never touches a
dependency and exists for container restarts. `/api/v1/ready` is the alert target: it
answers 200 only when PostgreSQL, and Redis when `PLATFORM_REDIS_URL` is set, pass a bounded
probe; otherwise it answers 503 `{"status":"not_ready","checks":{...}}` and names the failed
seam without provider text. Object storage, email and the agent stay in
`/api/v1/health/integrations`: losing them degrades features but does not stop the core
learning path, so they must not pull the whole API out of service.

Enable the SSL-expiry notification on both monitors: certificate trouble is the most
common silent outage on a single VM. Alert to an address the owner actually reads.

### 6.2 Backup and disk (Healthchecks.io free: 20 checks)

| Check | Schedule | Grace | Pinged by |
| --- | --- | --- | --- |
| `backup-nightly` | `15 3 * * *` | 1 h | `backup.sh` |
| `disk-root` | daily | 12 h | a small `tutor-disk-check` timer |

`backup.sh` needs three lines to report (keep the ping URL optional so local runs
still work):

```bash
PING_URL="${BACKUP_HEALTHCHECK_URL:-}"
ping_healthcheck() { [ -n "$PING_URL" ] && curl -fsS -m 10 --retry 3 "$1" >/dev/null 2>&1 || true; }
ping_healthcheck "$PING_URL/start"
trap 'ping_healthcheck "$PING_URL/fail"' ERR
```

and `ping_healthcheck "$PING_URL"` as the last line. A failed prune after a verified
copy must still fail the check (runbook §12.2).

Disk check, `/etc/systemd/system/tutor-disk-check.service`:

```
[Unit]
Description=Root disk usage check
After=docker.service

[Service]
Type=oneshot
User=deploy
Environment=BACKUP_HEALTHCHECK_URL=
ExecStart=/bin/bash -c 'used=$(df --output=pcent / | tail -1 | tr -dc 0-9); \
  if [ "$used" -ge 85 ]; then curl -fsS -m 10 "$BACKUP_HEALTHCHECK_URL/fail" || true; \
  else curl -fsS -m 10 "$BACKUP_HEALTHCHECK_URL" || true; fi'
```

with a matching `.timer` on the same `OnCalendar` shape as `tutor-backup.timer`
(runbook §8.3). Threshold 85 %; a 100 GB boot volume at this scale leaves years of
room, but Docker images and backup staging are the two things that surprise people.

### 6.3 Errors (Sentry free tier) — code work, not a dashboard click

There is no error tracker in the app today. Two changes, each its own PR:

1. API: `sentry-sdk[fastapi]`, initialise in `mytutoros/app/platform_agent.py` with
   `SENTRY_DSN`, `environment="production"`, `send_default_pii=False` (request bodies
   carry learner data), `traces_sample_rate=0.1`; pass `SENTRY_DSN` in
   `compose.prod.yaml` and `.env.example`.
2. Web: `@sentry/nextjs` with `instrumentation.ts`, DSN from `NEXT_PUBLIC_SENTRY_DSN`
   (build arg, like the Turnstile site key).

Until both land: uptime monitors for outages, `docker compose logs` for triage. Do not
tell the owner Sentry is live until a test event actually appears in the project.

Sentry settings worth setting on day one: separate projects for `api` and `web`,
"first event in an hour" and "error rate > 5 in 5 min" alerts, PII scrubbing on.

---

## 7. What the owner sees when something breaks

| Symptom | Signal | First move |
| --- | --- | --- |
| Site down | API or web monitor | `docker compose ps`, then `logs caddy web api` |
| Sign-in broken, site up | API monitor (503) | the API refused to boot without its rate-limit store, or the store died after boot: `logs api`, and `docker compose ps redis` where Redis is the store (on `compose.market.yaml` it is the PostgreSQL table) |
| Mail not arriving | testers report | `docker compose logs api \| grep -i smtp`; check Brevo daily 300 limit and the sending domain's SPF/DKIM |
| Backup late | `backup-nightly` in Healthchecks | `journalctl -u tutor-backup.service`; never call a run good if the prune failed |
| Disk filling | `disk-root` | `df -h /`, `docker system df`, prune unused images only |
| Everything slow | none (free tier) | 2 OCPU/12 GB is the floor: check `docker stats`, ClamAV signature refresh at boot, Next.js build during a deploy |

---

## 8. Not provisioned, on purpose

Email is the exception and is already live (see the status at the top). Everything
else was not created while writing this: no Oracle account, VM, bucket, Turnstile
widget, OAuth client or Sentry project. The free tiers above are verified limits,
not reservations: capacity and prices change, and Oracle ARM capacity in particular
can refuse to hand out an instance for hours.

## 8a. Mail: provisioned, and what that means for this checklist

The sending path is direct SMTP from the API container through Brevo on port 587
with STARTTLS, `From: support@mytutoros.com`, and no reply-to override, so replies
go to that address. No relay container is deployed; `PLATFORM_MAIL_RELAY_URL` is
empty, and the relay design in `MAIL_RELAY_SETUP_mytutoros.md` stays unexecuted.

- Item 5 in section 2 (SMTP account and sender domain) is therefore **done** for
  the current host: the account exists, the domain's SPF and DKIM are published,
  and the SMTP credentials are installed in the deployment env file. Nothing about
  it needs repeating unless mail moves to a new host.
- Still worth doing before testers arrive: confirm in the mail provider's own UI
  that the sender is verified, confirm the support inbox is actually monitored,
  and read one received message's authentication results (SPF, DKIM, DMARC) rather
  than trusting DNS alone. DMARC is currently `p=none`, monitor only - not
  enforcement.
- The inbound side is separate from sending: `support@` mail is routed by the DNS
  provider's email routing, not by the app and not by Brevo.
- If mail ever needs an audit trail independent of the app logs, note that the
  product does not persist a per-message delivery record today.

## 9. Open items this checklist cannot close

1. Deletion-ledger off-server copy: destination and retention (section 4).
2. Sentry SDK work on API and web (section 6.3).
3. A dependency-aware readiness endpoint for alerting (section 6.1).
4. Second machine for the restore rehearsal: who provides it.
5. MinIO AGPL sign-off.
6. The first real `deploy.sh` run on arm64 — the architecture is supported by the
   images as of the deploy-hardening PR, but nothing has been built on ARM yet.
