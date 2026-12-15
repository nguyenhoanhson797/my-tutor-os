# Vietnam VPS migration: hosted stack

Status: draft, not run. Scope: move the hosted stack from GCP e2-micro (us-central1-c) to an Ubuntu 24.04 VPS in Vietnam. Same compose file, same images, same service names and volumes. No scripts are written or run by this document.

Deploy dir on the VPS: `/opt/mtos`. Images are built on the PC and shipped as `docker save` tars. Nothing is pulled from a registry on the VPS.

Sources: `monolith/deploy/compose.market.yaml`, `monolith/deploy/Caddyfile`. The brief also named `monolith/deploy/scripts/deploy.sh`, `monolith/deploy/scripts/backup.sh` and `monolith/deploy/scripts/install-watchdog.sh`; those three could not be read in this pass, so every step that depends on them is marked as an open question (section 6).

Markers: **[owner]** means a person with the account, the DNS zone, the GCP project or the PC must run it. Everything else can be run by the operator over SSH.

Values in angle brackets (`<VPS_IP>`, `<GCP_IP>`, `<APP_TAG>`) are placeholders. Never print the contents of `monolith/deploy/.env`; check it by checksum or by `docker compose config -q`.

## 0. Constants

| Constant | Rule |
|---|---|
| DNS TTL | Lower to 300 seconds one day before the switch. |
| GCP | Stays warm for 30 days after the switch, stopped but not deleted. |
| Email | Vietnamese SMTP replaces Brevo. Brevo is removed from `monolith/deploy/.env`. |
| Turnstile | Removed. No secret, signup challenge off. |
| Google sign-in | Stays. A disclosure is required in the privacy notice. |
| Agent | Stays off. `PLATFORM_AGENT_ENABLED: "false"` is fixed in compose, and there is no worker service. |
| Backups | Stay in Vietnam. |
| Marketplace | Not deployable yet. This migration moves the current stack as it is. Marketplace go-live is a later phase. |

## 1. What moves

Services (from `compose.market.yaml`): `caddy`, `api`, `assets-init` (one-shot), `postgres`. No `web`, `worker`, `minio`, `clamav` or `redis` (rate limits live in the `platform_rate_limits` table).

Images (pinned): `caddy:2.10.2-alpine`, `postgres:16.6-bookworm`, and the app image `my-tutor-os-prod/app:<APP_TAG>` (`pull_policy: never`).

Named volumes (Docker prefixes them with the compose project name `my-tutor-os-prod`, so the full name is `my-tutor-os-prod_<volume>`):

| Volume | Mounted in | Holds | Copy at cutover |
|---|---|---|---|
| `caddy_data` | caddy `/data` | ACME account and certificates | Yes, so the existing certificate is reused |
| `caddy_config` | caddy `/config` | Caddy runtime config | Optional |
| `postgres_data` | postgres | Database | Yes, as a dump and restore, not a raw copy |
| `deeptutor_state` | api `/var/lib/tutor/home` | App home and agent state | Yes |
| `deletion_ledger` | api `/var/lib/tutor/ledger` | Deletion ledger (`deletion-ledger.jsonl`) | Yes, must not be lost |
| `staged_objects` | api `/var/lib/tutor/staged` | Staged objects (`staged-objects.jsonl`) | Yes, must not be lost |
| `assets` | api and assets-init `/var/lib/tutor/assets` | Local asset store (up to 200 MiB per user) | Yes, plus a final delta |

Networks: `edge` (172.28.10.0/24, Caddy fixed at 172.28.10.2, which the API trusts as proxy) and `core` (internal, for postgres). Keep the same subnet and the fixed Caddy address on the VPS, because `PLATFORM_TRUSTED_PROXY` is 172.28.10.2.

Published host ports: only 80 and 443, from `caddy`.

Compose file path relations: `compose.market.yaml` bind-mounts `./Caddyfile` and `../../landing`. So the VPS needs `/opt/mtos/monolith/deploy/` and `/opt/mtos/landing/`, mirroring the repo layout.

Hostnames: `PUBLIC_HOST` (API, desktop sign-in) and `LANDING_HOST` (apex and `www`). Both stay the same. The DNS change only moves the IP.

TLS: `CADDY_TLS` must be empty in production. `CADDY_TLS_DIRECTIVE` is `${CADDY_TLS:+tls internal}`, so any non-empty value turns on the local rehearsal CA.

---

## Phase 1: pre-flight

Goal: know what you are moving and make the DNS change possible on time.

Commands:

1. **[owner]** On the GCP host, read the state (no changes). Use the GCP deploy path, to be confirmed (expected `/opt/mtos`):
   ```sh
   cd <GCP_DEPLOY_DIR>/monolith/deploy
   docker compose -f compose.market.yaml ps
   docker volume ls --filter name=my-tutor-os-prod_
   docker run --rm -v my-tutor-os-prod_assets:/v alpine du -sh /v
   docker run --rm -v my-tutor-os-prod_postgres_data:/v alpine du -sh /v
   ```
2. **[owner]** Record the current TTL and the GCP IP for `PUBLIC_HOST` and `LANDING_HOST` (and `www`):
   ```sh
   dig +noall +answer <PUBLIC_HOST>
   dig +noall +answer <LANDING_HOST>
   ```
3. **[owner]** At least one day before the switch (D-1), lower the TTL of the `PUBLIC_HOST`, `LANDING_HOST` and `www` A records to 300 in the DNS zone.
4. **[owner]** Pick the VPS (Vietnam, Ubuntu 24.04, public IPv4). Record the disk size; it must hold the assets volume and the Postgres dump with about 2x headroom.

Check (one): `dig @<authoritative NS> +noall +answer <PUBLIC_HOST>` shows TTL 300 on D-1, and the GCP `docker volume ls` output lists the eight volumes above.

Rollback: set the TTL back to the old value in the DNS zone. Nothing else has changed.

---

## Phase 2: provision

Goal: a clean Ubuntu 24.04 host with Docker, a deploy user and the firewall.

Commands:

1. **[owner]** First login as root with the provider's SSH key:
   ```sh
   ssh root@<VPS_IP>
   adduser --disabled-password --gecos "" deploy
   usermod -aG sudo deploy
   mkdir -p /home/deploy/.ssh && cp /root/.ssh/authorized_keys /home/deploy/.ssh/
   chown -R deploy:deploy /home/deploy/.ssh
   ```
   Then disable root and password login in `/etc/ssh/sshd_config` and restart `ssh`. Test a new login as `deploy` before closing the root session.
2. Install Docker Engine and the compose plugin (as `deploy`, from Docker's apt repository):
   ```sh
   sudo apt-get update
   sudo apt-get install -y ca-certificates curl
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
   sudo usermod -aG docker deploy
   ```
   Log out and back in so the group applies.
3. Firewall (allow SSH before enabling):
   ```sh
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw --force enable
   ```
4. Create the deploy dir:
   ```sh
   sudo mkdir -p /opt/mtos && sudo chown deploy:deploy /opt/mtos
   ```

Check (one): `docker compose version` prints a v2 version, and `sudo ufw status` lists 22/OpenSSH, 80 and 443 as ALLOW.

Rollback: the VPS holds no data yet. Destroy the instance in the provider console. **[owner]**

---

## Phase 3: install

Goal: the four images and the compose tree are on the VPS, with a working `.env`. Nothing is started.

Commands:

1. **[owner]** On the PC (pwsh), build the app image with the existing build flow for the commit you intend to ship (the build command is not in the five files; open question). Then save all four images to one tar:
   ```powershell
   docker save -o D:\temp\opencode\mtos-images-<APP_TAG>.tar my-tutor-os-prod/app:<APP_TAG> caddy:2.10.2-alpine postgres:16.6-bookworm
   Get-FileHash -Algorithm SHA256 D:\temp\opencode\mtos-images-<APP_TAG>.tar
   ```
2. **[owner]** Copy the tar and the compose tree to the VPS. The tree comes from git at the same commit as the image:
   ```powershell
   scp D:\temp\opencode\mtos-images-<APP_TAG>.tar deploy@<VPS_IP>:/opt/mtos/
   git archive --format=tar <COMMIT> monolith/deploy landing | ssh deploy@<VPS_IP> "tar -x -C /opt/mtos"
   ```
3. On the VPS, verify the tar and load it:
   ```sh
   cd /opt/mtos
   sha256sum mtos-images-<APP_TAG>.tar
   docker load -i mtos-images-<APP_TAG>.tar
   ```
   Compare the sha256 with the PC value from step 1.
4. **[owner]** Create `/opt/mtos/monolith/deploy/.env`. Copy the GCP file over the network (do not paste it in chat or print it), then edit on the VPS:
   - `APP_TAG` equal to the loaded image tag.
   - `CADDY_TLS` unset or empty.
   - `PLATFORM_SIGNUP_CHALLENGE=off`; `PLATFORM_TURNSTILE_SECRET_KEY` empty.
   - Brevo values removed; `PLATFORM_SMTP_HOST`, `_PORT`, `_USERNAME`, `_PASSWORD`, `_FROM`, `_REPLY_TO` set to the Vietnamese provider (open question, provider not chosen).
   - `PLATFORM_AGENT_ENABLED` is fixed in compose; do not add it to `.env`.

   Then `chmod 600 /opt/mtos/monolith/deploy/.env`.

Check (one): `cd /opt/mtos/monolith/deploy && docker compose -f compose.market.yaml config -q` exits 0, which proves all required variables are set without printing any value.

Rollback: nothing is live. `rm -rf /opt/mtos/monolith /opt/mtos/landing /opt/mtos/*.tar` on the VPS and `docker image rm` the loaded images.

---

## Phase 4: data (staged copy, GCP still live)

Goal: a first copy of the data on the VPS, so the cutover only moves the delta.

Commands:

1. **[owner]** On the VPS, start only the data services. This creates the volumes under the project name:
   ```sh
   cd /opt/mtos/monolith/deploy
   docker compose -f compose.market.yaml up -d postgres
   ```
2. **[owner]** On GCP, take a Postgres dump from the live container (read only). Use the container's own `POSTGRES_USER` and `POSTGRES_DB`:
   ```sh
   mkdir -p /opt/mtos/backup
   docker compose -f compose.market.yaml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > /opt/mtos/backup/pre-switch.dump
   ```
3. **[owner]** Archive the volumes on GCP, read only, as tars in the backup dir:
   ```sh
   for v in caddy_data deeptutor_state deletion_ledger staged_objects assets; do
     docker run --rm -v my-tutor-os-prod_${v}:/src:ro -v /opt/mtos/backup:/dst alpine tar -C /src -czf /dst/${v}.tgz .
   done
   ```
4. **[owner]** Copy the backup dir to the VPS, then restore:
   ```sh
   # VPS
   cd /opt/mtos/monolith/deploy
   docker compose -f compose.market.yaml exec -T postgres sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < /opt/mtos/backup/pre-switch.dump
   for v in caddy_data deeptutor_state deletion_ledger staged_objects assets; do
     docker run --rm -v my-tutor-os-prod_${v}:/dst -v /opt/mtos/backup:/src alpine tar -C /dst -xzf /src/${v}.tgz
   done
   ```
   `assets-init` gives the assets to uid 10001 on the first `up`, so no chown is needed here.

Check (one): on both hosts run `docker compose -f compose.market.yaml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY relname"'`. The row counts must match between GCP and the VPS. `n_live_tup` is an estimate, so compare exact counts with `count(*)` if any table differs.

Rollback: on the VPS only, `docker compose -f compose.market.yaml down -v` removes the copied volumes. GCP is untouched, because every GCP step here was read only.

---

## Phase 5: switch (maintenance window)

Goal: stop writes on GCP, take the final delta, start the VPS, and point DNS at it.

Commands:

1. **[owner]** Announce the window to users of the desktop client.
2. **[owner]** On GCP, freeze writes. Stopping `api` is the simplest freeze, because nothing else writes to the database (`caddy` will return errors for the duration):
   ```sh
   cd <GCP_DEPLOY_DIR>/monolith/deploy
   docker compose -f compose.market.yaml stop api
   ```
3. **[owner]** Take the final Postgres dump and the volume tars again (repeat phase 4 steps 2 to 3, writing to `pre-switch-final.dump` and `*.tgz`). Copy to the VPS and restore (phase 4 step 4). The restore uses `--clean`, so it replaces the first copy.
4. **[owner]** On the VPS, start the full stack and wait for health:
   ```sh
   cd /opt/mtos/monolith/deploy
   docker compose -f compose.market.yaml up -d
   docker compose -f compose.market.yaml ps
   ```
   `api` must reach `healthy` (its `start_period` is 60s).
5. Before DNS moves, test the VPS directly. `--resolve` sends the name to the VPS without a DNS change:
   ```sh
   curl -sS --resolve <PUBLIC_HOST>:443:<VPS_IP> https://<PUBLIC_HOST>/
   curl -sS --resolve <PUBLIC_HOST>:443:<VPS_IP> https://<PUBLIC_HOST>/api/v1/health
   curl -s -o /dev/null -w "%{http_code}\n" --resolve <PUBLIC_HOST>:443:<VPS_IP> https://<PUBLIC_HOST>/api/foo
   ```
6. **[owner]** Change the A records of `PUBLIC_HOST`, `LANDING_HOST` and `www` to `<VPS_IP>`.

Check (one): `dig +short <PUBLIC_HOST>` returns `<VPS_IP>` from two public resolvers, and `curl -s -o /dev/null -w "%{http_code}\n" https://<PUBLIC_HOST>/api/v1/health` returns 200. (`/api/foo` must return 404, per the Caddyfile route policy.)

Rollback: **[owner]** set the A records back to `<GCP_IP>`. With TTL 300, clients follow within about 5 minutes. On GCP, `docker compose -f compose.market.yaml start api`. This rollback is only lossless if the VPS has accepted no writes. If it has, dump the VPS database and restore it on GCP before starting `api`, or the writes are lost.

---

## Phase 6: cut foreign recipients

Goal: stop sending personal data to services outside Vietnam, except Google sign-in, which stays with a disclosure. Within 7 days of the switch.

Commands:

1. **[owner]** Brevo. Confirm the VPS sends through the Vietnamese SMTP provider. Send one test message to the owner's address by triggering a sign-in e-mail from the desktop client. Then revoke the Brevo API key in the Brevo console and remove the Brevo values from the `.env` (keep a sealed copy until phase 8).
2. **[owner]** Turnstile. Set `PLATFORM_SIGNUP_MODE=invite_only` and `PLATFORM_SIGNUP_CHALLENGE=off`, with `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `PLATFORM_TURNSTILE_SECRET_KEY` both empty. The API accepts only `off` or `turnstile` for the challenge (`mytutoros/platform/app.py`), so `off` is the value that means no challenge. `monolith/deploy/scripts/deploy.sh` requires a challenge only for `open` sign-up. After `up -d` picks up the env, delete the Turnstile widget in the Cloudflare dashboard.
3. Google sign-in. Keep `PLATFORM_GOOGLE_CLIENT_ID` and `PLATFORM_GOOGLE_CLIENT_SECRET`. The OAuth redirect URIs depend on `PUBLIC_HOST`, which does not change, so no console change is needed unless the host changes. Add the disclosure in phase 7.
4. Images. Do not run `docker compose pull` on the VPS, so no image comes from a foreign registry.

Check (one): the test sign-in e-mail arrives from the Vietnamese provider, and `docker compose -f compose.market.yaml config | grep -i brevo` prints nothing.

Rollback: restore the sealed Brevo values into `.env` and `docker compose -f compose.market.yaml up -d api`. Only do this if the Vietnamese SMTP provider is failing.

---

## Phase 7: paperwork

Goal: the notices and records match what the stack now does. Runs from D to D+30.

Commands and actions:

1. **[owner]** Update the privacy notice: hosting in Vietnam; processors (Vietnamese SMTP provider; Google for sign-in, with the disclosure that Google processes sign-in data outside Vietnam; Let's Encrypt, which sees only hostnames). Remove Brevo and Turnstile.
2. **[owner]** Legal review of the Vietnamese personal data protection rules (Decree 13/2023/ND-CP is the expected basis; legal confirms which filings apply, including any transfer record for Google sign-in data).
3. **[owner]** Backups: confirm the backup destination is in Vietnam (`monolith/deploy/scripts/backup.sh`, not read; open question). Run one backup on the VPS and restore it into a scratch container to prove it.
4. Record the migration in the project's change record, not only in chat.

Check (one): the privacy notice URL returns 200 and lists the Vietnamese SMTP provider and the Google disclosure, and a VPS backup restores into a scratch Postgres container.

Rollback: revert the notice text. No infrastructure change.

---

## Phase 8: decommission GCP

Goal: remove the GCP host only after 30 days warm and a final, Vietnam-held backup.

Earliest date: switch day plus 30 days.

Commands:

1. **[owner]** Confirm the VPS has been healthy for 30 days and a backup restore passed (phase 7 step 3).
2. **[owner]** Take a final dump and volume tars from GCP to a Vietnam-held backup location (phase 4 steps 2 to 4 to the VPS backup store).
3. **[owner]** On GCP, stop and remove the stack, keeping volumes until the backup is confirmed:
   ```sh
   cd <GCP_DEPLOY_DIR>/monolith/deploy
   docker compose -f compose.market.yaml down
   ```
4. **[owner]** Delete the data volumes, then the VM. This is irreversible:
   ```sh
   docker volume rm my-tutor-os-prod_postgres_data my-tutor-os-prod_deeptutor_state my-tutor-os-prod_deletion_ledger my-tutor-os-prod_staged_objects my-tutor-os-prod_assets my-tutor-os-prod_caddy_data my-tutor-os-prod_caddy_config
   gcloud compute instances delete <GCP_INSTANCE> --zone us-central1-c
   ```
5. **[owner]** Delete the Brevo account and the sealed Brevo values. Delete any GCP service account keys left for this stack.

Check (one): `gcloud compute instances list` no longer lists `<GCP_INSTANCE>`, and `dig +short <PUBLIC_HOST>` still returns `<VPS_IP>`.

Rollback: none after step 4. That is why the Vietnam-held backup in step 2 must be confirmed first.

---

## 9. Open questions

1. **Script paths corrected.** The earlier pass looked for `monolith/deploy/up.sh`, `backup.sh` and `deploy.sh`, which returned "File not found". There is no `up.sh`. The real scripts are `monolith/deploy/scripts/deploy.sh`, `monolith/deploy/scripts/backup.sh` and `monolith/deploy/scripts/install-watchdog.sh`, and the references above now use those paths. The backup and deploy steps still need checking against those scripts.
2. **App image build.** Which command builds `my-tutor-os-prod/app:<APP_TAG>` on the PC, and what is the tag scheme? Not in the five files.
3. **GCP deploy path and volume prefix.** Confirm the GCP deploy path and that the volumes are named `my-tutor-os-prod_<volume>`.
4. **Redis.** Removed from this stack: sessions live in PostgreSQL and rate limits in `platform_rate_limits`, so there is nothing to copy at cutover.
5. **Vietnamese SMTP provider.** Which provider, which sending domain, and SPF, DKIM and DMARC records. The provider is needed before phase 3 step 4.
6. **Turnstile in the CSP: not a finding.** The Caddyfile CSP still names `challenges.cloudflare.com`. A CSP string only permits an origin; it does not contact it, and with the widget keyed off nothing loads from it. `monolith/deploy/scripts/deploy.sh` requires a challenge only for `open` sign-up, and the cloud runs `invite_only`, so Turnstile does not have to stay for the deploy to pass. `_archive/deploy/vn/verify-no-foreign.sh` checks the effective settings (sign-up mode, challenge and both Turnstile keys), not the CSP text. Removing the origin from the CSP is optional cleanup, and `monolith/deploy/scripts/smoke-check.sh` must then match it.
7. **Maintenance mode.** Would `PLATFORM_MAINTENANCE: "true"` give a cleaner read-only freeze than stopping `api` in phase 5? Its behavior is not confirmed from the five files.
8. **Backups.** Destination, schedule and retention in Vietnam, from `monolith/deploy/scripts/backup.sh`.
9. **VPS size.** The compose file is trimmed for a 1 GB host. Confirm whether the VPS can run the same profile or whether limits should change (not in scope here).
10. **Legal.** Filings under the Vietnamese personal data rules and the exact Google disclosure wording.
11. **Marketplace.** Which release of the marketplace is the later phase, and what gate turns it on.
