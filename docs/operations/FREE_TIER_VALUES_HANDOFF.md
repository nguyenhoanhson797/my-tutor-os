# Values to send back, and what to do when the ARM shape is unavailable

Two things while the owner is in the Oracle and Brevo consoles.

## 1. What to send, and what never to send

Send these. None of them is a secret.

| Value | Example shape | Env var it feeds | Notes |
| --- | --- | --- | --- |
| Oracle public IPv4 | `203.0.113.10` | `PUBLIC_HOST` (as `<ip>.sslip.io`) or the DNS A record | Reserve the IP in Oracle first, so a rebuild keeps it. |
| Oracle SSH login | `ubuntu` | none | The default account on Oracle's Ubuntu image. |
| Key path on the owner's laptop | `~/.ssh/tutor` | none | The **path only**. Never the key file or its contents. |
| Hostname chosen | `203.0.113.10.sslip.io` or `learn.example.org` | `PUBLIC_HOST` | Hostname only: no scheme, no slash. |
| Brevo SMTP host | `smtp-relay.brevo.com` | `PLATFORM_SMTP_HOST` | |
| Brevo port | `587` | `PLATFORM_SMTP_PORT` | 587 + STARTTLS. 465 does not work with this adapter. |
| Brevo SMTP login | account email or SMTP login | `PLATFORM_SMTP_USERNAME` | |
| Verified sender address | `no-reply@example.org` | `PLATFORM_SMTP_FROM` | The domain must show verified SPF and DKIM in Brevo, or mail lands in spam. |
| Brevo domain status | `SPF + DKIM verified` | none | Says whether real mail will land. |

**Keep these off the wire.** Type them on the server only, into
`/opt/my-tutor-os/monolith/deploy/.env`:

| Value | Env var | Why |
| --- | --- | --- |
| Brevo SMTP key | `PLATFORM_SMTP_PASSWORD` | It can send mail as the domain. Say "SMTP key set", not the key. |
| GitHub fine-grained token | inside `--repo-url` only | Read access to a private repository. It is kept in `/opt/my-tutor-os/.git/config` on the server, so revoke or rotate it after go-live. |
| Turnstile secret key | `PLATFORM_TURNSTILE_SECRET_KEY` | Server-side challenge verification. |
| Google client secret | `PLATFORM_GOOGLE_CLIENT_SECRET` | |
| B2 application key | `rclone config` on the server | Never in `.env` or the repo. |
| age private key | nothing | Stays on the owner's laptop, offline. Only `age1...` goes in `BACKUP_AGE_RECIPIENT`. |

Copy-paste template for the reply:

```text
Oracle
  public IPv4:
  login: ubuntu
  key on my laptop: ~/.ssh/tutor
  hostname:
  reserved public IP: yes/no

Brevo
  host: smtp-relay.brevo.com
  port: 587
  login:
  sender:
  SMTP key: set on the server (not sending)
  domain DNS: verified / not verified
```

The variable-by-variable reference is `docs/operations/ENV_VARIABLES.md`; the
click order is `docs/operations/FREE_TIER_GO_LIVE_CLICKS.md`.

## 2. "Out of host capacity" on Ampere A1

That message means the selected availability domain has no free A1 capacity right
now. It is normal, and it changes hour by hour.

Do this, in order:

1. **Switch availability domain.** On the create screen, choose AD-2 or AD-3
   instead of AD-1. Capacity differs per AD and the instance is identical.
2. **Check the shape selection.** Create the instance from Compute → Instances →
   Create instance, not from the "Always Free" shortcut, and pick Ampere A1 Flex
   with 2 OCPU / 12 GB. The shortcut can pin a shape that is out of capacity.
3. **Retry at a slower cadence.** Every 10-15 minutes for up to about two hours,
   evenings and weekends included; free capacity is released constantly. Close
   the failed attempt before retrying.
4. **Reserve the public IP** once the instance exists (Networking → Reserved
   public IPs → Create, then assign). It is free while attached and keeps the
   address, and therefore `PUBLIC_HOST`, stable across a rebuild.
5. **After about two hours of failures, upgrade the tenancy to Pay As You Go.**
   The Always Free A1 allowance stays $0; paid accounts get capacity priority and
   are not reclaimed when idle. Set a budget alert at a low number the same hour.
   This is the step that clears most "out of capacity" cases.
6. **If it still fails, deploy on a paid VM instead.** The stack needs about
   8 GB: ClamAV alone reserves 4 GB and the Next.js build needs room. A 1 OCPU /
   6 GB free instance is inside the allowance but will likely OOM during the
   build, so it is not a shortcut. A 16 GB x86 VM (Hetzner CX42 or similar) runs
   the same `bootstrap.sh` and `deploy.sh`: both arches are supported, and the
   only difference is `arm64` vs `amd64` in the image pull.

Do not create several free instances hoping one fits: the 4 OCPU / 24 GB
allowance is shared across the tenancy, and several half-built hosts help nobody.

### If the IP changes anyway

A new public IP changes three things, all configured in earlier steps:

- `PUBLIC_HOST` in `.env` (and, with `sslip.io`, the hostname itself),
- the Turnstile hostname (Cloudflare console),
- the Google authorized redirect URI (`https://<PUBLIC_HOST>/api/v1/auth/google/callback`).

The first two take a minute; Google takes a few. That is why the reserved IP is
step 4 and not an afterthought.
