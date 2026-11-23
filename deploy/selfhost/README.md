# Self-host profile

One compose file for the three repositories: API, Agent (API and worker), web, and their
Postgres, Redis and MinIO dependencies.

The profile is deliberately small and offline-friendly:

- `ENVIRONMENT=development`, so Turnstile and SMTP are not required. The production
  validators still refuse that combination; see `docs/blueprint/22`.
- `DEPLOYMENT_ROLE=selfhost`, so the API serves no marketplace routes and refuses catalog
  listing writes; it can still import a purchased signed package as a client.
- `AUTO_VERIFY_SIGNUPS=true` because this private profile has no SMTP; a new local account
  is verified at sign-up. A public instance should configure SMTP and leave it off.
- Google sign-in and Turnstile are unset; the capability manifest reports them off and the
  web app hides both.
- BYOK storage is on (`BYOK_ENCRYPTION_KEY` generated), so the account screen shows the
  model-key card and runs can use a workspace key.
- Local models are advertised (`LOCAL_MODELS_ENABLED=true`), so the account screen also shows
  the local-endpoint card; a saved endpoint wins over a BYOK key and needs no secret.
- Only ports 3010 (web), 8011 (API) and 8002 (Agent) bind, all on `127.0.0.1`.

## Run

```bash
python deploy/selfhost/generate-secrets.py
docker compose -f deploy/selfhost/compose.yaml build api agent web
docker compose -f deploy/selfhost/compose.yaml up -d
```

The first command creates `deploy/selfhost/.env` and two RSA keys under
`deploy/selfhost/secrets/`. It never overwrites existing files. Nothing secret is printed.

Every mutable path can be redirected with a `MYTUTOROS_*` variable (`MYTUTOROS_ENV_FILE`,
`MYTUTOROS_POSTGRES_DATA`, `MYTUTOROS_REDIS_DATA`, `MYTUTOROS_MINIO_DATA`,
`MYTUTOROS_API_KEY_FILE`, `MYTUTOROS_AGENT_KEY_FILE`). The defaults are the paths above, so
nothing changes unless you set them; `deploy/local/home.py` uses them to run the same
compose stack from a single device home.

## Marketplace import (client only)

The self-host profile is a marketplace **client**, not a commerce host. To import a
purchased, signed package, put the cloud public key in the API environment
(`MARKETPLACE_PUBLIC_KEY` in `deploy/selfhost/.env`) and upload the download through
`POST /api/v1/imports` or the `/course-packages` screen. Leave `MARKETPLACE_ENABLED` unset
(the default) so no offer or entitlement routes are served here; the import verifies the
signature against the pinned key and creates a draft.

## Production opt-out

`ENVIRONMENT=production` refuses to start without `SMTP_HOST` and a Turnstile challenge
unless the operator sets `SELFHOST_UNMANAGED=true`. The opt-out is explicit, logs a warning,
and leaves the S3 requirements in place. The default stays the safe one.

## Verify

```bash
curl -s http://127.0.0.1:8011/api/v1/capabilities
```

Expect `google_signin: false`, `signup_challenge: "off"`, `email_delivery: "memory"`,
`byok_storage: true`, `package_export/import: true`, `marketplace: false`, and
`modes.model_sources` including `local`.

Open <http://127.0.0.1:3010/signin>: there is no Google button and no Turnstile widget.
After sign-in, `/account` shows **Workspace model key** and **Local model endpoint**, and
`/course-packages` shows both package cards.

The local endpoint is called by the Agent container, not by the browser. Use a URL reachable
from that container; `http://localhost:11434` means the container itself, while
`http://host.docker.internal:11434` reaches the host on Docker Desktop.

Create the first account through `POST /api/v1/auth/signup` (the challenge is off), then
mark it verified in the database for a manual walkthrough:

```bash
docker compose -f deploy/selfhost/compose.yaml exec postgres \
  psql -U mytutoros -d mytutoros_api \
  -c "update users set email_verified=true where email='you@example.test'"
```

## Stop

```bash
docker compose -f deploy/selfhost/compose.yaml down
```

Add `-v` only when you also want to delete the databases and objects.

## Limits

- This is not a production profile: it runs the development configuration on purpose.
  Allowing challenge-less, mail-less startup in production is an owner decision.
- The browser calls the Agent at `http://localhost:8002` directly. A TLS deployment needs
  a reverse proxy (Caddy) in front of web, API and Agent.
- MinIO is built from the API repository's pinned source. The first build downloads it.
