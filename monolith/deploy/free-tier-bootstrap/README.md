# Free-tier bootstrap: fresh Ubuntu 24.04 ARM VM to a running stack

One script and one pass of owner values. Written for Oracle Cloud Always Free
Ampere A1 (2 OCPU, 12 GB, Ubuntu 24.04, arm64); the same steps work on amd64.
Companion docs: `docs/operations/GO_LIVE_CHECKLIST.md` (who does what),
`docs/operations/ENV_VARIABLES.md` (every value with its source),
`docs/operations/CSP_SMOKE.md` (browser pass after the deploy).

The script automates runbook sections 3.1-3.7 and 5.1, then runs 6. It does not
create accounts and does not touch provider consoles. Nothing it does needs a
secret in the repository.

## What it does

| # | Step | Result |
| --- | --- | --- |
| 1 | Operator account `deploy` | sudo + docker groups, NOPASSWD sudo rule (key-only login means no Unix password), `~/.ssh` mode 700 |
| 2 | SSH | your public key in `authorized_keys`; key-only login via `/etc/ssh/sshd_config.d/10-tutor-hardening.conf`, validated with `sshd -t` before reload |
| 3 | Packages | `ca-certificates curl git gnupg ufw openssl age rclone unattended-upgrades`, security upgrades on |
| 4 | Swap | 2 GB `/swapfile` in `/etc/fstab`, `vm.swappiness=10` |
| 5 | Firewall | ufw deny incoming, allow 22/80/443, enabled |
| 6 | Docker | Engine + Compose plugin from Docker's apt repository, signing key pinned to fingerprint `9DC8 5822 9FC7 DD38 854A E2D8 8D81 803C 0EBF CD88`; refuses Compose older than 2.20 (deploy.sh needs `up --wait`) |
| 7 | Checkout | clone at `/opt/my-tutor-os`, detached at the release tag |
| 8 | Env | `.env` from `.env.example`, mode 600, `generate-secrets.sh` run as `deploy` |
| 9 | Deploy | `deploy.sh <tag>`, then `smoke-check.sh https://<PUBLIC_HOST>` |

Every step checks first: existing user, existing key, active swap, enabled
firewall, installed Docker, existing clone, existing `.env`. Re-running is
safe and is the expected way to finish after filling owner values.

It never prints a value from `.env`. `generate-secrets.sh` reports key names and
counts; the script's own pre-check reports missing key names only.

## Before you run it

1. The VM exists and you can log in over SSH with the key from the console.
2. The provider firewall (VCN security list / NSG) allows inbound 22, 80, 443,
   with 22 restricted to your own address. ufw inside the VM cannot fix an open
   cloud rule, and it cannot compensate for one either.
3. `PUBLIC_HOST` resolves to this VM. `sslip.io` shorthand: `<public-ip>.sslip.io`.
4. A release tag exists on the remote; `git tag --list | tail -5` shows it.
5. The owner values are ready, or you accept stopping at exit code 3 to fill them.

Sections 2 and 3 of `GO_LIVE_CHECKLIST.md` list the account work (SMTP, Google
OAuth, Turnstile, backup bucket). Do that first; the script stops rather than
deploy a stack with placeholders.

## Run

Copy the script to the VM (it is one file), then run it with sudo:

```bash
# <login-user> is the account the cloud image gave you: ubuntu on Ubuntu images,
# opc on Oracle Linux images. The `deploy` account does not exist yet.
scp -i <key> monolith/deploy/free-tier-bootstrap/bootstrap.sh <login-user>@<host>:~/
ssh -i <key> <login-user>@<host>
sudo ~/bootstrap.sh \
  --tag v0.1.0 \
  --ssh-key ~/.ssh/authorized_keys \
  --repo-url https://github.com/<owner>/my-tutor-os.git
```

`--ssh-key` accepts a `.pub` file or the key line itself. Without it, and with
no key already in `authorized_keys`, SSH hardening is skipped so the run cannot
lock you out; re-run with the key.

`--tag` defaults to the newest tag in the clone. `--dry-run` prints the plan and
changes nothing. `--skip-deploy` stops after `.env` is generated, which is the
usual first pass on a brand-new host.

`--repo-url` may be an HTTPS URL with a token. The script prints the userinfo as
`***@` and sets `GIT_TERMINAL_PROMPT=0`, so a missing credential fails instead of
hanging. Prefer an SSH deploy key anyway: git can repeat the remote in its own
error output, and a token in a URL is easy to leak.

First pass, typical:

```bash
sudo ~/bootstrap.sh --tag v0.1.0 --ssh-key ~/.ssh/authorized_keys \
  --repo-url https://github.com/<owner>/my-tutor-os.git --skip-deploy
# edit /opt/my-tutor-os/monolith/deploy/.env as user deploy:
#   PUBLIC_HOST, PLATFORM_SMTP_*, PLATFORM_TURNSTILE_SECRET_KEY,
#   NEXT_PUBLIC_TURNSTILE_SITE_KEY, PLATFORM_GOOGLE_CLIENT_ID/SECRET,
#   BACKUP_AGE_RECIPIENT, BACKUP_RCLONE_REMOTE
sudo ~/bootstrap.sh --tag v0.1.0          # re-run: skips what exists, deploys
```

The script exits 3 and names the missing keys if a placeholder remains, before
`deploy.sh` is called. Exit 1 is an error; the message says which step failed.

## After it finishes

1. `docs/operations/CSP_SMOKE.md`: browser pass on `/learn`, sign-up, Google
   sign-in and a course page, console open. This is the only check the script
   cannot do; it needs eyes.
2. Sign up with a real address and confirm the verification mail arrives (not in
   spam). Without mail, nobody can verify or accept an invite.
3. `rclone config` as `deploy`, then one `deploy/scripts/backup.sh` and
   `rclone check`, then the restore rehearsal (`GO_LIVE_CHECKLIST.md` section 5).
4. Health and logs:

```bash
cd /opt/my-tutor-os/monolith/deploy
docker compose -f compose.prod.yaml ps
docker compose -f compose.prod.yaml logs --tail 100 api worker
df -h /
```

## Notes and limits

- `deploy` has no Unix password (key-only SSH) and a `NOPASSWD:ALL` sudo rule
  (`/etc/sudoers.d/90-tutor-deploy`), because a locked password would leave sudo
  unusable. That rule stays by review: the account is already root-equivalent
  through the docker group, so removing the password from sudo would only move the
  prompt, not the power. Add only people you would trust with root on this host.
- Docker publishes container ports past ufw. `compose.prod.yaml` publishes only
  Caddy's 80 and 443; do not add host ports to other services.
- The first arm64 build is slow (ClamAV plus Next.js). 2 GB swap is there so a
  tight-RAM build fails as a clean error rather than an OOM kill.
- The script does not configure alerts, rclone, backups or the restore
  rehearsal: those need owner accounts. `GO_LIVE_CHECKLIST.md` sections 4-6.
- Rollback is `deploy.sh <previous-tag>` from the same checkout. Migrations run
  forward only; if the previous release cannot run on the migrated schema,
  restore a backup instead.
