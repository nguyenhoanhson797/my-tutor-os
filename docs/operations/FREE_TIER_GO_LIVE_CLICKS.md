# Free-tier go-live: owner clicks, in order

Five hours, one person, no terminal knowledge assumed. Every value below goes into
`monolith/deploy/.env` on the server and is **typed there**, never pasted into chat.
The variable name is printed next to each step so you can fill the file once.

Two prerequisites you can do while reading:

- A private SSH key on your laptop, e.g. `ssh-keygen -t ed25519 -f ~/.ssh/tutor -C owner`.
  Its `.pub` is what Oracle asks for in step 1.
- The repository is **private**, so the VM needs a read credential. Create a
  **fine-grained GitHub token**: Settings → Developer settings → Fine-grained
  tokens → Generate new token → Repository access: *Only select repositories* →
  `my-tutor-os` → Permissions → Repository contents: **Read-only**. It is used
  once, in step 8.

`v0.1.0` is tagged and pushed (`ad97df0`), so step 8 has a tag to deploy. For a
later release, create one the same way from the commit you mean to ship:

```bash
git tag -a v0.1.1 -m "second free-tier deploy" origin/main
git push origin v0.1.1
```

What to send back (and what never to send) is
`docs/operations/FREE_TIER_VALUES_HANDOFF.md`.

## 1. Oracle Cloud VM

1. Sign up at cloud.oracle.com. Choose a home region near you; the free Ampere A1
   capacity is per region.
2. Menu → Compute → Instances → **Create instance**.
3. Image: **Ubuntu 24.04**. Shape: **Ampere A1 Flex**, 2 OCPU, 12 GB. That fits
   the Always Free allowance (4 OCPU / 24 GB total). If creation fails with
   "out of host capacity", try the other availability domains, or upgrade the
   tenancy to Pay As You Go: the A1 allowance stays free.
4. In *Add SSH keys*, paste your `~/.ssh/tutor.pub`. Leave "Assign a public IPv4
   address" ticked.
5. Create, then wait for the instance to show a public IP. Copy that IP.
6. Networking → Virtual Cloud Networks → your VCN → Security Lists → Default
   Security List → **Add Ingress Rules**:
   - `0.0.0.0/0` TCP **80** and **443**
   - **22** from *your own IP only* (`x.x.x.x/32`). ufw inside the VM cannot fix a
     cloud rule that lets the world in.

You should now be able to run `ssh -i ~/.ssh/tutor ubuntu@<public-ip>`.

Feeds: nothing yet (the IP feeds step 2).

## 2. Hostname

Free option, no clicks: `PUBLIC_HOST=<public-ip>.sslip.io` (sslip.io resolves it to
the IP). Example shape: `203.0.113.10.sslip.io`.

Better option, one purchase: register a cheap domain, add an **A record** pointing
at the IP (DNS-only if Cloudflare). Mail deliverability in step 3 depends on a
domain you control, so this is the one place where spending $10 saves a day.

Feeds: `PUBLIC_HOST` (hostname only, no `https://`, no trailing slash).

Check before moving on: `dig +short <PUBLIC_HOST>` prints the VM IP.

## 3. Brevo (email: verification, password reset, invites)

1. Sign up at brevo.com.
2. **Senders, Domains & IPs → Domains → Add a domain**. Enter the domain from
   step 2. Brevo shows two or three DNS records (SPF, DKIM, sometimes DMARC) —
   add them at your registrar and click **Verify**. With `sslip.io` only, skip
   this and instead verify a single sender address (deliverability will be poor).
3. **SMTP & API → SMTP** tab. Copy the server, port, login and **SMTP key**.

Feeds, in `.env`:

| Value | Variable |
| --- | --- |
| SMTP server (`smtp-relay.brevo.com`) | `PLATFORM_SMTP_HOST` |
| Port `587` | `PLATFORM_SMTP_PORT` (already `587`) |
| SMTP login | `PLATFORM_SMTP_USERNAME` |
| SMTP key | `PLATFORM_SMTP_PASSWORD` |
| A verified sender address | `PLATFORM_SMTP_FROM` |

Port 587 with STARTTLS only; 465 will not work.

## 4. Cloudflare Turnstile (sign-up challenge)

1. Cloudflare dashboard → **Turnstile** → **Add site**.
2. Site name whatever you like; **Hostnames**: exactly the `PUBLIC_HOST` from
   step 2, no scheme. Widget mode: Managed.
3. Copy the **Site Key** and the **Secret Key**.

Feeds: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (site key) and
`PLATFORM_TURNSTILE_SECRET_KEY` (secret key). The site key is baked into the web
build, so set it before step 8, not after.

## 5. Google sign-in (optional; email/password works without it)

1. console.cloud.google.com → create a project.
2. **APIs & Services → OAuth consent screen**: User type **External**, publish
   status **Testing**, add your own Google account under **Test users**.
   Authorized domain: `sslip.io`, or your domain.
3. **Credentials → Create credentials → OAuth client ID → Web application**.
4. **Authorized redirect URIs**, exactly:

```
https://<PUBLIC_HOST>/api/v1/auth/google/callback
```

5. Copy the client ID and client secret.

Feeds: `PLATFORM_GOOGLE_CLIENT_ID`, `PLATFORM_GOOGLE_CLIENT_SECRET`.

## 6. Backblaze B2 (off-server backups)

1. Sign up at backblaze.com → **B2 Cloud Storage** → **Buckets** → **Create
   Bucket**. Name e.g. `tutor-backups`, **Private**.
2. **Application Keys → Add a New Application Key**, access limited to that
   bucket, read and write. Copy the key ID and application key.
3. On the server, as the `deploy` user, after step 8's first run:

```bash
sudo -u deploy rclone config
# n) new remote → name: b2 → storage: b2 → account/key: the values from 2.
#   Leave the rest empty; "Edit advanced config" = no.
```

4. Feeds: `BACKUP_RCLONE_REMOTE` = `b2:tutor-backups` (remote name, colon, optional
   path). The keys stay in `~deploy/.config/rclone/`, not in `.env`.

## 7. age key (backup encryption)

On **your laptop**, never on the server:

```bash
age-keygen -o tutor-age.txt     # prints "Public key: age1..."
```

Keep `tutor-age.txt` offline (password manager + a copy you can find). Feeds:
`BACKUP_AGE_RECIPIENT=age1...` — the public key only.

## 8. One-command deploy

Copy the bootstrap script to the VM and run the host setup. It stops before
deploying so you can fill the file once:

```bash
scp -i ~/.ssh/tutor monolith/deploy/free-tier-bootstrap/bootstrap.sh ubuntu@<host>:~/
ssh -i ~/.ssh/tutor ubuntu@<host>
sudo ~/bootstrap.sh --tag v0.1.0 --skip-deploy \
  --ssh-key ~/.ssh/authorized_keys \
  --repo-url https://nguyenhoanhson797:<GITHUB_TOKEN>@github.com/nguyenhoanhson797/my-tutor-os.git
```

Then edit the file **on the server**, as the `deploy` user:

```bash
sudo -u deploy nano /opt/my-tutor-os/monolith/deploy/.env
```

Set only these, from steps 2-7: `PUBLIC_HOST`, `PLATFORM_SMTP_*`,
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `PLATFORM_TURNSTILE_SECRET_KEY`,
`PLATFORM_GOOGLE_CLIENT_ID`, `PLATFORM_GOOGLE_CLIENT_SECRET`,
`BACKUP_AGE_RECIPIENT`, `BACKUP_RCLONE_REMOTE`. Leave `APP_TAG` empty and
`PLATFORM_PROFILE=free` as it is.

Then the deploy, one command:

```bash
sudo ~/bootstrap.sh --tag v0.1.0
```

It exits **3** and names the keys still missing; fix those and run it again. Any
other exit is a failed step with its reason, and a re-run is safe.

## 9. Ten minutes after it finishes

1. Open `https://<PUBLIC_HOST>/signup` with DevTools → Console: no CSP errors,
   Turnstile renders. Then sign up with a real address and confirm the mail
   arrives (not in spam). Full list: `docs/operations/CSP_SMOKE.md`.
2. `sudo -u deploy /opt/my-tutor-os/monolith/deploy/scripts/backup.sh`, then
   `sudo -u deploy rclone lsd b2:tutor-backups` shows today's set. It stops the
   writers for a few minutes while it dumps; do it now, not at peak.
3. Tell the first testers. The URL, nothing else.
