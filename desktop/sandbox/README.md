# Windows Sandbox clean-machine walk

Proves the desktop installer and local database work on a machine that never had
this repo, the app, Python, PostgreSQL or the Microsoft VC++ redistributable.
Windows Sandbox is a clean Windows image every boot; it is discarded on close,
so nothing is ever installed on the host. The logon script refuses to run
outside the sandbox user (`WDAGUtilityAccount`).

## What a run produces

Everything lands in the mapped results folder `D:\temp\sandbox-walk-results`
(writable from inside the sandbox, readable on the host):

- `record.md` — per-step PASS/FAIL with the log lines that prove each step
- `sandbox-walk-transcript.log` — the full logon-script transcript
- `01-first-start.png`, `02-restart.png` — screenshots
- `logs-first-start/`, `logs-restart/`, `logs-final/` — copies of
  `%APPDATA%\MyTutorOS\home\logs` (desktop.log, postgres-init.log, database.log,
  migrate.log, api.log, worker.log, web.log, mailpit.log)
- `settings.json`, `home-listing.txt`

Note: the data home and its logs live under `%APPDATA%\MyTutorOS\home`
(roaming profile); only the extracted runtime archive is under
`%LOCALAPPDATA%\MyTutorOS`.

## Smoke test (no install, ~1 minute)

Proves the sandbox boots, runs the logon command and returns a file:

```powershell
Start-Process 'D:\temp\wt-sandbox-harness\desktop\sandbox\smoke-test.wsb'
# wait, then check D:\temp\sandbox-walk-results\smoke.txt
```

The smoke file also records the image facts: no `vcruntime140.dll`/
`msvcp140.dll` in System32, no `python`/`psql` on PATH, no leftover
`%APPDATA%\MyTutorOS\home`.

## Full walk

Needs the fresh installer at
`D:\temp\wt-desktop-fix\desktop\dist\release\0.0.8\MyTutorOS-Setup-0.0.8.exe`
(mapped read-only into the sandbox). The full walk takes 45+ minutes: the first
start extracts the ~180 MB runtime archive and PostgreSQL initdb inside the VM.

```powershell
Start-Process 'D:\temp\wt-sandbox-harness\desktop\sandbox\clean-machine-walk.wsb'
```

Then watch `D:\temp\sandbox-walk-results\record.md`. The sandbox shuts itself
down when the walk ends (or aborts), so results are always returned.

## Steps the walk proves

1. Installer present (SHA-256 recorded).
2. Silent install `/S`, NSIS per-user → exit 0, `%LOCALAPPDATA%\Programs\MyTutorOS\MyTutorOS.exe` exists.
3. First start reaches the product: `desktop.log` `stage=ready`, and
   `stage=first-paint kind=shell` — the local-first rule; `kind=auth` (sign-in
   wall) is a FAIL. Screenshot taken.
4. Clean stop via `MyTutorOS.exe --stop-services`.
5. Relaunch: a new `stage=ready`, `stage=db-ready` lines, and
   `pgdata\PG_VERSION` present before and after (cluster not recreated).
6. `postgres-init.log` shows initdb ran exactly once.

## Edit for another machine

The `.wsb` files embed absolute host paths (installer dir, this sandbox folder,
the results folder). Edit the three `HostFolder` values and the matching
`-InstallerPath`/`-ResultsDir` arguments in the `LogonCommand`.
