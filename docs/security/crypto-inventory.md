# Crypto inventory: what an RSA-2048 break would do to MyTutorOS

Date: 2026-11-30
Owner: Trust and Safety
Scope: `monolith/application` (the product), `desktop/`, `monolith/deploy/`, `_archive/deploy/`.
Base: `origin/main` at `928bb772`.
Status: inventory and proposal. This PR changes documentation only.

## Bottom line

If RSA-2048 were broken tomorrow, the live product would keep signing people in and
serving courses. The product does not mint, store or verify an RSA key of its own:

- Platform sessions are opaque 48-byte random tokens; only a SHA-256 digest is stored
  (`monolith/application/mytutoros/platform/identity/service.py:73-84`).
- Passwords are scrypt (`monolith/application/mytutoros/platform/identity/security.py:15`);
  the older local-auth path uses bcrypt (`monolith/application/mytutoros/services/auth.py:89`).
- Google sign-in state is HMAC-SHA256 (`monolith/application/mytutoros/platform/identity/google.py:79`).
- The edge is Caddy with ACME certificates (`monolith/deploy/Caddyfile:27-29`) and HSTS
  (`:34`); its default cipher suites use ECDHE.
- The only RSA verification in the product is the Microsoft Teams inbound webhook token
  (`monolith/application/mytutoros/partners/channels/msteams.py:506-516`), against
  Microsoft's key, and only when that partner channel is enabled.

One line: **what breaks is the Teams partner channel's trust in Microsoft's signature,
not the product.**

The RSA keys the repository generates (two in `_archive/deploy/selfhost`, one in `_archive/deploy/local`)
belong to a legacy three-repository stack whose services (`mytutoros-api`,
`mytutoros-agent`, `mytutoros-web`) are not in this checkout. Nothing in
`monolith/application` reads them. They are external-deployment tooling, not a live
dependency.

## 1. RSA dependency inventory

### 1.1 Live code

| Dependency | Where | Key | What it protects | If RSA-2048 falls | Status |
| --- | --- | --- | --- | --- | --- |
| Microsoft Teams inbound webhook signature | `monolith/application/mytutoros/partners/channels/msteams.py:506-516` | RSA from Microsoft's Bot Framework JWKS, selected by `kid`; `RS256` pinned; key size set by Microsoft, not by us | That an inbound Teams activity really came from Microsoft for this bot (`aud` = app id, `iss` = `https://api.botframework.com`) | An attacker who can reach the webhook and knows the app id could forge activities. It cannot read the bot's data. Microsoft rotates JWKS keys; the channel can be disabled. | Shipped code path; active only when the Teams partner channel is configured. |

There is no second live RSA path. A repository search for `RSAAlgorithm`, `RS256`,
`RSA-PSS`, `rsa_keygen_bits` and key-generation calls returns no other code under
`monolith/application` or `desktop/src`. The only other `cryptography` use in the product
is AES-GCM (`platform/agent/keyvault.py:20-21`) and AES for the Weixin channel
(`partners/channels/weixin.py:1380,1413`) — neither is RSA.

### 1.2 Tooling for the legacy three-repository stack

| Dependency | Where | Key | What it protects | If RSA-2048 falls | Status |
| --- | --- | --- | --- | --- | --- |
| Self-host key generator | `_archive/deploy/selfhost/generate-secrets.py:38-41` (`openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`) | Two RSA-2048 keys: `api_jwt_private_key.pem`, `agent_jwt_private_key.pem` | API user tokens and Agent service tokens in the legacy compose profile. The agent public key is published as `AGENT_PUBLIC_KEYS={"agent-1": "<PEM>"}` (`:81-90`). | Forged user or service tokens in that deployment, if those tokens are the only gate. Not the live product. | Tooling. Its consumer is `_archive/deploy/selfhost/compose.yaml:62,116` → `../../mytutoros-api` and `../../mytutoros-agent`, which are absent from this repository. |
| Device-home key generator | `_archive/deploy/local/device.py:93-100` (`rsa.generate_private_key(public_exponent=65537, key_size=2048)`), written at `:133-135`, injected as `JWT_PRIVATE_KEY` at `:164` with `JWT_KEY_ID=device-1` (`:113`) | One RSA-2048 key: `secrets/jwt-private-key.pem` | The same legacy API's user-token signing, running on SQLite without Docker | Forged user tokens in that device deployment. Not the live product. | Tooling. `_archive/deploy/local/device.py:41` sets `API_DIR = HUB / "mytutoros-api"`, absent here. `_archive/deploy/local/test_device.py:51-53` asserts the key is RSA and at least 2048 bits. |
| Single-device home (Docker stack) | `_archive/deploy/local/home.py:124-134`; asserted by `_archive/deploy/local/test_home.py:48-52` | The same two self-host keys, written under `<home>/secrets/` | The same legacy compose stack run from one folder | The same as the self-host row | Tooling for the same absent stack. |

`monolith/application` contains zero references to `JWT_PRIVATE_KEY`, `AGENT_PUBLIC_KEYS`
or `BE_SERVICE_PUBLIC_KEYS`. The live platform issues opaque session tokens, not JWTs
(section 2).

### 1.3 Documentation only

These files describe RSA designs. None of them is backed by code in this repository:

| File | What it says | Why it is not live |
| --- | --- | --- |
| `docs/contracts/01-be-foundation.md:28,84,137,142,376-377` | All tokens are RS256; 2048+ bit keys; JWKS shape | Describes the legacy `mytutoros-api` |
| `docs/contracts/02-agent-api.md:45,62` | RS256 pinned, `kid` in `BE_SERVICE_PUBLIC_KEYS` | Describes the legacy Agent |
| `docs/contracts/03-be-courses-learning.md:13` | RS256 user token | Describes the legacy API |
| private work record: `docs/superpowers/plans/2026-11-14-be-foundation.md` | Build plan for RS256/JWKS | Plan for the absent repository |
| private work record: `docs/superpowers/plans/2026-11-14-agent-foundation.md` | Build plan for RS256 service tokens | Plan for the absent repository |
| private work record: `docs/superpowers/specs/2026-11-14-three-repo-split-design.md` | Design rationale for RS256 | Design for the absent repositories |
| `docs/blueprint/22_RUNTIME_MODES_AND_ADAPTERS.md:5,180-181` | Device home "generates the signing key"; scoped to the three repositories | Design for the absent stack |
| `docs/blueprint/23_MARKETPLACE_CLOUD_AND_IMPORT.md:36,52,133-141` | `entitlement.json` signed RSA-PSS/SHA-256, verified against `MARKETPLACE_PUBLIC_KEY` | No signing or verification code in this repository |
| private work record: `docs/portfolio/records/contract-tokens.md:10` | RS256 token contract | Record of the legacy design |
| private work record: `docs/portfolio/evidence/2026-11-21-marketplace-selfhost-installer-verification.json:46-47,58` | RSA-PSS entitlement evidence | Evidence record |
| `_archive/deploy/selfhost/README.md:30-31,41-46` | Tells an operator to generate RSA keys and set `MARKETPLACE_PUBLIC_KEY` | Instructions for the absent stack |

One config template belongs with these: `_archive/deploy/selfhost/.env.example:7-8` ships empty
`AGENT_PUBLIC_KEYS` and `BE_SERVICE_PUBLIC_KEYS` maps.

`MARKETPLACE_PUBLIC_KEY` appears in no code path in `monolith/application` or `desktop/`.
The import route the self-host README names (`POST /api/v1/imports`) belongs to the absent
`mytutoros-api`.

### 1.4 Counts

- Live RSA verification paths: **1** (Teams; optional partner channel, Microsoft's key).
- RSA key generators in this repository: **2** (`_archive/deploy/selfhost/generate-secrets.py`,
  `_archive/deploy/local/device.py`), producing **3** keys.
- Live code consuming a generated key: **0**.
- Documentation files describing RSA or the generated signing keys: **11** (ten under
  `docs/`, plus `_archive/deploy/selfhost/README.md`), and one config template.

### 1.5 Where the brief was right, and where it was wrong

Right:

- The local-auth JWTs in `services/auth.py` are HS256 (`:55`); the RSA break does not touch them.
- Passwords are scrypt (`platform/identity/security.py:11-16`) and bcrypt (`services/auth.py:85-99`).
- The Teams channel is the only place the product verifies an RSA signature.
- `generate-secrets.py:41` generates two RSA-2048 keys and publishes the agent public key
  into `AGENT_PUBLIC_KEYS`.
- Nothing in `monolith/application` reads `AGENT_PUBLIC_KEYS`.
- `MARKETPLACE_PUBLIC_KEY` / RSA-PSS appears only in documentation and the self-host README.

Wrong or incomplete:

1. The brief missed a second generator. `_archive/deploy/local/device.py:93-100` creates an
   RSA-2048 `jwt-private-key.pem` for the same legacy API's device profile, and
   `_archive/deploy/local/test_device.py:51-53` asserts the key is RSA and at least 2048 bits. That
   makes three RSA keys, not two.
2. The generated keys are not consumed by "the older `mytutoros-api` service" alone. The
   whole `_archive/deploy/selfhost/compose.yaml` and the device launcher (`device.py:41`) target the
   three legacy repositories (`:62,116`), and none of those directories exists in this
   checkout (`git ls-files mytutoros-api mytutoros-agent mytutoros-web` returns nothing).
   The profiles cannot build from this repository as it stands, so the generators are
   external-deployment tooling, not a fallback the live product might use.
3. "TLS traffic recorded today is decryptable later" is not what an RSA-2048 break does
   here. Caddy's default cipher suites use ECDHE; breaking the RSA certificate key
   would let an attacker forge signatures and impersonate the site while a certificate is
   valid, but it does not recover ECDHE session keys from recorded traffic. Section 3.3
   states the real exposure.
4. "SSH key type is unchecked" is imprecise. It is checked against an allowlist that
   includes `ssh-rsa` (`monolith/deploy/free-tier-bootstrap/bootstrap.sh:262,266`), so an
   operator can install an RSA key even though the guide recommends Ed25519.

## 2. What is not RSA

| Mechanism | Where | Algorithm | Why an RSA-2048 break does not touch it |
| --- | --- | --- | --- |
| Platform sessions | `platform/identity/service.py:73-84` | `secrets.token_urlsafe(48)`; SHA-256 digest at rest; database lookup | No signature, no key |
| Local-auth JWT | `services/auth.py:55,283,318` | HS256 with a local secret | Symmetric HMAC, not RSA |
| Passwords (product) | `platform/identity/security.py:11-16` | scrypt, n=16384, r=8, p=1 | Password hash, not a signature |
| Passwords (local auth) | `services/auth.py:85-99` | bcrypt | Password hash, not a signature |
| Google OAuth state | `platform/identity/google.py:79-97` | HMAC-SHA256 over a sealed state cookie | Symmetric |
| BYOK key sealing | `platform/agent/keyvault.py:20-21` | AES-GCM | Symmetric |
| Backups | `monolith/deploy/scripts/backup.sh:4,59-67` | age (X25519) | Elliptic-curve, not RSA |
| TLS | `monolith/deploy/Caddyfile:27-29,34` | ACME certificate, HSTS; Caddy's default cipher suites use ECDHE | No RSA key transport; the certificate key is not used to derive the session key |

The last two are still "harvest now, decrypt later" candidates for a future quantum
computer that breaks elliptic curves. That is a different threat from an RSA-2048 break,
and Ed25519 does not fix it. The post-quantum answer is ML-DSA (FIPS 204) for signatures
and ML-KEM (FIPS 203) for key establishment (section 4.3).

## 3. Non-RSA risks that matter more today

Ranked by expected loss, not by novelty.

### 3.1 The Windows installer and update feed are unsigned (highest)

Evidence: `desktop/electron-builder.yml:41-45` says no certificate is configured, no
signature is added, and SmartScreen still warns. The update feed is a generic HTTPS
provider (`:31-37`); `electron-updater` verifies the SHA-512 in `latest.yml`, which is
served from the same feed. `electron-updater` is pinned at `desktop/package.json:21`. With no
Authenticode signature, a compromised GitHub account or release feed can ship executable
code and the operating system has nothing to check.

This is the supply-chain risk that actually scales with users: every new install trains a
person to click through a SmartScreen warning. A code-signing certificate is an owner
purchase (identity validation, annual fee) and cannot be invented here.

Cheap interim step, no purchase: publish a SHA-256 checksum for each installer in the
release notes and keep the feed HTTPS-only. That defends a mirror or a corrupted download;
it does not defend a compromised release account.

### 3.2 The bootstrap accepts `ssh-rsa` (the only RSA break that touches our own host)

Evidence: `monolith/deploy/free-tier-bootstrap/bootstrap.sh:262,266` accepts
`ssh-ed25519|ssh-rsa|ecdsa-sha2-`. `docs/operations/FREE_TIER_GO_LIVE_CLICKS.md:9`
recommends `ssh-keygen -t ed25519`, but nothing enforces it.

If an operator pastes an `ssh-rsa` key and RSA-2048 later falls, the production host is
directly exposed. The fix is one regex (drop `ssh-rsa`, or warn and require an explicit
flag), plus one test for the refusal. It belongs in its own code PR with the installer
work, not in this documentation PR.

### 3.3 The edge certificate key type is not pinned (verify, then decide)

Evidence: `monolith/deploy/Caddyfile:27-29,34` sets ACME and HSTS but no `key_type`.
Caddy's `key_type` option supports `rsa2048`, `rsa4096`, `p256`, `p384` and `ed25519`, and
Caddy's own issue tracker describes ECC certificates as the default. The repository
therefore does not prove what the live certificate uses.

Check the live host:

```sh
openssl s_client -connect <host>:443 -servername <host> </dev/null 2>/dev/null \
  | openssl x509 -noout -text | grep 'Public Key Algorithm'
```

If it reports `id-ecPublicKey`, the edge is outside the RSA blast radius. If it reports
`rsaEncryption`, add `tls { key_type p256 }` to the site block and reload Caddy. This is a
five-minute change once the host is checked; it does not decrypt recorded traffic either
way, because the session keys are ECDHE.

### 3.4 The documentation still describes RS256 service tokens (low today)

The contracts and plans in section 1.3 read as if the product issues RS256 JWTs between
services. It does not. A future engineer implementing from those documents would
reintroduce exactly the dependency this inventory is trying to avoid. Mark the legacy
documents as legacy, or add a pointer to this file. Documentation drift is cheap to fix
and expensive to discover after a build.

## 4. Switch plan: minutes, not a rewrite

### 4.1 The live product: nothing to switch

There is no key we mint. The Teams verifier selects Microsoft's key by `kid`
(`msteams.py:500-506`). If Microsoft publishes an EC or OKP key, the change is one
allowed-algorithm list and one key-construction branch:

```python
if jwk["kty"] == "RSA":
    key = jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(jwk))
elif jwk["kty"] == "EC":
    key = jwt.algorithms.ECAlgorithm.from_jwk(json.dumps(jwk))
elif jwk["kty"] == "OKP":
    key = jwt.algorithms.OKPAlgorithm.from_jwk(json.dumps(jwk))
algorithms = ["RS256", "ES256", "EdDSA"]
```

Keep the allowlist pinned; never accept the `alg` header on its own. Add one fixture test
with a local JWKS containing an EC key. Do this when Microsoft changes its keys, not
before: changing it now adds a branch nobody exercises.

### 4.2 The legacy generators: opt in, keep the default

The rotation shape is already right: `AGENT_PUBLIC_KEYS` is a `kid → PEM` map
(`generate-secrets.py:81-90`), so two keys of different types can be trusted at once.
The verifier change is one algorithm list plus key parsing. The safe sequence:

1. Add `--key-type {rsa,ed25519}` with `rsa` as the default. No behaviour change for any
   existing deployment.
2. Ship a verifier that accepts both `RS256` and `EdDSA` and picks the key by `kid`.
3. Generate `agent-2` as Ed25519, keep `agent-1` RSA, and run both through one rotation
   window.
4. Only after every deployment is on that verifier, flip the generator default and retire
   the RSA key.

Do not flip the default in this PR. The verifier documented in
`docs/contracts/01-be-foundation.md:28` and `docs/contracts/02-agent-api.md:45` pins
`RS256`; an external self-host deployment can run an older image, and a new Ed25519 key
against an RS256-only verifier is a hard 401 on every service call. The constraint is not
the key type, it is the verifier that has not shipped yet.

The device generator (`device.py:93-100`) has no rotation map at all — it writes one key
file and one `JWT_KEY_ID=device-1`. Adding Ed25519 there means adding a second key id and
a verifier that reads both files, not just changing the key type. That is a code change
for the legacy repository, not this one.

### 4.3 If the monolith ever adds service tokens

Use Ed25519 only if the goal is to remove RSA-2048 specifically. Use ML-DSA (FIPS 204) if
the goal is post-quantum. Ed25519 is smaller and faster than RSA and has solid library
support; it is not post-quantum. Whichever is chosen:

- one algorithm constant per issuer, pinned at verification;
- `kid → public key` map, so rotation accepts two keys;
- no algorithm chosen from the token header;
- the same cross-tenant and negative tests as any other auth path.

## 5. Decision requested

**Is anything consuming the generated RSA keys?** No. Nothing in the live product
(`monolith/application` or `desktop/`) reads `JWT_PRIVATE_KEY`, `AGENT_PUBLIC_KEYS` or
`MARKETPLACE_PUBLIC_KEY`. The only consumers are the legacy three-repository self-host and
device profiles, whose directories are absent from this checkout.

Recommendation:

1. Keep the RSA default in both generators. Add `--key-type` as an opt-in in a separate
   code PR, with a dual-algorithm test. A default flip now breaks external deployments
   that still pin RS256.
2. Drop `ssh-rsa` from the bootstrap allowlist, with a refusal test. This is the only
   RSA-2048 break that reaches our own host.
3. Treat the Authenticode certificate as an owner purchase and publish installer
   checksums until it exists.
4. Mark the RS256 contracts and plans as the legacy three-repository design, with a
   pointer to this inventory, so the live product does not inherit them.
5. Re-check this inventory when Microsoft changes the Bot Framework key type, or when a
   service token is added to the monolith.

## 6. Evidence, limits and sources

Commands run on `origin/main` at `928bb772` (2026-11-30):

```sh
rg -n "RSAAlgorithm|RS256|RSA-PSS|rsa_keygen|PKCS1|OAEP|from cryptography" monolith/application/mytutoros desktop/src deploy
rg -n "JWT_PRIVATE_KEY|AGENT_PUBLIC_KEYS|MARKETPLACE_PUBLIC_KEY|BE_SERVICE_PUBLIC_KEYS" monolith/application desktop/src
rg -n "^import jwt|from jose import jwt" monolith/application
git ls-files mytutoros-api mytutoros-agent mytutoros-web
```

Results: one live RSA verification (Teams); zero consumers of the generated keys in
`monolith/application`; zero tracked legacy service directories; `MARKETPLACE_PUBLIC_KEY`
only in documentation and the self-host README.

Not verified in this task:

- the live production certificate's key type and size (no host access here; command in
  3.3);
- whether a Teams partner channel is enabled in production (runtime configuration, not
  repository state);
- Microsoft's current Bot Framework key sizes;
- any external self-host or device deployment's current image and verifier;
- the cost of factoring RSA-2048. The public record is RSA-896 (Weis, 2026) and
  RSA-260/862-bit (Cognition, 2026); no public RSA-2048 factorisation was found on
  2026-11-30. Estimates beyond the record are estimates, not evidence.

Sources:

- Public factoring record: coverage of the RSA-896 and RSA-260 results (September 2026),
  and the scaling paper that states RSA-896 as the largest publicly acknowledged number
  factored: <https://arxiv.org/pdf/2611.10202>.
- Caddy `key_type` values: <https://github.com/caddyserver/caddy/blob/v2.9.1/modules/caddytls/values.go>;
  ECC-default discussion: <https://github.com/caddyserver/caddy/issues/2650>.
