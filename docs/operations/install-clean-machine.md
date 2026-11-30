# Install MyTutorOS on a clean Windows machine

This runbook is the S1 proof: one Windows x64 machine that has never had this repository, a
MyTutorOS installer, and a short scripted walk that ends with a learner account, one course, a
restart and the course still there. It also covers the things that happen after that walk: an
upgrade, an uninstall and a rollback.

It describes the app in `desktop/`: an Electron shell with a bundled runtime (Python, the monolith
sources, PostgreSQL 16, mailpit and the production web build) that runs the whole product locally.
Nothing in this document needs the source tree, Node, Python, Docker or a database on the test
machine.

Write what you actually saw in the record below. A step you skipped is not a pass.

## 0. Record for this run

| Field | Value |
| --- | --- |
| Version | `0.0.6` |
| Installer | `MyTutorOS-Setup-0.0.6.exe`, 193,309,528 bytes (184.4 MiB) |
| SHA-256 | `bd5d585ffbc2c1067278e64e81bfb3e89bda40917865f200d4067e22ba263663` |
| Built from commit | `094c6709` (the release commit on this branch; the commits after it change only this document) |
| Built at | 2026-11-30 11:50:32 +07:00, exit 0 at 11:51:07 |
| Artifact folder and `SHA256SUMS.txt` | `desktop/dist/release/0.0.6/` in the release worktree; published as https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/tag/v0.0.6 |
| Sandbox handoff | `D:\temp\s1-share\` — installer, `SHA256SUMS.txt`, `latest.yml`, `s1-measure.ps1`, `s1-clean-machine.wsb` (mapped read-write) |
| Test machine, Windows build, RAM, free disk | fill in |
| Started / finished | fill in |
| Result | fill in: pass, or the step that failed and its log |

The installer is **unsigned**. Windows SmartScreen shows *Windows protected your PC* on the first
run of a fresh download; that is expected and is described in step 2. A build with a code-signing
certificate is not available yet, so do not treat the warning as a defect of the build.

## 1. What the installer carries

| Piece | What it is | Size, measured on the build machine |
| --- | --- | --- |
| Installer | NSIS, per-user, chooses its own folder, unsigned | 184.4 MiB (0.0.6) |
| Installed program folder | Electron shell plus the runtime archive and manifest | 388 MB |
| `resources/runtime/runtime.7z` | Python 3.13 with the locked dependencies, the monolith sources, PostgreSQL 16, mailpit 1.22.3, the web build | 76 MB |
| Extracted runtime | the same tree after first-start extraction | 378 MB in 19,505 files |

There is no portable single-file build. `release.ps1` produces the NSIS installer, `latest.yml`,
its blockmap and `SHA256SUMS.txt`; an installed copy updates itself from that feed. If a portable
build is wanted later it has to be added to `desktop/electron-builder.yml`; nothing on disk is an
unpacked runtime you can run in place today.

## 2. Prerequisites

| Requirement | Value | Why |
| --- | --- | --- |
| Windows | Windows 10 or 11, **x64** | the runtime, PostgreSQL binaries and Electron build are x64 only; there is no arm64 build |
| Free disk, install | about 1.6 GB | about 190 MB download, about 390 MB installed, about 380 MB of extracted runtime |
| Free disk, data | 1 GB to start | a fresh PostgreSQL cluster is about 45 MB, and a home with one account is about 51 MB; uploads, backups and logs grow from there |
| RAM | 4 GB minimum, 8 GB comfortable | PostgreSQL, the API, the agent worker and the web server run at once |
| Ports | `47010`, `47011`, `47432`, `47025`, `47026` free on `127.0.0.1` | web, API, PostgreSQL, mail SMTP, mail inbox page |
| Account | an ordinary local Windows user | the install is per-user; no administrator rights are needed |
| Network | the first start does not need one | verification mail goes to the local inbox, not the internet |

Check the ports before starting, on a machine where something may already listen:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object LocalPort -in 47010, 47011, 47432, 47025, 47026 |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

No output means all five are free. A row means that program must be closed, or MyTutorOS must be
started on another machine: the app refuses to start and names the port rather than sharing it.

The app does not touch the developer stack (PostgreSQL 55432, Redis 56379, API 58000, web 53000) or
the legacy desktop's ports, and it never reads the repository's `platform.env`.

## 3. Install

1. Copy `MyTutorOS-Setup-0.0.6.exe` and `SHA256SUMS.txt` to the test machine.
2. In PowerShell, in the folder that holds both files, check the download before running it:

   ```powershell
   Get-FileHash -Algorithm SHA256 .\MyTutorOS-Setup-0.0.6.exe
   Get-Content .\SHA256SUMS.txt
   ```

   The two hashes must be identical. If they are not, stop: the file is not the artifact that was
   built.
3. Double-click the installer. If SmartScreen says *Windows protected your PC*, choose
   **More info -> Run anyway**. This is the unsigned-build warning, not a failed check: the hash in
   step 2 is the integrity check.
4. The installer is an assisted NSIS wizard: it asks for the install folder (default
   `%LOCALAPPDATA%\Programs\MyTutorOS`), then installs, then offers to launch the app. Leave
   **Run MyTutorOS** ticked.
5. A Start-menu entry and a desktop shortcut named **MyTutorOS** are created.

For an unattended install into a scratch folder (used for artifact checks; `/D=` must be the last
argument and unquoted):

```powershell
Start-Process -FilePath .\MyTutorOS-Setup-0.0.6.exe -ArgumentList '/S','/D=D:\mtos-verify\app' -Wait
```

There is no progress output in silent mode; wait for the process to exit, then check that
`MyTutorOS.exe` and `Uninstall MyTutorOS.exe` exist in the target folder. Measured: a silent install
of this artifact takes about 30 seconds; the wizard path is a little longer.

## 4. Where things live

| What | Path | Survives uninstall? |
| --- | --- | --- |
| Program files | `%LOCALAPPDATA%\Programs\MyTutorOS` (or the folder chosen in step 4) | no |
| Extracted runtime | `%LOCALAPPDATA%\MyTutorOS\runtime\<sha256>\` | yes, deleted by hand |
| User data home | `%APPDATA%\MyTutorOS\home` | **yes** |
| PostgreSQL cluster | `%APPDATA%\MyTutorOS\home\pgdata` | **yes** |
| Logs | `%APPDATA%\MyTutorOS\home\logs` | **yes** |
| Uploaded course files | `%APPDATA%\MyTutorOS\home\assets` | **yes** |
| Backups | `%APPDATA%\MyTutorOS\home\backups` | **yes** |

The database is the cluster in `pgdata`, database name `mytutoros_desktop`, user `mtos`, listening
on `127.0.0.1:47432` only. Its password is generated on first start and sealed with Windows DPAPI in
`home\secrets\desktop-secrets.json`; it is never printed and never leaves the machine.

`MYTUTOROS_HOME` moves the data home and `MYTUTOROS_RUNTIME_DIR` moves the runtime, but only as the
*default* for a profile that has no `settings.json` yet: once `%APPDATA%\MyTutorOS\settings.json`
exists it names the home, and a later `MYTUTOROS_HOME` does not move it. Leave both unset for the S1
walk so the proof covers the default layout. For a throwaway profile on a machine that already ran
the app, start it as:

```powershell
$env:MYTUTOROS_HOME = 'D:\mtos-verify\home'
& "$env:LOCALAPPDATA\Programs\MyTutorOS\MyTutorOS.exe" --user-data-dir=D:\mtos-verify\profile
```

`--user-data-dir` gives the run its own `settings.json`, runtime cache control and window state, so
it cannot touch the real profile; delete that folder afterwards.

Because the home is outside the program folder, an update and an uninstall both leave the learner's
data alone. That is the property this runbook is here to prove.

## 5. First start: what happens, and how long

Double-click **MyTutorOS**. The splash window appears first and shows one status line at a time:

1. `extracting the runtime` - the 7z archive is unpacked once into
   `%LOCALAPPDATA%\MyTutorOS\runtime\<sha256>` and a `.ready` marker is written. Later starts reuse
   that folder; a new build's archive gets its own folder by digest.
2. `starting PostgreSQL` - `initdb` creates the cluster on the very first start, then `pg_ctl`
   starts it and the `mytutoros_desktop` database is created.
3. `applying database migrations` - Alembic runs to head.
4. `starting the API`, `starting the worker`, `starting the web app` - the API is waited for on
   `127.0.0.1:47011`, the web app on `127.0.0.1:47010`, and the worker starts once the API answers.
5. The window loads `http://127.0.0.1:47010` and shows the product.

Measured on the build machine (Windows 11, D: hard disk, 0.0.5): the one-time runtime extraction takes
about 3 minutes; a first start on a brand-new data folder takes about another 45 seconds (`initdb`
included); a later start on the same cluster takes about 7 seconds. A slow disk, antivirus scanning
the extracted tree, or a large `pgdata` makes it longer. The web page can appear before the API and
the worker are ready, so wait for the app's own "running" state, or poll the API as in section 6.

If PostgreSQL finds an unclean shutdown it replays crash recovery and can take minutes. The app says
the database is **still recovering** and offers to keep waiting; it does not call it a failure. See
section 11.

## 6. Confirm the migration ran

All checks are read-only and need no database password.

1. The home exists and is a desktop home:

   ```powershell
   Get-Content "$env:APPDATA\MyTutorOS\home\home.json"
   ```

   Expect `"kind": "mytutoros-monolith-desktop-home"` and `"schema": 1`. A `created_at` from this
   run proves the folder was created now, not reused.

2. The first start applied migrations, and the restart found the schema current:

   ```powershell
   Get-Content "$env:APPDATA\MyTutorOS\home\logs\desktop.log" |
     Select-String 'migrations|MyTutorOS .* starting|PostgreSQL'
   ```

   The first start must contain `applying database migrations`. Start the app again: the second
   start must contain `database schema is current; migrations skipped` instead. That line is written
   only after the app reads `alembic_version` from the cluster and finds it equal to `migration_head`
   in the build's manifest, so the pair proves both that migrations ran and that the shipped head is
   what the database holds. The head this build ships:

   ```powershell
   Get-Content "$env:LOCALAPPDATA\Programs\MyTutorOS\resources\runtime\manifest.json" |
     Select-String migration_head
   ```

   `logs\migrate.log` is the place to look when a start reports *Database migrations failed*. On a
   successful first start it can be empty: this build's Alembic run prints nothing at the level it
   logs at, so an empty file is not evidence of failure. Do not use it as the pass signal.

3. The API, worker and web app are up:

   ```powershell
   (Invoke-WebRequest http://127.0.0.1:47010/signin -UseBasicParsing).StatusCode   # expect 200
   (Invoke-WebRequest http://127.0.0.1:47011/api/v1/agent/status -UseBasicParsing).StatusCode  # expect 401
   ```

   401 from the API is correct: it is a live service and nobody is signed in yet. `logs\api.log`,
   `logs\worker.log` and `logs\web.log` must exist and hold no traceback.

A restart after this must log `database schema is current; migrations skipped` instead of applying
migrations again. That line is the cheapest proof that a restart did not rebuild anything.

## 7. Create an account, then one course

1. In the app window, choose **Sign up**. Use a throwaway address such as `clean-machine@example.test`;
   nothing is delivered to the internet.
2. The product sends a verification link to the local inbox. In the app choose
   **Runtime -> Open local mail inbox** (page at `http://127.0.0.1:47026`), open the message and
   follow the link. It returns to the app and the account is verified.
3. Create one small course: a title, a subject and one short lesson. Keep it deliberately small; the
   point is that it is stored and comes back, not that generation is fast.
4. Note the course title in the record. You will look for exactly that title after the restart.

A build with a Google client ID also shows **Continue with Google**; a build without one does not.
Neither changes the walk.

## 8. Restart and prove the data survived

1. Close the app window. The stack stops: PostgreSQL is shut down before the process exits.
2. Confirm nothing was left running:

   ```powershell
   Get-Process MyTutorOS,postgres,mailpit -ErrorAction SilentlyContinue
   Get-NetTCPConnection -State Listen |
     Where-Object LocalPort -in 47010, 47011, 47432, 47025, 47026
   ```

   Neither command should list anything. A leftover `postgres` is a defect; record it.
3. Start **MyTutorOS** again. The splash should skip extraction (the runtime is already there) and
   log `database schema is current; migrations skipped`.
4. Sign in if asked, open the course list: the course from step 7.4 is there, with its lesson.
5. Optional but cheap: kill the machine (or power-cycle) instead of closing cleanly, start again, and
   confirm the course still loads. The app will spend recovery time first; section 11 covers the
   dialog.

## 9. Upgrade later

The installed app checks its feed about eight seconds after the window opens, and from
**Help -> Check for updates**. The default feed is the public releases repository; a test feed can be
pointed at with `MYTUTOROS_UPDATE_FEED_URL` before first start.

- A newer version downloads, is checked against `latest.yml` (SHA-512) and only then offered as
  *Restart and install*.
- An update replaces the program files, stops the local services first, and leaves the data home
  untouched. After it, the splash extracts the new runtime archive into its own digest folder and the
  app starts on the same database; migrations run only if the new build ships a newer head.
- A manual upgrade works the same way: run the newer installer over the installed copy. The
  installer keeps the existing program folder and the data home.
- An installed app never downgrades itself from the feed (`allowDowngrade` is off). A manual
  installer of an older version is not blocked by the app, but see section 10 for what that does to
  the database.

## 10. Uninstall and rollback

**Uninstall.** Use *Apps -> MyTutorOS -> Uninstall*, or run
`%LOCALAPPDATA%\Programs\MyTutorOS\Uninstall MyTutorOS.exe`. It removes the program files and the
shortcuts. It does **not** remove `%APPDATA%\MyTutorOS\home` (that is the setting
`deleteAppDataOnUninstall: false`), so a reinstall finds the same learner, courses and uploads. It
also does not remove the extracted runtime cache. To remove everything, delete both folders:

```powershell
Remove-Item -Recurse -Force "$env:APPDATA\MyTutorOS"
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\MyTutorOS"
```

Deleting `pgdata` deletes every course and account. There is no copy anywhere else.

Measured on the build machine with a silent uninstall (`Uninstall MyTutorOS.exe /S`): 8.5 seconds,
exit 0, the program folder gone, the Apps entry for 0.0.5 gone, the data home and the extracted
runtime still in place, and the Start-menu shortcut removed. The legacy desktop's own Apps entry
stays, because it is a different install under the same product name (see the README's limits).

**Rollback.** Two different things:

- *Roll back the app, keep the data*: install the previous version's installer over this copy. The
  app runs again, but migrations are forward-only. If the newer build applied a migration the older
  build does not know, the older API can fail on a schema it does not expect. Before any upgrade on
  data you care about, copy `home` while the app is closed:

  ```powershell
  Copy-Item -Recurse "$env:APPDATA\MyTutorOS\home" "D:\backup\mytutoros-home-$(Get-Date -f yyyyMMdd-HHmm)"
  ```

  To roll back, close the app, move the current `home` aside, put the copy back at
  `%APPDATA%\MyTutorOS\home` and start the older build. Copying a running `pgdata` is not a valid
  backup.
- *Roll back a failed install*: uninstall, reinstall the previous installer, keep the data home.

## 11. When the start fails

| What you see | What it means | What to do |
| --- | --- | --- |
| *Port 47010 (the web app) is already in use* | another program holds a desktop port | close it, start again |
| *PostgreSQL is still recovering...* with *Keep waiting* / *Quit* | an unclean shutdown, not a fault | **Keep waiting** once; if it repeats, note the measured time and read `logs/postgres.log` |
| *Database migrations failed. See logs/migrate.log.* | Alembic stopped | read the tail of `logs/migrate.log`; do not delete `pgdata` before saving a copy |
| *MyTutorOS is missing part of its local runtime* | a damaged install | reinstall over it; the data home is untouched |
| Window stays on the splash | a service did not become ready | `logs\desktop.log` names the last step; `logs\api.log`, `logs\worker.log`, `logs\web.log` hold the reason |
| *Windows protected your PC* | unsigned build | **More info -> Run anyway**, after checking the SHA-256 |

Logs live in `%APPDATA%\MyTutorOS\home\logs`; **Runtime -> Open logs** opens that folder. The app
never writes secrets to them.

## 12. Screenshot list for the S1 proof

One line per shot, in order. Name each file `shot-01-installer.png`, `shot-02-...`, and keep the
screenshots with the record above. Every shot must be of the clean machine, not of a developer
machine.

1. **Installer welcome** - the NSIS first page with the product name and version `0.0.6` visible.
2. **SmartScreen warning** - only if it appeared; the *Windows protected your PC* dialog, before
   *More info*.
3. **Install folder page** - the wizard page that shows the chosen folder, default
   `%LOCALAPPDATA%\Programs\MyTutorOS`.
4. **Finish page** - installation finished, *Run MyTutorOS* ticked.
5. **Splash, extraction** - the splash line `extracting the runtime` (or the step it shows when the
   shot is taken).
6. **Splash, database** - the splash line `starting PostgreSQL` or `applying database migrations`.
7. **Sign-in screen** - `127.0.0.1:47010` loaded in the app window, empty sign-in form.
8. **Sign-up form** - the sign-up screen with the throwaway address typed in.
9. **Local mail inbox** - the verification message open at `127.0.0.1:47026`.
10. **Verified home** - the signed-in home with no courses yet.
11. **New course form** - the course dialog filled in, before saving.
12. **Course page** - the created course with its lesson, after generation finishes.
13. **Course list before restart** - the list showing the course, with the window title visible.
14. **Nothing running** - the PowerShell output of the `Get-Process` / port check from section 8.2,
    empty after the app was closed.
15. **Course list after restart** - the same course title after starting the app again, plus the
    `desktop.log` line `database schema is current; migrations skipped` in the same shot if the
    screen allows it, otherwise a sixteenth shot of that log line.
16. **About or Help** - `Help -> About MyTutorOS` showing version `0.0.6`, proving which build the
    screenshots belong to.

## 13. What this run proves, and what it does not

Proved by this walk: the artifact installs on a machine without the repository; the bundled runtime
is complete enough to create a cluster, migrate it and serve the product; a learner account and a
course survive a restart; an uninstall leaves the data; the version on screen matches the artifact's
checksums.

Not proved by this walk: the auto-update round trip from `0.0.4` to this build (that needs a
published feed and is its own slice); Google sign-in (it needs a build with a public client ID);
macOS (no build exists yet); an install under a Windows account without a roaming profile; and
behaviour behind a proxy that intercepts `127.0.0.1`.

## 14. What was verified on the build machine before the clean-machine walk

This is what the artifact's build could prove on the machine that built it. It does not replace the
clean-machine walk; it removes the artifact's own uncertainty from it.

The table below is the **0.0.5** build and its numbers, kept as the last build that was exercised this
way. For **0.0.6** the build machine checked the artifact's manifest only: the installer's SHA-512
matched `latest.yml`, the uploaded asset sizes matched the release folder, and the published feed's
`latest/download/latest.yml` serves 0.0.6. No silent install, smoke run or startup timing was made on
0.0.6 before this record was written, so the install, first-start and uninstall timings in sections 3,
5 and 10 are still 0.0.5 figures.

| Check | Command or method | Result |
| --- | --- | --- |
| Silent install into a scratch folder | `MyTutorOS-Setup-0.0.5.exe /S /D=D:\temp\s1-verify\app` | exit 0 in 30 s; `MyTutorOS.exe`, `Uninstall MyTutorOS.exe` and `resources\runtime\runtime.7z` present |
| Packaged app loads | `MyTutorOS.exe --smoke-test` | `{"smoke":"passed", ...}`, 8/8 checks, exit 0 |
| First start on a home that never existed | `--user-data-dir=<scratch>` with `MYTUTOROS_HOME=<scratch home>` | 0.75 min to a live web page; `home.json` `created_with` `0.0.5`; `creating the local database cluster`; `applying database migrations`; API 401; web 200 |
| Account through the product's own API | `POST /api/v1/auth/signup`, mail read from `:47026`, `POST /api/v1/auth/verification/confirm` | 201, verification mail `My Tutor OS verification`, 200, sign-in 200 with `email_verified: true` |
| Clean exit | close the window, then `Get-Process`, `Get-NetTCPConnection` | exit 0, no `MyTutorOS`/`postgres`/`mailpit`, no desktop ports, no `postmaster.pid` |
| Restart on the same home | start again, poll | 0.12 min; `database schema is current; migrations skipped`; `home.json` `created_at` unchanged; the same user id signs in, `email_verified: true` |
| Silent uninstall | `Uninstall MyTutorOS.exe /S` | exit 0 in 8.5 s; program folder and Apps entry gone; data home (1,617 files in `pgdata`) and extracted runtime kept |

Not verified on the build machine: that a course created through the UI survives a restart (the
account did, through the API); the wizard screens and their screenshots; SmartScreen on a fresh
download; and any machine other than this one. Those are the clean-machine walk's job.
