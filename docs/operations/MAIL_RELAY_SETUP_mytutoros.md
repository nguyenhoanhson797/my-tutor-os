# Mail relay setup: mytutoros.com (owner checklist + live state)

One page, in click order, for the mail relay reviewed in
[PR #131](https://github.com/nguyenhoanhson797/my-tutor-os/pull/131). The relay
is a small HTTPS service that turns three fixed identity mails into Brevo
messages, so no mail credential ever ships in the installer.

## Live state (verified 2026-12-20, item 533)

Production mail does **not** go through the relay. It sends **direct SMTP** from
the API container on the GCP host `mtos-marketplace` (`34.59.101.37`, the
`/opt/mtos` market profile):

| Setting | Live value |
| --- | --- |
| `PLATFORM_SMTP_HOST` | `smtp-relay.brevo.com` |
| `PLATFORM_SMTP_PORT` | `587` (STARTTLS; the adapter never sends plaintext) |
| `PLATFORM_SMTP_FROM` | `support@mytutoros.com` |
| `PLATFORM_SMTP_REPLY_TO` | empty, so replies go to `From` (`support@`) |
| Credentials | installed in `/opt/mtos/.env`; never printed, never in this page |
| `PLATFORM_MAIL_RELAY_URL` | empty |

- No relay container is deployed (`monolith/relay` is not running on that host),
  so sections 3-6 below are still an unexecuted design record.
- SMTP authentication was proven from the host and from inside the API container
  on 2026-12-20 (`EHLO`, `STARTTLS`, `AUTH` all accepted).
- One test message was sent through the product's own `SmtpMailSender`
  (`mytutoros/platform/identity/email.py`) at 2026-12-20 14:12:00Z, `From:
  support@mytutoros.com`, and Brevo accepted it for delivery (`SEND_OK`, no
  refused recipients). Delivery to the destination inbox was reported back by
  the owner; this page does not restate per-message `Authentication-Results`,
  which are read on the received copy instead.
- DNS for `mytutoros.com` is live (read from public DNS on 2026-12-20):
  - ownership `TXT` at `@`: `brevo-code:…`
  - SPF, a single record:
    `v=spf1 include:_spf.mx.cloudflare.net include:spf.brevo.com ~all`
  - DKIM `brevo1._domainkey` / `brevo2._domainkey`: CNAMEs to
    `b1|b2.mytutoros-com.dkim.brevo.com` with published RSA keys
  - DMARC: `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` — **monitor only,
    no enforcement**
  - MX: `route1|route2|route3.mx.cloudflare.net` (Cloudflare Email Routing), so
    inbound `support@` reaches the owner's monitored mailbox, not Brevo
- Not claimed here: Brevo's own "verified sender" state for `support@` is
  confirmed in the Brevo UI by the owner, not by DNS or this page.

Open, small items: whether `support@` is truly monitored (it is the reply
address while `PLATFORM_SMTP_REPLY_TO` is empty), and raising DMARC past `p=none`
after a clean report period.

Sections 1-6 keep the relay design as written; the paragraph above is the live
truth where they disagree.

Contract, request shape, limits and revocation: `docs/operations/MAIL_RELAY.md`
and `monolith/relay/README.md`, which land with PR #131. This page does not
repeat them.

---

## 1. Names to reserve

**Historical (relay design).** The live deployment uses `support@mytutoros.com`
as the sender and has no `relay.` record; see "Live state" above. The table below
records what the relay path would need.

| Name | Purpose | Created when |
| --- | --- | --- |
| `relay.mytutoros.com` | relay HTTPS endpoint (Caddy + container) | step 3, `A`/`AAAA` once the VPS has addresses |
| `no-reply@mytutoros.com` | `From:` on all three templates | step 2, verified sender in Brevo |
| `app.mytutoros.com` | main app stack, later, separate VM | reserved, no records yet |
| `marketplace.mytutoros.com` | marketplace, later | reserved, no records yet |
| `api.mytutoros.com` | API, later | reserved, no records yet |

No DNS record is created for `app.`, `marketplace.` or `api.` in this page.

**Why `no-reply@` in the relay design:** the relay renders three fixed templates
and the only variable is an opaque token, so there is nothing to reply to. A
reply goes nowhere on purpose, which keeps an unread inbox out of the support
path.

**What shipped instead:** `support@mytutoros.com` is the sender on direct SMTP,
with a monitored inbound path, because support replies are wanted. `no-reply@`
is not in use.

DMARC reports need a mailbox that is actually read; the live record points
`rua=` at Brevo's aggregate-report mailbox.

---

## 2. Brevo: account and domain authentication

**Live (2026-12-20):** the Brevo account exists, `mytutoros.com` is authenticated
on it, and the records below are published. What follows is kept as the
click-order record, with the live values named where they are known.

1. Create a Brevo account. Free is enough at this volume (300 mails/day; the
   relay's global daily default is 250). Confirm the plan on the page.
2. Add `mytutoros.com` under *Domains* and open the authentication wizard
   ("verify on the page": labels move, the domain list is the anchor).
3. Copy each record Brevo shows into the DNS zone for `mytutoros.com` (OVH if
   the domain's nameservers are there, otherwise the registrar's DNS). Values
   move from the Brevo page into the DNS form only: never into a chat, never
   into a commit, never into a screenshot.
4. Return to Brevo and click **Verify** once the records resolve (step 3 has
   the lookup command).

| Purpose | Type | Name | Value |
| --- | --- | --- | --- |
| DKIM 1 | CNAME | `brevo1._domainkey` (live name) | `b1.mytutoros-com.dkim.brevo.com` |
| DKIM 2 | CNAME | `brevo2._domainkey` (live name) | `b2.mytutoros-com.dkim.brevo.com` |
| Ownership | TXT | `@` | `brevo-code:…` (live value redacted here) |
| SPF | TXT | `@` | `v=spf1 include:_spf.mx.cloudflare.net include:spf.brevo.com ~all` (live) |
| DMARC | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` (live; monitor only) |

Things that bite in practice:

- The two DKIM CNAMEs are the current flow; older accounts show one DKIM TXT
  instead. Use what Brevo shows, never both.
- Exactly **one** SPF TXT may exist at the root. If one is already published,
  merge Brevo's include into it; two `v=spf1` records make SPF fail. Brevo's
  wizard may ask for no SPF record at all, because on shared IPs DKIM is what
  makes DMARC pass. Do not add an include it does not ask for.
- One DMARC record per name: edit an existing one, never add a second.
- If the DNS provider proxies CNAMEs (Cloudflare), set the DKIM CNAMEs to DNS
  only.
- Enter names in short form. A doubled zone name
  (`mail._domainkey.mytutoros.com.mytutoros.com`) is the usual silent failure.
- DMARC starts at `p=none` and stays there for about a week of clean reports.
  Move to `p=quarantine` only after that, and `p=reject` later still. The live
  record is still at `p=none`.

5. Verify the sender: the live sender is `support@mytutoros.com`, added as a
   sender in Brevo with its confirmation link clicked. `no-reply@` from the
   relay design is not used. Sender verification is confirmed in the Brevo UI by
   the owner, not by DNS.
6. Create an SMTP key under *SMTP & API -> SMTP* ("verify on the page"). The
   key is shown once. The live deployment stores it in `/opt/mtos/.env` as
   `PLATFORM_SMTP_USERNAME` / `PLATFORM_SMTP_PASSWORD`; the relay path would use
   `RELAY_BREVO_LOGIN` / `RELAY_BREVO_KEY` with `RELAY_BREVO_FROM` set to the
   sender.

---

## 3. OVHcloud: one small VPS for the relay only

1. Order the smallest VPS (VPS-1 class). **Verify the price on the page**; none
   is quoted here.
2. Region: for users mainly in Vietnam, the Singapore/APAC region is the
   closest sensible choice **if OVHcloud lists one for that range**. Confirm the
   region list and the final price at checkout ("verify on the page").
3. Image: Ubuntu 26.04 LTS is the current LTS as of this page; 24.04 LTS is
   also fine. Pick the newest LTS in OVHcloud's list ("verify on the page").
4. Access: add an SSH public key at order time, key-only, no password login.
   Keep the OVHcloud console/rescue mode as the way back in.
5. DNS, once the VPS shows its addresses (TTL: leave the zone default):

| Type | Name | Value |
| --- | --- | --- |
| A | `relay` | the VPS IPv4 |
| AAAA | `relay` | the VPS IPv6 |

6. Check propagation before moving on:

```sh
dig +short relay.mytutoros.com A
dig +short relay.mytutoros.com AAAA
nslookup relay.mytutoros.com 1.1.1.1   # no dig? this works on Windows/macOS
```

Run it from any machine with `dig` (or from the VPS after 4.1). Both must
answer with the VPS addresses. Minutes to a few hours; do not start step 4
until they do.

---

## 4. Server setup

Run on the VPS as root (or a sudo user). Replace `<owner-ip>`.

### 4.1 Firewall and SSH

```sh
apt-get update && apt-get upgrade -y
apt-get install -y ufw
ufw default deny incoming
ufw default allow outgoing
ufw allow from <owner-ip> to any port 22 proto tcp   # SSH, own address only
ufw allow 80/tcp                                     # Caddy HTTP-01 challenge
ufw allow 443/tcp                                    # HTTPS
ufw enable && ufw status verbose
```

If the connection has no stable address, allow 22 from anywhere and rely on
key-only auth. IPv6 is covered when `IPV6=yes` in `/etc/default/ufw` (default).
Docker bypasses UFW for published ports, so the container is published on
loopback only (4.5).

Key-only SSH, with the current session left open while testing:

```sh
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' \
  > /etc/ssh/sshd_config.d/99-key-only.conf
systemctl reload ssh
```

### 4.2 Docker Engine

From Docker's official apt repo (authoritative steps:
<https://docs.docker.com/engine/install/ubuntu/>, "verify on the page"):

```sh
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin
```

### 4.3 Build the relay image

```sh
git clone https://github.com/nguyenhoanhson797/my-tutor-os.git
cd my-tutor-os
git checkout main && git pull        # relay code arrives with PR #131
docker build -t mytutoros-mail-relay monolith/relay
```

PR #131 has since merged, so the relay code is on `main` and this step works as
written. The relay is still not deployed anywhere (see "Live state").

The image listens on **8080**, one uvicorn worker, as uid 10001 (from the
Dockerfile). One worker is deliberate: nonces and counters are in memory.

### 4.4 State volume and env file

```sh
install -d -o 10001 -g 10001 -m 0700 /srv/relay/state
install -d -m 0755 /etc/mytutoros
install -m 0600 /dev/null /etc/mytutoros/relay.env
```

Fill `/etc/mytutoros/relay.env` with `NAME=value` lines, no quotes. The file is
root-only (`0600`) and never goes into git. Names only below; full defaults are
in PR #131's env table.

| Name | What it is | Value / how to get it |
| --- | --- | --- |
| `RELAY_PROVIDER` | `brevo` for real mail; `fake` for the first wiring test | literal |
| `RELAY_BREVO_LOGIN` | Brevo SMTP login | copy from Brevo (step 2.6) |
| `RELAY_BREVO_KEY` | Brevo SMTP key | copy from Brevo; never typed into a chat |
| `RELAY_BREVO_FROM` | sender on every template | `no-reply@mytutoros.com` |
| `RELAY_STATE_PATH` | registry file, must be on the volume | `/state/registry.json` |
| `RELAY_REGISTRY_KEY` | derives the sealing key for stored secrets | `openssl rand -hex 32`, or `python3 -c "import secrets; print(secrets.token_hex(32))"` |
| `RELAY_LOG_SALT` | keeps log hashes stable across restarts | `openssl rand -hex 16` |
| `RELAY_TRUST_PROXY` | take the client address from the proxy hop | `true` |
| `RELAY_GLOBAL_HOURLY` / `RELAY_GLOBAL_DAILY` | relay-wide caps | defaults 100 / 250; keep the daily under Brevo Free's 300 |
| `RELAY_REGISTRY_MAX_INSTALLS` | hard cap on registered installs | default 1000 |

Why `RELAY_TRUST_PROXY=true` here: Caddy is the only ingress (the container
publishes on loopback only, 4.5) and it appends the client address to
`X-Forwarded-For`. The relay uses the **last** hop, so per-IP limits see the
real client and not Caddy. If the bind ever changes to `0.0.0.0`, set it
`false`.

Keep `RELAY_REGISTRY_KEY` and `RELAY_LOG_SALT` in the password manager: the
backup in 4.7 is useless without the key.

### 4.5 Run the container

```sh
docker run -d --name mytutoros-mail-relay --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  --env-file /etc/mytutoros/relay.env \
  -v /srv/relay/state:/state \
  mytutoros-mail-relay
```

`127.0.0.1:8080:8080` keeps 8080 off the internet; Caddy is the only way in.
Changing the env file needs a **recreated** container (`docker rm -f` then the
same `docker run`); `docker restart` keeps the old environment.

### 4.6 Caddy in front, automatic HTTPS

Install Caddy from its official apt repo ("verify on the page":
<https://caddyserver.com/docs/install>), then `/etc/caddy/Caddyfile`:

```caddyfile
relay.mytutoros.com {
    reverse_proxy 127.0.0.1:8080
}
```

```sh
systemctl reload caddy
```

Caddy obtains the certificate over ports 80/443, which needs step 3's `A`/`AAAA`
to resolve and the relay already running.

### 4.7 State file and backup

The registry lives in `/srv/relay/state/registry.json`: directory `0700`, file
`0600`, both created by the relay. **A backup is the file plus
`RELAY_REGISTRY_KEY`**; either alone cannot be restored.

```sh
tar -czf /root/relay-state-$(date +%F).tgz -C /srv/relay state/registry.json
```

Copy the archive off the host (`scp`, `rclone`) to storage the owner controls.
Take it after the first installs register, and before every relay upgrade
(rebuild + recreate). A missing file is not a disaster: installs re-register on
their next send.

---

## 5. Smoke test after the first deploy

### 5.1 Health

```sh
curl -fsS https://relay.mytutoros.com/healthz
# {"status":"ok"}
```

If that fails, try `curl -fsS http://127.0.0.1:8080/healthz` on the VPS: it
answers when the container is healthy but Caddy or DNS is not.

### 5.2 Prove the wiring with the fake provider

Set `RELAY_PROVIDER=fake` in the env file, recreate the container, then register
one install (the pair is generated locally; keep it in the shell, never in git):

```sh
install_id=$(openssl rand -hex 8)
install_secret=$(openssl rand -hex 32)

curl -sS -i https://relay.mytutoros.com/v1/installs/register \
  -H 'Content-Type: application/json' \
  -d "{\"install_id\":\"$install_id\",\"install_secret\":\"$install_secret\"}"
```

Expect `201`, the `install_id` echoed back and the six limit numbers. The same
pair again answers `200`; the same id with another secret answers `409`. Keep
both values for the next block.

```sh
body=$(printf '{"install_id":"%s","issued_at":%s,"nonce":"%s","template":"verification","to":"%s","token":"smoke-test"}' \
  "$install_id" "$(date +%s)" "$(openssl rand -hex 16)" "<owner's own mailbox>")
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$install_secret" -r | cut -d' ' -f1)
curl -sS -i https://relay.mytutoros.com/v1/messages \
  -H "X-Relay-Signature: sha256=$sig" \
  -H 'Content-Type: application/json' -d "$body"
```

Expect `202 {"status":"sent"}` and **no mail**: `fake` records the message in
memory. Expect one log line:

```text
mail_relay install=<install_id> template=verification result=delivered recipient_hash=<hex>
```

### 5.3 Real send through Brevo

Set `RELAY_PROVIDER=brevo`, recreate the container (the registry survives, so
the same install keeps working), and re-run the send block above: the nonce is
fresh each time and `to` is the owner's own address. Success looks like:

- `202 {"status":"sent"}` and the same `result=delivered` line in
  `docker logs mytutoros-mail-relay --since 10m`;
- the message in Brevo's transactional log/statistics, from
  `no-reply@mytutoros.com` ("verify on the page" for the exact menu);
- in the receiving mailbox's "show original": `dkim=pass` and `dmarc=pass` for
  `mytutoros.com`. If DKIM fails, step 2 is not resolving or not verified yet.

### 5.4 Read the caps, revoke an install

- Send `429` is `{"error":"rate_limited"}` with `Retry-After`; scopes are per
  install (5/hour, 20/day), per recipient (3/hour), per IP (20/hour) and global
  (100/hour, 250/day). The registration response repeats the six numbers.
- Registration `429` is `{"error":"registration_refused"}`: 3/day and 10/month
  per IP, 60 s between registrations, 50/day over all IPs, 1000 ids total.
- Revoke: add the `install_id` to `RELAY_REVOKED_INSTALLS` (comma-separated) and
  **recreate** the container; the id then answers
  `401 {"error":"unknown_install"}` on send and is refused on registration.

Every number is an env setting; the full table is in PR #131's
`monolith/relay/README.md`.

---

## 6. Desktop wiring (engineering step, not an owner step)

Set `PLATFORM_MAIL_RELAY_URL=https://relay.mytutoros.com` and ship **no** token
in the installer. With `PLATFORM_MAIL_RELAY_TOKEN` unset, the app registers
itself on its first send and keeps the returned pair in
`PLATFORM_MAIL_RELAY_INSTALL_STATE` (default under the runtime home, file
`0600`), re-registering once on a `401`. SMTP stays as the advanced fallback
for dev; no mail credential goes into a build.

---

## Decisions the owner still makes

- Confirm the OVHcloud region list and the VPS price at checkout, and which
  Ubuntu LTS is offered.
- Choose the DMARC `rua` mailbox if it should leave Brevo's aggregate mailbox;
  it must be read.
- Whether the direct-SMTP arrangement stays the permanent design or the relay
  path (sections 3-6) is still wanted for installer-delivered desktops. Today
  the desktop app can point at either; nothing ships a mail credential in the
  installer.
- Confirm in the Brevo UI that `support@mytutoros.com` is a verified sender, and
  that its inbound mailbox is monitored.
- Whether the default relay caps (5/hour per install, 250/day global) fit; they
  are env settings, not code.

Nothing in sections 3-6 was executed: every provider-side label or price marked
"verify on the page" must be read on the provider's own page. The live state at
the top of this page is the part that was verified, on 2026-12-20.
