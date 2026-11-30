# S1 clean-machine walk: blocked before step 1

**Status: no walk was run.** There is no Windows machine available that has never had this
repository, so the four requested times do not exist. Nothing below is a measured product result,
and nothing was installed to stand in for one.

- Requested: prove S1 (a stranger can install `0.0.5` on a Windows machine that never had the repo)
  by following `docs/operations/install-clean-machine.md` and recording install, first-paint, stop
  and warm-start times, with pass/fail per step.
- The brief's own rule: *"do not simulate a clean install on the dev machine."*
- Found: the only reachable Windows machine is the build machine, and it is running the product
  right now. The search for another one is in section 3.

## 1. The artifact is real and matches its record

Checked on 2026-11-30 from `D:\temp\releases\0.0.5\` (the folder PR #222 names):

| Check | Result |
| --- | --- |
| `MyTutorOS-Setup-0.0.5.exe` present | 193,280,649 bytes |
| SHA-256 | `5A4B440DEBC412C0ED097218040F22928F0691188559D90FC887290B75028038` |
| Runbook's expected SHA-256 | `5a4b440debc412c0ed097218040f22928f0691188559d90fc887290b75028038` |
| `SHA256SUMS.txt` in the same folder | agrees |
| `latest.yml`, `.blockmap` | present |

So the blocker is not the artifact. The artifact is the one PR #222 published and this runbook
describes.

## 2. Why the build machine cannot be the test machine

The harness's own preflight, run against this host
(`raw/preflight-on-dev-machine.txt`):

```
== Preflight (read-only)
  [PASS] Windows x64 - SON-HOANH Microsoft Windows NT 10.0.22631.0 x64=True
  [PASS] RAM >= 4 GB - 15.9 GB
  [PASS] Free disk on C: >= 1.6 GB - 93.1 GB
  [FAIL] Desktop ports free - 127.0.0.1:47432 pid 26516; 127.0.0.1:47026 pid 26604; 127.0.0.1:47025 pid 26604; 127.0.0.1:47011 pid 4372; 127.0.0.1:47010 pid 16116
  [PASS] Installer present - D:\temp\releases\0.0.5\MyTutorOS-Setup-0.0.5.exe
  [PASS] Installer SHA-256 matches the runbook - 5A4B440DEBC412C0ED097218040F22928F0691188559D90FC887290B75028038
  [PASS] SHA256SUMS.txt agrees - 5a4b440debc412c0ed097218040f22928f0691188559d90fc887290b75028038
  [FAIL] Machine has never run MyTutorOS - data home=True, program=True, runtime=True
  [FAIL] Machine has never had this repository - present
```

The machine has the repo, the app's data home, the installed program and the runtime cache, and 18
`MyTutorOS`/`postgres`/`mailpit` processes from earlier test work. A fresh `--user-data-dir` on it
would prove a fresh *profile*, not a machine that never had the repo, so it cannot produce S1
evidence.

## 3. What the search for a clean machine covered

`raw/machine-probe.txt` is the full transcript. Summary:

| Candidate | Found | Why it cannot be used |
| --- | --- | --- |
| Local VM through this bot's desktop tools | none | `vm_exec` refused this turn: *"You have no Local VM or Self-hosted VPS desktop in this turn, so there is nowhere to run a command."* Settings agree: no private desktop is registered (`desktops.privateDesktop` is `{}`) and no Boat key is set. |
| Hyper-V on this laptop | not installed | `virtmgmt.msc` absent, `vmms` service absent. Reading the feature state itself fails: *"The requested operation requires elevation."* This shell is not elevated. |
| Windows Sandbox | absent | `C:\Windows\System32\WindowsSandbox.exe` does not exist. |
| VirtualBox / VMware / QEMU | absent | no `VBoxManage`, `vmrun` or `qemu-system-x86_64`. |
| Windows containers via Docker | impossible | Docker is `OSType=linux` (28.4.0). A Linux container cannot run an NSIS Windows installer or an Electron GUI. |
| WSL | Ubuntu, stopped | Linux, not Windows. |
| A Windows image to boot | none | 0 `.iso`/`.vhdx`/`.ova` files under `D:\downloads`, `D:\` (two levels) and the user's Downloads. |
| Cloud CLI to make a VM | none | `az`, `aws`, `gcloud`, `doctl` all absent. |
| A second physical PC | not reachable | No other Windows host is exposed to this session. |

Result: **the only Windows machine in reach is the one that built the artifact.**

## 4. Exactly what is missing

A **Windows x64 desktop** (Windows 10/11, 4 GB RAM, ~1.6 GB free disk, five free ports on
`127.0.0.1`) that has never had this repository, which I can drive for about an hour: install,
sign in, create one course, close, reopen.

Not missing: the installer, the runbook, the checks, or the measuring code.

## 5. The smallest decision that unblocks it

One of these, in the order I would pick them:

| Option | What it needs from you | Cost | Time to first number |
| --- | --- | --- | --- |
| **A. Cloud Windows VM** (Azure/AWS/GCP, Windows 11 or Server 2022 with Desktop Experience, 2 vCPU / 4 GB) | a cloud account I can use, or a credential; spend approval for one hour | roughly $0.20–1.00 for the hour, depending on region and licence | about 45 minutes after access |
| **B. Hyper-V on this laptop** | admin elevation once, a reboot, and a Windows 11 ISO (about 5.5 GB, Microsoft evaluation image) | no money; the laptop is unusable during the reboot | about 1.5–2 hours, and the reboot interrupts whatever else runs here |
| **C. A second physical PC** | access to a Windows machine that has never had the repo | none | about 30 minutes once it is reachable |

Option A is the one I recommend: it is the only one that does not disturb this machine or require a
reboot, and one hour of a small VM covers the walk with room for a retry. A Linux VM would not
work: the installer is Windows-only.

Whichever is chosen, the run is the same, and section 6 makes it short.

## 6. What is ready, so the run is one command

`desktop/scripts/s1-clean-walk.ps1` measures the walk instead of leaving it to a stopwatch. It
starts the real installer and the real app, watches them, and writes a record. It never fills a
number it did not observe: anything it cannot see is written as "not observed".

| Time | Start | End | Why this definition |
| --- | --- | --- | --- |
| Install | installer process start | installer process exit, code 0, `MyTutorOS.exe` + uninstaller + `runtime.7z` present | In wizard mode the human clicks, so the number includes the clicks; `-SilentInstall` gives the machine-only floor. |
| First paint | app process start (`StartTime`) | `desktop.log` line `MyTutorOS is running at http://127.0.0.1:47010`, with `/signin` answering 200 and a PNG of the window captured at that instant | The app writes that line immediately before it loads the product page into the window, so it is the app's own "the product is ready" moment; the PNG is the visual check that the window shows the product and not the splash. On a first start the number includes the one-time runtime extraction, `initdb` and the migrations. |
| Stop | `WM_CLOSE` to the main window | app, `postgres` and `mailpit` all gone, five ports free, `postmaster.pid` removed | Matches runbook section 8.2; a leftover process or port is a failure, not a footnote. |
| Warm start | a later app process start | the same ready line, on the same data home, plus `database schema is current; migrations skipped` | The harness fails if the migrations-skipped line is absent, so a restart that rebuilds anything cannot pass. |

Why "the ready line" is a fair proxy for the visible product: the build that instruments its own
startup (#226, newer than `0.0.5`) logs, on this machine, `web-loaded` at 16,157 ms, `first-paint`
at 16,223 ms and `window-shown` at 16,225 ms — 68 ms between the page being available and the
window being on screen. `0.0.5` predates that instrumentation, so its own log stops at the ready
line; the PNG taken at that moment is what proves the window had switched to the product. Treat the
number as the app's own ready moment, accurate to about a tenth of a second on this hardware, not as
a browser paint metric.

The sign-in and course times are human actions, so `-Phase manual` times them with two Enter
prompts and marks them `source=operator` in the record.

Usage on the clean machine (PowerShell 5.1, nothing else installed):

```powershell
# with MyTutorOS-Setup-0.0.5.exe and SHA256SUMS.txt in the current folder:
.\s1-clean-walk.ps1 -Phase preflight -Installer .\MyTutorOS-Setup-0.0.5.exe   # refuses a dirty machine
.\s1-clean-walk.ps1 -Phase all       -Installer .\MyTutorOS-Setup-0.0.5.exe   # the walk, with prompts
```

It writes `results-<stamp>.md`, `results-<stamp>.json` and `raw/` (the window PNGs plus desktop,
api, worker, web, postgres and migrate logs, ports and processes) under
`%USERPROFILE%\s1-clean-walk`.

### What was exercised on this host, and what was not

| Part | Exercised | Evidence |
| --- | --- | --- |
| Preflight, including the hash and the "never had the repo" guard | yes | refused this host, `raw/preflight-on-dev-machine.txt` |
| Record writer (`results-*.md`, `results-*.json`, raw log copy) | yes | a record was produced and removed again; it is not committed because the copied logs belong to this machine's real data home |
| Window capture | yes | a PNG of the running app window was taken and opened; the capture helper is the one in the harness |
| Install, first start, stop, warm start | **no** | running them here would install over this machine's real data home — exactly the simulation the brief forbids. They stay unproven until a clean machine exists. |

The report below is what the finished run fills in:

| Runbook section | Result |
| --- | --- |
| 2 Prerequisites | |
| 3 Install | |
| 4 Paths and data home | |
| 5 First start | |
| 6 Migration and services | |
| 7 Account and one course | |
| 8 Restart, data intact | |
| 12 Screenshots (16) | |

## 7. Runbook step status: not run

No step was executed on a clean machine, so no step is a pass. For the record, the walk's steps
and their state:

| Runbook step | State |
| --- | --- |
| 2. Ports and prerequisites | not run on a clean machine (the probe ran on the build machine only) |
| 3. Verify hash, SmartScreen, wizard, folder page, finish page | not run |
| 4. Default paths used | not run |
| 5. First start: extraction, cluster, migrations, API/worker/web, product | not run |
| 6. `home.json`, migration lines, API 401, web 200, no traceback | not run |
| 7. Sign up, verification mail, one course | not run |
| 8. Close, nothing left, reopen, course still there | not run |
| 9. Upgrade from the feed | not run (out of the brief's walk) |
| 10. Uninstall keeps data, rollback | not run (out of the brief's walk) |
| 12. Sixteen screenshots | none taken: every shot must be of the clean machine |

## 8. Defects

| Severity | Defect | Status |
| --- | --- | --- |
| — | None observed | No run happened. This section stays empty until a real walk produces a failure. |

Two known facts that are **not** defects, so a later reader does not read them as new ones:

- The installer is unsigned, and SmartScreen's *Windows protected your PC* is the documented
  behaviour of this build (runbook, preamble). It is a release-readiness gap tracked separately,
  not a walk failure.
- The build machine currently has 18 desktop-stack processes and five busy ports from earlier test
  work. That is host state, not a product defect; it is also the reason this host cannot host the
  walk.

## 9. Raw output

| File | What it is |
| --- | --- |
| `raw/preflight-on-dev-machine.txt` | the harness refusing this host, with the artifact checks that passed |
| `raw/machine-probe.txt` | the read-only machine search: OS, hypervisor, VM tools, containers, images, cloud CLIs, ports |
| `probe.ps1` | the probe itself, rerunnable on any machine |
| `desktop/scripts/s1-clean-walk.ps1` | the harness that produces the record above |

## 10. What this document is not

It is not S1 evidence and it does not claim the product installs. It is the proof that the run
could not be made on the machine in front of me, plus the instrument that makes the next attempt
short.
