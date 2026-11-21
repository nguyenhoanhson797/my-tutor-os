# Local data home

A device-local MyTutorOS instance whose entire state lives in one folder. The services are
the same ones the self-host profile runs; the difference is that every mutable path - both
databases, Redis, object storage, secrets and the environment file - is inside the home.

```text
<home>/
  home.json           # schema version and profile
  config/.env         # generated passwords and keys (never printed)
  secrets/*.pem       # API and Agent signing keys
  data/postgres/      # product and Agent databases
  data/redis/         # rate limits, leases, streams
  data/minio/         # course assets
  logs/               # reserved for launcher logs
  backups/            # reserved for backups
  exports/            # reserved for account and package exports
```

The services are still containers, so this is the **services-embedded local runtime**: the
first slice of the desktop path in `docs/blueprint/22`. It does not yet ship a desktop shell,
and it does not replace Postgres with SQLite.

## Run

```bash
python deploy/local/home.py init --home ~/.mytutoros
python deploy/local/home.py status --home ~/.mytutoros
python deploy/local/home.py up --home ~/.mytutoros
```

`init` creates the folder once. It never overwrites `config/.env` or a key; running it again
keeps them. The command prints the folder and schema, never a secret.

`up` builds the three images if needed and waits for health. URLs:

- web <http://127.0.0.1:3010>
- API <http://127.0.0.1:8011>
- Agent <http://127.0.0.1:8002>

```bash
python deploy/local/home.py ps   --home ~/.mytutoros
python deploy/local/home.py logs --home ~/.mytutoros --tail 100
python deploy/local/home.py down --home ~/.mytutoros
```

`down` stops the containers and keeps the home. Do not delete the folder unless you mean to
delete the instance.

## Verify

```bash
curl -s http://127.0.0.1:8011/api/v1/capabilities
python deploy/local/home.py status --home ~/.mytutoros
```

The capability body should report `environment: "development"` (the same profile as the
self-host compose), `modes.data_home: "server"` until the device adapter lands, and
`byok_storage: true`. `status` should report no problems and non-zero `data_bytes` after the
first start.

## Move or back up

Stop the instance first, then copy the whole folder:

```bash
python deploy/local/home.py down --home ~/.mytutoros
cp -a ~/.mytutoros /media/backup/mytutoros-2026-11-21
```

The copy is the backup. A future `export` command will add a versioned account/package
export on top; the folder itself is already portable between machines with Docker.

## Limits

- **Docker is required.** This is not yet an installer; a desktop shell that bundles the
  services is the next step.
- **The ports are fixed** at 3010/8011/8002, so a local instance and a self-host instance on
  the same machine cannot run at once.
- **The home holds credentials and learner data.** Protect it like a password store; it is
  excluded from git by the repository root `.gitignore` only when kept outside the tree.
- **`data_home` still reports `server`.** The folder-backed device adapter and SQLite state
  are not implemented; the home currently holds Postgres, Redis and MinIO data directories.
- **Production policy is unchanged.** This runs `ENVIRONMENT=development`; production still
  requires Turnstile and SMTP.
