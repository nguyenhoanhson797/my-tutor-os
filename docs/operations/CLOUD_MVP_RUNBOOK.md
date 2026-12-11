# Cloud MVP runbook

This runbook covers one Linux server that runs My Tutor OS with Docker Compose, behind Caddy on HTTPS. It is for the owner and the people who operate the server.

Status: the stack, deploy script, backup script, and restore rehearsal are built and were exercised locally with `CADDY_TLS=internal`. The public launch is blocked by the owner items in section 2. Do not share the public URL until the go-live checks in section 11 pass.

Placeholders in this document (`tutor.example.com`, `<repo-url>`, `<tag>`) stand for real values that the owner provides. Never put a real secret in this document, in the repository, in a log, or in a chat.

## 1. Architecture in one paragraph

Caddy is the only service with host ports (80 and 443). It sends `/api/v1/*` to the product API and everything else to the Next.js web app. Upstream DeepTutor paths and WebSocket paths are refused at Caddy. The API and the worker are one image: the API runs uvicorn with one worker process, and the worker runs `python -m mytutoros.app.platform_agent`. PostgreSQL, Redis, MinIO, and ClamAV have no host ports (`compose.market.yaml` runs only PostgreSQL of these). Redis, PostgreSQL, and MinIO sit on an internal-only network with no route out. The deletion ledger and the staged-object registry live on their own volumes and are not part of backups.

Caddy has a fixed address, `172.28.10.2`, on the `edge` network (subnet `172.28.10.0/24`). Docker hands out dynamic addresses only from `172.28.10.128/25`, so the fixed address is never given to another container. The API sets `PLATFORM_TRUSTED_PROXY=172.28.10.2` and reads `X-Forwarded-For` only from that one address. Rate limits then count the real client. Do not change the value to a range. If Caddy's address changes, change both the Caddy `ipv4_address` and `PLATFORM_TRUSTED_PROXY` in `monolith/deploy/compose.prod.yaml`, and redeploy.

The API needs a rate-limit store, and it says so at boot. With `PLATFORM_PROFILE=free` and no `PLATFORM_REDIS_URL`, the store is PostgreSQL (table `platform_rate_limits`, created by the migrations): no Redis container is needed, and `compose.market.yaml` runs none. At startup the API checks that the table answers; a missing table (migrations not applied) fails the boot with one clear line instead of leaving a container that reports healthy. With `PLATFORM_REDIS_URL` set (required by `scale`, optional on `free`), the store is Redis and the API pings it once at startup: a Redis that does not answer within about five seconds fails the boot. Compose then restart-loops the API until the store is back, and Caddy answers 502 for `/api/v1/*`. If the store fails *after* a successful boot, the API keeps running and the identity, catalog and sharing routes answer 503 (`service_unavailable`). A sign-in lock is a database row, so it survives an API restart. The PostgreSQL store hashes each key with an HMAC under a key derived from `PLATFORM_SIGNING_KEY`, refuses to start without that secret, and caps each statement at 2 s; rotating the secret only resets the counters (rows live at most 15 minutes). On the live host, drop the `redis` container and update `WATCHDOG_SERVICES` in the same step (item 157), or the watchdog alerts on a service that no longer exists. Read `docker compose logs api` for the boot refusal, and `docker compose ps` for a restart loop, before you debug sign-in.

## 2. Owner items (blocking go-live)

Each item is a placeholder in `monolith/deploy/.env` until the owner supplies the real value. Keep real values only in `monolith/deploy/.env` on the server.

| # | Item | Where it goes | Notes |
| --- | --- | --- | --- |
| 1 | Domain name | `PUBLIC_HOST=tutor.example.com` | Point the DNS A record at the server before the first deploy. Let's Encrypt needs port 80 and 443 reachable. |
| 2 | SMTP provider account | `PLATFORM_SMTP_HOST`, `PLATFORM_SMTP_PORT`, `PLATFORM_SMTP_USERNAME`, `PLATFORM_SMTP_PASSWORD`, `PLATFORM_SMTP_FROM` | The adapter supports authentication and STARTTLS on port 587. It does not support implicit TLS on port 465. |
| 3 | Google OAuth client | `PLATFORM_GOOGLE_CLIENT_ID`, `PLATFORM_GOOGLE_CLIENT_SECRET` | Register the redirect URI in section 5.4. |
| 4 | Cloudflare Turnstile keys | `PLATFORM_TURNSTILE_SECRET_KEY` (secret), `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public) | Required before sign-up opens. See section 5.3. |
| 5 | Server provider and size | Not in the file | At least 8 GB RAM and 80 GB disk. ClamAV needs about 4 GB. |
| 6 | MinIO AGPL legal sign-off | Not in the file | MinIO runs unmodified from official source. Legal review is a go-live blocker. An S3-compatible store (B2/R2) can run in production through configuration only; see the object storage note below. |
| 7 | Off-server backup destination | `BACKUP_RCLONE_REMOTE`, rclone config on the server | Owner chooses the provider and creates the account and credentials. |
| 8 | SSH access holders | `authorized_keys` on the server | Only key-based access. Name the holders here before opening access. |
| 9 | Backup encryption key pair | `BACKUP_AGE_RECIPIENT` (public key only) | The private key stays off the server, with the owner. See section 8. |

Object storage: MinIO is the default object store. The API reads its
connection through the `PLATFORM_S3_ENDPOINT_URL`, `PLATFORM_S3_BUCKET`,
`PLATFORM_S3_REGION`, `PLATFORM_S3_ACCESS_KEY` and `PLATFORM_S3_SECRET_KEY`
variables in `monolith/deploy/.env`. To run against an S3-compatible store
instead of MinIO, such as Backblaze B2 or Cloudflare R2, set the endpoint and
the matching credentials and region there (see the `free` and `scale` profile
templates under `monolith/deploy/profiles/`); no application changes are
needed. Local development stays on MinIO (`monolith/runtime/compose.yaml`).

## 3. Server setup (Ubuntu 24.04 LTS)

Run these steps as an administrator with sudo on a fresh server.

`monolith/deploy/free-tier-bootstrap/bootstrap.sh` performs 3.1-3.7 and 5.1 in one
idempotent pass (plus 2 GB swap, `deploy.sh` and `smoke-check.sh`). Its README is
`monolith/deploy/free-tier-bootstrap/README.md`. The sections below stay
authoritative when a step fails or the host already exists, and they are what the
script runs.

### 3.1 Create the operator account

```bash
sudo adduser deploy
sudo usermod -aG sudo deploy
sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
```

Copy each holder's public key into `/home/deploy/.ssh/authorized_keys`, then set the file to mode 600 and owner `deploy`.

### 3.2 SSH: key only, no root login

Create `/etc/ssh/sshd_config.d/10-tutor-hardening.conf`:

```
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
```

Test the file before reloading, and keep the current session open until a second login works:

```bash
sudo sshd -t
sudo systemctl reload ssh
```

### 3.3 Firewall: only SSH, HTTP, HTTPS

```bash
sudo apt-get update
sudo apt-get install -y ufw
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status verbose
```

Docker publishes container ports through its own firewall rules, so ports that a container publishes can bypass `ufw`. The production compose file publishes only 80 and 443 on Caddy. Do not add host ports to any other service. At the provider firewall, restrict 22 to the operators' addresses: ufw cannot compensate for a cloud rule that lets the world in.

### 3.4 Unattended security updates

```bash
sudo apt-get install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
```

Confirm the Ubuntu security origin is enabled in `/etc/apt/apt.conf.d/50unattended-upgrades`.

### 3.5 Docker Engine and Compose v2

Install Docker Engine and the Compose plugin from Docker's official apt repository, following Docker's documentation for Ubuntu 24.04. Then verify:

```bash
docker version --format '{{.Server.Version}}'
docker compose version
```

The `deploy` user joins the `docker` group. That group is root-equivalent on the host, so add only trusted operators to it.

```bash
sudo usermod -aG docker deploy
```

### 3.6 Backup tools

```bash
sudo apt-get install -y age rclone
```

Check that `age --version` and `rclone version` both run. Configure the off-server remote with `rclone config` as the `deploy` user. Do not paste rclone secrets into any file in the repository.

### 3.7 Checkout

```bash
sudo install -d -o deploy -g deploy /opt/my-tutor-os
git clone <repo-url> /opt/my-tutor-os
cd /opt/my-tutor-os
git tag --list | tail -5
```

Deploy only from a tagged release. Deploy refuses to run on a dirty working tree.

## 4. Logs, health, and disk

```bash
cd /opt/my-tutor-os/monolith/deploy
docker compose -f compose.prod.yaml ps
docker compose -f compose.prod.yaml logs --tail 200 api worker
curl -fsS https://tutor.example.com/api/v1/health   # liveness: the process answers
curl -fsS https://tutor.example.com/api/v1/ready    # readiness: PostgreSQL, Redis only when `PLATFORM_REDIS_URL` is set (it does not check the `platform_rate_limits` table; a missing table fails the boot and shows as a failed `cache` check on `/api/v1/health/integrations`)
df -h /
docker system df
```

Every service has a health check and `restart: unless-stopped`. Container logs use the `json-file` driver with 10 MB files and 5 files kept per service.

Disk usage: `watchdog.sh` (section 8.4) checks the Docker root volume and the backup volume every 15 minutes and mails through the product's SMTP relay when either reaches `WATCHDOG_DISK_WARN_PERCENT` (default 80%). Until the timer is installed on a host, check `df -h /` weekly. Prune only unused images with `docker image prune` after a successful deploy. Never run `docker compose down -v` or `docker volume prune` on this stack.

## 5. Secrets file and first configuration

### 5.1 Create the env file

```bash
cd /opt/my-tutor-os/monolith/deploy
cp .env.example .env
chmod 600 .env
./scripts/generate-secrets.sh
```

`generate-secrets.sh` fills only these keys, with random values. `POSTGRES_PASSWORD` and `REDIS_PASSWORD` are empty in the template (`compose.market.yaml` ignores `REDIS_PASSWORD`); the others hold placeholders:

- `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `MINIO_ROOT_PASSWORD`
- `MINIO_ROOT_USER`
- `PLATFORM_SIGNING_KEY`: 32 random bytes, hex encoded. It signs session and Google login state. Generate it on the server only. Do not reuse it across environments. Rotating it signs out every user.

The script prints counts and key names, never values. It also lists the owner items that still hold placeholders.

### 5.2 Fill the owner values

Every value, its source and its shape are tabulated in
`docs/operations/ENV_VARIABLES.md`. In short, edit `monolith/deploy/.env`
(mode 600) and set:

- `PUBLIC_HOST` to the domain from item 1, with no scheme.
- `CADDY_TLS` to an empty value. Empty means automatic Let's Encrypt certificates. The value `internal` is for the local rehearsal only.
- `PLATFORM_PROFILE` to `free` for the first real host. Use `scale` only when PostgreSQL, Redis and object storage are external managed services. The full rules are in `docs/blueprint/19_INTEGRATION_ADAPTERS.md`.
- `APP_TAG` is required. Compose refuses to start without it. Deploy sets it from the tag argument, and deploy.sh rejects `local` in production.
- The SMTP, Google, Turnstile, and backup values from section 2.

Use an editor that does not write a backup copy beside the file, and do not copy `.env` into any other location.

### 5.3 Sign-up challenge must be on

The template sets `PLATFORM_SIGNUP_CHALLENGE=turnstile`. When `CADDY_TLS` is empty (public TLS), `deploy.sh` refuses any other value. The local rehearsal (`CADDY_TLS=internal`) is the only setup that may run with `off`. A production env file must set:

```
PLATFORM_SIGNUP_CHALLENGE=turnstile
```

and set `PLATFORM_TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. The API refuses to start with `turnstile` and no secret. The web build needs the site key at build time, so set it before the first deploy. Do not open sign-up while the value is `off`.

### 5.4 Google redirect URI

Google sign-in uses the public base URL from the env file. The redirect URI is:

```
https://<PUBLIC_HOST>/api/v1/auth/google/callback
```

Register that exact URI as an Authorized redirect URI in the Google Cloud console for the OAuth client in item 3. The value must match the public base URL plus `/api/v1/auth/google/callback` character for character, with `https` and no trailing slash. Google rejects any other URI.

## 6. First deploy

From the server, with the tag checked out and `monolith/deploy/.env` complete:

```bash
cd /opt/my-tutor-os/monolith/deploy
./scripts/deploy.sh <tag>
```

What the script does, in order:

1. Checks the env file (mode 600 and no placeholder values; the three `PLATFORM_LLM_` provider keys are exempt while `PLATFORM_AGENT_ENABLED` is not `"true"` in `compose.prod.yaml`), refuses `CADDY_TLS` values other than empty or `internal`, and in production (`CADDY_TLS` empty) refuses a sign-up challenge other than `turnstile` and the tag `local`. Then it validates the compose file.
2. Checks out the tag in detached state. It refuses a dirty tree.
3. Builds the API, web, and MinIO images on the server.
4. Starts PostgreSQL, Redis, MinIO, and ClamAV, and waits for their health checks (`up-market.sh` starts `postgres` only). ClamAV can take several minutes on first start while it loads signatures.
5. Creates the deletion ledger and staged-object registry, once. Existing files are never overwritten.
6. Creates the object bucket if it does not exist.
7. Stops the API, worker, and web containers.
8. Runs `alembic upgrade head` in a one-off API container, before any new API container starts.
9. Starts all services, waits for container health (liveness), then checks readiness.
10. Checks `GET /api/v1/ready` returns 200, `GET /api/v1/health/integrations` returns 200, and `GET /` returns a 2xx or 3xx.

Expected smoke output: `GET /api/v1/ready -> 200`, `GET /api/v1/health/integrations -> 200`, and `GET / -> 307`. The root redirects to `/learn` in product-only mode (`web/next.config.js`). The script exits 0 only when all checks pass.

If any step fails after preflight, the script prints the rollback command and exits non-zero. Preflight refusals stop before any change and print only their own reason.

Full smoke check after a deploy or a rehearsal build. It sends GET requests only and follows no redirects:

```bash
./scripts/smoke-check.sh https://<PUBLIC_HOST>
# Local rehearsal with the internal CA only:
SMOKE_INSECURE=1 ./scripts/smoke-check.sh https://localhost
```

It checks product pages (200), the three redirects (307), `/api/v1` (200), that upstream `/api/*`, `/ws/*`, and `/files/*` paths return 404, and that the spec C2 upstream pages return 404. Expected security headers on every checked response, from `monolith/deploy/Caddyfile`:

- `Strict-Transport-Security: max-age=31536000`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googleusercontent.com; font-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; media-src 'self' data: blob:; worker-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests`
- `X-Frame-Options: DENY`
- no `Server` header

The script exits 0 only when every check passes. Do not treat a partial pass as a release.

The header check proves the string, not that the app fits it. The browser pass
(pages to open, console messages to read, and the directive to add for each
failure) is `docs/operations/CSP_SMOKE.md`.

Downtime during a deploy: the API and web are stopped while migrations run, which is a few minutes.

## 7. Rollback

Deploy the previous tag with the same script:

```bash
cd /opt/my-tutor-os/monolith/deploy
./scripts/deploy.sh <previous-tag>
```

Migrations are forward only. If the previous release cannot run on the migrated schema, restore from the last backup taken before the failed deploy (section 9) instead of forcing the old code onto the new schema.

### Out-of-order revision `0012_authoring_metadata`

`0012_authoring_metadata` was authored after releases that could stamp `0013_agent_events`,
`0016_learner_activity` or `0017_catalog_listing_fields`. Alembic does not insert an unapplied
ancestor of an applied revision, so a database already stamped at one of those revisions will
report `head` while it still lacks the authoring columns and backfill. The upgrade normalizes
legacy authoring values in both `content` and the new columns (topic/language truncated,
empty language becomes `en`, unknown level/visibility falls back to the defaults).

Two remedies:

- Replay the chain from `0011_course_invites`: `alembic stamp 0011_course_invites`, then
  `alembic upgrade head`. Use this only where the later objects can be recreated (a restored or
  throwaway copy), because those migrations run again.
- Ship a forward migration with the same columns and backfill. This is the safe choice for a live
  database that already has the later tables.

Record which remedy was used in the deploy notes. Never leave the database silently un-migrated.


## 8. Backups

### 8.1 What is backed up

`monolith/deploy/scripts/backup.sh` writes one encrypted set per run:

- `postgres.dump.age`: PostgreSQL in `pg_dump` custom format.
- `minio-data.tar.age`: the MinIO data volume.
- `deeptutor-state.tar.age`: the DeepTutor state volume.
- `SHA256SUMS` and `meta.txt`.

The script stops the API and worker for the dump, then starts them again. The web app and Caddy keep running. Expect a few minutes of API downtime at night.

Not backed up on purpose:

- The deletion ledger and the staged-object registry. A restore must never reverse a deletion, so these live outside the rollback boundary. Their own retention is an owner decision: they are small files that need a separate, protected copy. Decide where that copy goes before opening to testers.
- TLS certificates. Caddy reissues them automatically.

### 8.2 Keys

Generate the backup encryption key pair on a trusted machine, not on the server:

```bash
age-keygen -o backup-identity.txt
```

Put the public key (the `age1...` line) in `BACKUP_AGE_RECIPIENT`. Store `backup-identity.txt` offline, with the owner, in a protected location. The server never holds the private key. Without it, no backup can be restored.

### 8.3 Schedule

Create `/etc/systemd/system/tutor-backup.service`:

```
[Unit]
Description=My Tutor OS encrypted backup
Wants=docker.service
After=docker.service network-online.target

[Service]
Type=oneshot
User=deploy
WorkingDirectory=/opt/my-tutor-os/monolith/deploy
ExecStart=/opt/my-tutor-os/monolith/deploy/scripts/backup.sh
```

Create `/etc/systemd/system/tutor-backup.timer`:

```
[Unit]
Description=Nightly My Tutor OS backup

[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
RandomizedDelaySec=10min

[Install]
WantedBy=timers.target
```

Enable and check it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now tutor-backup.timer
systemctl list-timers tutor-backup.timer
journalctl -u tutor-backup.service --since today
```

`backup.sh` copies the set off the server with `rclone`, verifies the remote copy with `rclone check`, and then deletes local and remote backup sets older than `BACKUP_RETENTION_DAYS` (default 30). A failed verification fails the run.

### 8.4 On-box watchdog

`monolith/deploy/scripts/watchdog.sh` runs on the host itself. It needs no cloud credential, no cloud API and no second mail provider. It makes three checks, one timestamped journal line each:

| Check | What it looks at | Alerts when |
| --- | --- | --- |
| Disk | used percentage of the Docker root directory (the compose volumes) and of `BACKUP_LOCAL_DIR` (default `/var/backups/my-tutor-os`) | at or above `WATCHDOG_DISK_WARN_PERCENT`, default 80 |
| Containers | every service in `WATCHDOG_SERVICES` is running, and healthy where it has a healthcheck | any service is not running, restarting or unhealthy |
| Backup age | the newest set under `BACKUP_RCLONE_REMOTE` that contains a `SHA256SUMS` file; with no remote configured, it reports that a local copy exists and that nothing is off this machine | older than `WATCHDOG_BACKUP_MAX_AGE_HOURS`, default 26; or no off-server destination at all |

A set without `SHA256SUMS` is an interrupted copy and is ignored, so a half-copied set cannot hide a dead backup. A container that is `starting` is logged but does not alert; Docker flips it to unhealthy when the start period runs out.

Healthy means three `OK` lines and no mail, exit 0. On a problem it sends one mail through the same `PLATFORM_SMTP_*` relay the product uses, addressed to `WATCHDOG_ALERT_TO` (default `PLATFORM_SMTP_FROM`), and exits 1. The hash of the problem set is kept in `/var/lib/mtos-watchdog/last-alert` (the installed unit's `WATCHDOG_STATE_DIR`), so the same fault is mailed once and a healthy run clears it. Nothing from `.env` is ever printed, and the SMTP password reaches curl on stdin, not on its command line.

#### Install

`monolith/deploy/scripts/install-watchdog.sh` copies the watchdog script, with the `common.sh` it sources, to `/opt/mtos`, the directory the units run from, and the `tutor-watchdog` service and timer to `/etc/systemd/system`. Each copy is compared byte for byte with the repository file before it replaces the old one, then systemd re-reads its units. The script enables and starts no timer.

```bash
cd /opt/my-tutor-os
sudo monolith/deploy/scripts/install-watchdog.sh
monolith/deploy/scripts/install-watchdog.sh --check     # read only: compare the installed copies
```

Only one watchdog timer should stay enabled. `tutor-watchdog.timer` and the hand-written `mtos-watchdog.timer` run the same checks every 15 minutes and share `/var/lib/mtos-watchdog/last-alert`, so after the first mails a fault the second stays quiet for that same set. The owner disables `mtos-watchdog.timer` at cutover; that step is not part of the installer. `systemctl list-timers` shows which timer is running.

The timer runs every 15 minutes (`OnCalendar=*:0/15`, `Persistent=true`). The backup timer still runs at 03:15 UTC; the 26 hour limit is what catches it not running.

Two settings in the unit are not optional on a host whose layout differs from this repository:

- `WorkingDirectory=` must be the directory that holds the compose file and its `.env`. `docker compose` resolves both relative to it. Get it wrong and every service comes back empty, so the check reports "docker compose failed: …" instead of four or five phantom "no container" alerts.
- `StateDirectory=mtos-watchdog` (or a writable `WATCHDOG_STATE_DIR`) is what makes the "mail once per problem set" rule work. If the service cannot write `last-alert`, it logs `could not write …; the next run will mail again` and mails on every run — fail-open on purpose, so a broken state file cannot hide an alert, but it is not the intended steady state.

#### Thresholds and recipients

Set any of these in `monolith/deploy/.env`, beside the settings they reuse, so they load with the rest of the file. A value that is not in the file can be exported for a single run, or set in the unit with `Environment=` in a drop-in (`systemctl edit tutor-watchdog.service`). A key present in **both** takes the `.env` value, because `load_env` is the one source: use the drop-in when the `.env` belongs to someone else and must not be edited, and then do not also add the key to `.env`.

| Key | Default | Meaning |
| --- | --- | --- |
| `WATCHDOG_DISK_WARN_PERCENT` | `80` | alert at or above this percentage used |
| `WATCHDOG_DISK_PATH_COMPOSE` | Docker root directory | volume holding the compose stack |
| `WATCHDOG_COMPOSE_FILE` | `compose.prod.yaml` | compose file whose services are checked (an API-only host can point this at `compose.market.yaml`) |
| `WATCHDOG_DISK_PATH_BACKUP` | `BACKUP_LOCAL_DIR` | volume holding the backup sets |
| `WATCHDOG_SERVICES` | `caddy api worker postgres redis minio clamav` | services that must be up (the live market unit sets `caddy api postgres`) |
| `WATCHDOG_BACKUP_MAX_AGE_HOURS` | `26` | alert when the newest off-server set is older |
| `WATCHDOG_RCLONE_REMOTE` | `BACKUP_RCLONE_REMOTE` | where the off-server sets are listed. Left unset it alerts, because there is no copy off this machine: the message names the local copy so the gap is visible instead of looking like a healthy backup |
| `WATCHDOG_LOCAL_BACKUP_DIR` | `BACKUP_LOCAL_DIR`, then `WATCHDOG_DISK_PATH_BACKUP` | where local sets are found for that message; both `<STAMP>/SHA256SUMS` and `db-<STAMP>.dump` layouts are recognised |
| `WATCHDOG_ALERT_TO` | `PLATFORM_SMTP_FROM` | where alerts go |
| `WATCHDOG_STATE_DIR` | `/var/lib/tutor-watchdog` | last-alert hash |
| `WATCHDOG_DRY_RUN` | `0` | `1` builds and prints the mail without sending it |

A change in `.env` needs no restart: the next timer run reads it.

Alerts go through the product's relay, so there is no second mail account. The one exception is a relay with a private CA: set curl's own `CURL_CA_BUNDLE` for the service (`systemctl edit tutor-watchdog.service`, then an `Environment=CURL_CA_BUNDLE=/path/to/ca.pem` under `[Service]`). Without it, curl uses the system trust store, which is what a public relay needs.

#### Test by hand

Run the healthy path first, then force each alert. `WATCHDOG_DRY_RUN=1` prints the exact message and sends nothing, which is the safe way to try it on the real host:

```bash
cd /opt/my-tutor-os/monolith/deploy

./scripts/watchdog.sh; echo "exit=$?"                                   # real state

WATCHDOG_DRY_RUN=1 WATCHDOG_DISK_WARN_PERCENT=1 ./scripts/watchdog.sh; echo "exit=$?"
WATCHDOG_DRY_RUN=1 WATCHDOG_BACKUP_MAX_AGE_HOURS=1 ./scripts/watchdog.sh; echo "exit=$?"
```

The unit tests need no Docker daemon, no mailer and no backup remote:

```bash
bash monolith/deploy/scripts/watchdog_test.sh
```

They cover the threshold rule (at or above, including 79/80/81), `df` row parsing, the backup-age arithmetic with the 26 hour boundary and clock skew, which remote set counts as newest, the mail-once rule, the message text, and a mail body that cannot carry the SMTP password.

## 9. Restore rehearsal

A restore must be rehearsed on a second machine before the MVP opens to testers. The rehearsal uses a scratch stack with no host ports and an internal-only network. It never touches the production volumes, except that it mounts the live deletion ledger read-only.

### 9.1 Prerequisites on the rehearsal machine

- Docker with Compose v2, and the same application image tag as the backup (build it from the same tag with `docker build -f monolith/deploy/Dockerfile.api application`).
- The backup set copied from the off-server destination.
- The `age` identity file (private key). Keep it in a path that is not in the repository.
- A copy of the deletion ledger file in the volume `my-tutor-os-prod_deletion_ledger`. The rehearsal reads that volume read-only. Restoring the ledger is owner-owned and is not part of the backup.

### 9.2 Run

Choose an account that existed when the backup was taken and was deleted afterwards. Record its UUID. The login check (criterion 6) also needs two accounts that exist in the backup, with known passwords: the deleted account, and a keeper account that was not deleted. Give both to the script through environment variables. Do not put passwords on the command line.

```bash
cd /opt/my-tutor-os/monolith/deploy
RESTORE_AGE_IDENTITY=/secure/path/backup-identity.txt \
RESTORE_DELETED_EMAIL=<deleted-email> RESTORE_DELETED_PASSWORD=<deleted-password> \
RESTORE_KEEPER_EMAIL=<keeper-email> RESTORE_KEEPER_PASSWORD=<keeper-password> \
  ./scripts/restore-rehearsal.sh /path/to/backup-set --deleted-subject <uuid>
```

A backup set taken before the accounts had known passwords cannot run this check. Use a set taken after the accounts were created.

### 9.3 Pass criteria

All seven checks must pass, and the script exits 0:

1. `SHA256SUMS` verifies.
2. PostgreSQL restores with `pg_restore --exit-on-error`.
3. Object and state volumes restore.
4. The restored API answers `GET /api/v1/ready` with 200 from inside the scratch network.
5. The restored database still contains the deleted account row. The backup predates the deletion, so the row proves the backup brought the account back.
6. The live deletion ledger still records the account as deleted.
7. The restored API refuses a login for the deleted account even with the correct password, and accepts the same login for the keeper account.

The scratch containers, network, and volumes are removed when the script exits. Set `RESTORE_KEEP=1` to keep them for inspection, then remove them by exact name.

Record the date, the backup set name, the account UUID, and the exit code in the validation log.

The data tier has its own drill evidence: `docs/operations/restore-drill.md` restores a real
local backup into a throwaway PostgreSQL and object volume, records row counts and object
checksums, and names the gaps this rehearsal cannot cover (encryption, the off-server copy,
and point-in-time recovery).

## 10. Known gaps

These gaps block go-live or limit operations. They are tracked, not hidden.

- Web image: built from the current web source with `MYTUTOROS_PRODUCT_ONLY=true`. The type check passes (63 of 63 pages). Verified routes: `/` goes to `/learn` (307, then 200), `/login` goes to `/signin`, and `/register` goes to `/signup`. Non-product pages return 404. Re-verify after every web change.
- Product-only switch: `MYTUTOROS_PRODUCT_ONLY` must stay `true` on the production web container (build arg and runtime, both set in `compose.prod.yaml`). The web app reads no other name; the older `DEEPTUTOR_PRODUCT_ONLY` variable is not read by `web/next.config.js`. If it is unset, `/settings` renders, and its saves (for example `PUT /api/settings/ui`) fail with 404 at Caddy, because Caddy refuses every `/api/*` path except `/api/v1/*`. Do not remove the variable. Verified in the T7.4 audit: no product page calls an upstream `/api/*` path.
- Rate limiter without Redis: the local profile starts even when `PLATFORM_REDIS_URL` is unset and enforces no limits; the free profile keeps its limits in PostgreSQL (`PostgresRateLimiter` in `monolith/application/mytutoros/platform/ratelimit_store.py`, table `platform_rate_limits`) and refuses to start when that table does not answer; the scale profile still refuses startup without Redis, and any profile refuses to start when the URL is set but Redis does not answer `PING` (`RateLimiter.require_ready()` in `monolith/application/mytutoros/platform/ratelimit.py`). While Redis is down after a successful boot, the identity, catalog, and sharing routes return 503 (`service_unavailable`). `POST /api/v1/agent/tasks` returned 500 before a 503 guard was added (`rate_limit_store_missing`, in `monolith/application/mytutoros/platform/agent/router.py`). If a 500 appears on agent task creation in an older image, treat it as a Redis configuration fault. `compose.prod.yaml` sets `PLATFORM_REDIS_URL`; `compose.market.yaml` does not and uses the PostgreSQL store.
- AI provider variables (agent turns, not yet enabled): `PLATFORM_LLM_BASE_URL`, `PLATFORM_LLM_MODEL`, and `PLATFORM_LLM_API_KEY` are read by `monolith/application/mytutoros/platform/agent/provider.py`. The optional cost-cap pair `PLATFORM_LLM_PRICE_IN_PER_MTOK` and `PLATFORM_LLM_PRICE_OUT_PER_MTOK` is read by `monolith/application/mytutoros/platform/config.py`. Source: the server's `monolith/deploy/.env`, set from the placeholders in `monolith/deploy/.env.example`. The key is never committed. `compose.prod.yaml` passes all five to the `api` and `worker` services through the shared `app-environment` block, and not to `web`. The API and worker read these at startup even while the agent is off. A placeholder value fails closed there, so the agent stays unconfigured and startup continues. While the agent is off, `monolith/deploy/scripts/deploy.sh` skips the placeholder check for the three provider keys. It still refuses placeholders in the two price keys and in every other key. Compose sets `PLATFORM_AGENT_ENABLED: "false"`, so agent turns refuse before they use these values.

Deviation from the plan: the plan lists `PLATFORM_AGENT_ENABLED` as an env template entry. It is not in the template. It is hard-coded in `compose.prod.yaml`, so an operator cannot switch the agent on from `monolith/deploy/.env` alone. While it is `"true"`, `deploy.sh` refuses placeholder and empty values for the five provider keys, and refuses a missing key. Enablement gates, all required before `PLATFORM_AGENT_ENABLED` is set to `true`:
  1. All three required values are set (`PLATFORM_LLM_BASE_URL`, `PLATFORM_LLM_MODEL`, `PLATFORM_LLM_API_KEY`). Without them the agent reports `not_configured`.
  2. The base URL is HTTPS with no credentials, query, or fragment. The code refuses any other form.
  3. Both `PLATFORM_LLM_PRICE_IN_PER_MTOK` and `PLATFORM_LLM_PRICE_OUT_PER_MTOK` are set, and the global ceilings `PLATFORM_AGENT_GLOBAL_DAILY_USD` and `PLATFORM_AGENT_GLOBAL_MONTHLY_USD` are set to owner-approved values. An unset price does not disable the USD caps: `require_price_when_capped()` refuses the start with `provider_unavailable` / `details.reason = "unknown_price"` before any task row exists. The fallback in `DEFAULT_LLM_PRICE_*` is an estimate for display only and never bills a capped turn. The global ceilings are enforced over every tenant before a task row exists. See `docs/operations/AGENT_ENABLEMENT.md` for the full gate, spend table and eval plan.
  Keep `PLATFORM_AGENT_ENABLED` at `false` in `compose.prod.yaml` until all three gates pass, and redeploy after the change.
- Product nav gaps (not deploy blockers): the Operator nav link points to `/operator`, which Task 6.3 builds, so it returns 404 until then. Operator work is reached through `/platform-admin`. The learner nav links `/discover`, `/learning-path`, `/planner`, `/progress`, `/companion`, and `/studio` have no route yet and return 404 until their tasks land.
- Mail: production mail uses the STARTTLS adapter (`SmtpIdentityMail` in `monolith/application/mytutoros/platform/identity/email.py`): port 587, authentication required, and `starttls()` with the default SSL context before any credential is sent. A server that does not offer STARTTLS fails closed with 503, and implicit TLS on port 465 is not supported. The loopback sink is selected only for `localhost`, `127.0.0.1` and `::1` (`platform/app.py`). What is still open is the end-to-end check: section 2 item 2 filled in, and one real sign-up mail arriving in a real inbox.
- Turnstile and Google: the backend checks for these settings but the sign-up challenge and Google login paths are not yet verified end to end on this stack.
- Route issue for the web owner: `/books` returns 301 to `/learning/books`, and that page returns 404. Web code is not changed here.
- Backup gate: the rmdirs prune failure in section 12.2 is unexplained. The gate is closed on the evidence in section 12.2. It must be rechecked after any change to the prune step (section 11).
- Storage credentials: the API and worker use the MinIO root credentials. A least-privilege MinIO user is a follow-up.
- Object storage license: MinIO AGPL review is open (section 2, item 6). Until the review is signed off, production can run on an S3-compatible store (Backblaze B2 or Cloudflare R2) configured via `PLATFORM_S3_*` in `monolith/deploy/.env`; local development stays on MinIO (`monolith/runtime/compose.yaml`).
- Ledger copy: the deletion ledger has no off-server copy yet (section 8.1).
- ETag through gzip: Caddy's `encode` directive rewrites a strong ETag to a weak-looking variant with a `-gzip` suffix, for example `"1-gzip"`, on compressed responses. The web client is not affected, because it builds `If-Match` from the revision in the response body. Other API clients that send `If-Match` taken from the ETag header can get a precondition failure. Accepted for now. Do not change the Caddy setting until a fix is agreed, and recheck this item if an external API client is added.
- Disk alert: `watchdog.sh` and its timer (section 8.4) cover disk, container health and backup age. The unit ships in the repo; it is not installed on a host yet, so the first install and one forced-alert run are still open.
- Vulnerability scanning of images and dependencies: not run yet. Run it before the first public deploy.

## 11. Go-live checklist

Each item must be done and recorded before the public URL is shared with testers:

- [ ] All owner items in section 2 are resolved, and no placeholder value remains in `monolith/deploy/.env`.
- [ ] `PLATFORM_SIGNUP_CHALLENGE=turnstile` in the production env file.
- [ ] The Google redirect URI in section 5.4 is registered exactly.
- [ ] MinIO AGPL legal sign-off recorded.
- [ ] Object storage decision recorded: MinIO AGPL sign-off, or production runs on an S3-compatible store configured via `PLATFORM_S3_*` (section 2, item 6).
- [ ] The web image is rebuilt from a tag that type-checks, with `MYTUTOROS_PRODUCT_ONLY=true`.
- [ ] `deploy.sh <tag>` exits 0 on the server. Smoke output recorded.
- [ ] The full CSP from section 6 is served on `/learn`, on a refused `/api/*` path and on `/api/v1/health` (`smoke-check.sh` passes), and a browser walk-through shows no CSP violation on sign-up, Google sign-in and a course page with an image.
- [ ] The API was started once with its rate-limit store unreachable and refused to boot (fail-fast observed, not assumed); restore the store (Redis, or PostgreSQL with the migrations applied) and confirm it comes back on its own.
- [ ] The host architecture is supported by every image: `amd64` or `arm64`. ClamAV is pinned to the multi-arch `1.4-debian` tag for this reason.
- [ ] Backup timer runs. One off-server backup verified with `rclone check`.
- [ ] Watchdog timer installed (`systemctl list-timers tutor-watchdog.timer`), a real healthy run journalled, and one forced-alert run delivered (section 8.4).
- [ ] Backup gate (section 12.2) rechecked after the last change to the prune step: five consecutive `backup.sh` runs exit 0, each with prune started and completed.
- [ ] Restore rehearsal on a second machine passes all seven checks (section 9.3).
- [ ] Independent security review of the auth, invite, and upload paths.
- [ ] Ledger copy and retention decided and implemented (section 8.1).

## 12. Operator notes from the Windows rehearsal

The scripts run under Git Bash on Windows during rehearsals. The production server runs Linux. Container behaviour is the same on both, because Docker Desktop runs the same Linux images; what the rehearsal did not cover is host-level: absolute paths under `/opt`, POSIX file modes, systemd timers, CRLF line endings in shell scripts, and `flock`. Those are covered by `.gitattributes`, the mode check in `common.sh`, and the lock and Compose preflight in `deploy.sh`, and they are the first things to watch on the real host.

### 12.1 Smoke check and `/dev/null` on Windows

The first smoke run failed with `curl: (23) client returned ERROR on write of 15 bytes`. The deploy script had sent the response body to `/dev/null`, and the Windows curl build cannot write there. `deploy.sh` now writes the body to a temporary file created with `mktemp`, and removes it with a trap on exit. Do not change the body target back to `/dev/null`.

### 12.2 Off-server prune with rclone

`backup.sh` prunes after the copy is verified. The prune runs `rclone delete --min-age <N>d`, then `rclone rmdirs --leave-root`. On the first backup run (`backup-rehearsal-1.log`), `rmdirs` failed with `The directory is not empty` and the run stopped after the copy was verified. The next run (`backup-rehearsal-2.log`) completed with the same remote.

Investigation status: the root cause is not found. Replaying the exact prune commands on a copy of the failing remote passed. Five copy, check, delete, and rmdirs cycles passed on a scratch remote. The clean-run backup (`backup-clean-1.log`) passed with prune, and its restore passed. A Windows delete-pending file is one possible cause, since such a file blocks removing its folder but does not appear in listings. No delete ran in the failing run, so this is unconfirmed.

Final state (2026-10-31): the failure has not recurred. Sixteen backup runs passed on the Windows rehearsal after the first failure. Nine came before the change that removed `|| true` from the local prune: the clean-run backup (`backup-clean-1.log`), three repeats (`backup-repeat-1` to `-3.log`), and five recorded runs (`backup-gate-1` to `-5.log`). Seven came after it: two during the deploy-fix work (`backup-fix-1.log`, `backup-fix-2.log`) and five in a row for this recheck (`backup-gate2-1` to `-5.log`). Each run exited 0, started prune, and completed with no rclone error lines. The gate is closed on the five consecutive runs made after the last prune change. The root cause is still unexplained.

Rule that stays in force: a failed prune after a verified copy is still a failed backup run. The script does not hide it. If the failure returns, record the log, do not report the run as successful, and follow the steps in this section. A failed prune does not lose data, because the copy passed `rclone check` first.

When the prune fails:

1. Confirm the `rclone check ... --one-way --checksum` line passed for the new set. The new backup is safe even if the prune failed.
2. Run `rclone lsf <remote>` and check which old sets remain.
3. Rerun `backup.sh` after the cause is clear. Do not delete remote sets by hand unless they are older than the retention period.

### 12.3 Env file paths under Git Bash

Git Bash paths such as `/c/Users/...` are not valid for native Docker on Windows. `common.sh` converts `ENV_FILE` and `COMPOSE_FILE` with `cygpath -m` when `cygpath` exists, so `docker compose --env-file` gets a Windows path. Linux is unaffected because `cygpath` is absent there.

The file-mode check uses `stat -c '%a'`, which does not return 600 on Windows. For the Windows rehearsal only, set `DEPLOY_SKIP_MODE_CHECK=1`. Never set it on the server. On the server, `monolith/deploy/.env` must be mode 600.

### 12.4 Run one deploy at a time

`deploy.sh` has no lock. Two runs at once share the same Compose project and the same bucket step, so the second run can fail. In the clean rehearsal, a foreground run started while a background run was still active failed at `Ensure object bucket exists` with `BucketAlreadyOwnedByYou`. The bucket step now treats that error as "present". Still, run one deploy at a time, and check for a running `deploy.sh` before starting another.

### 12.5 Rehearsal mail sink (local Mailpit over STARTTLS)

This applies to the Windows rehearsal only. Production sends mail through a real SMTP provider with STARTTLS and credentials, and its env never sets the values below.

Do not copy these rehearsal-only values into a production env file: `PLATFORM_SMTP_HOST=host.docker.internal`, `PLATFORM_SMTP_PORT=51025`, and `REHEARSAL_TLS_BUNDLE`. The rehearsal `monolith/deploy/.env` on the Windows machine holds them. A production `.env` must not, and `monolith/deploy/scripts/common.sh` refuses the rehearsal overlay whenever `CADDY_TLS` is not `internal`.

- The api and worker reach the local Mailpit at `host.docker.internal:51025`. Mailpit offers STARTTLS with a rehearsal certificate. The certificate names `host.docker.internal` and `mailpit`.
- `monolith/deploy/compose.rehearsal.yaml` mounts one CA bundle file, `REHEARSAL_TLS_BUNDLE`, read-only into `/certs/ca-bundle.pem` and sets `SSL_CERT_FILE` to it. The bundle is the public roots plus the rehearsal CA. It lives outside the repository. Only that file is mounted, never the CA key or the folder.
- `monolith/deploy/scripts/common.sh` adds that overlay to every Compose call only when `REHEARSAL_TLS_BUNDLE` is set. It refuses to do so when `CADDY_TLS` is not `internal`. A `deploy.sh` run therefore keeps the rehearsal TLS trust when `.env` sets the rehearsal variables, and production runs never load it.
- Check the handshake before you test sign-up: from the api container, a STARTTLS connection with the default SSL context must verify. Then sign up through Caddy and look for the verification message at `127.0.0.1:58025`.
- Sign-up is limited to 5 per hour per client address. A 429 from a test run means wait for the window to clear, not that mail is broken.
