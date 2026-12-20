# Live host memory upgrade (e2-micro to e2-small)

Status: **prepared, not executed.** The owner performs the machine-type change and the
purchase. Nothing in this document has been applied to the live host.

This note exists because the live host runs the marketplace stack in 953 MB of RAM, and
that is smaller than the memory its own container limits allow. The evidence is in the
next section, taken read-only with `free`, `/proc/meminfo`, `docker inspect` and the
cgroup files under `/sys/fs/cgroup`.

## 1. Why: measured, not estimated

### Host

| Reading | Value |
|---|---|
| Total RAM | 953 MB |
| Used | 488-496 MB across six samples over 60 s |
| Available | 456-476 MB |
| Buff/cache | ~490 MB |
| Swap total / used | 2048 MB / **365 MB** |
| Load average | 0.39 / 0.31 / 0.24 (2 vCPU) |
| Uptime | 17 days |

Swap in use on an otherwise idle box is the signal: pages were pushed out because they
did not fit, not because the machine was busy.

### Containers (limits and reality)

Limits are declared in the deployed compose file and confirmed per container with
`docker inspect` (`HostConfig.Memory`):

| Service | Limit | Actual (cgroup `memory.current`) | Share of limit |
|---|---|---|---|
| api | 384 MB | 33.2 MB | 7.6% |
| postgres | 256 MB | 42.2 MB | 15.7% |
| caddy | 64 MB | 18.2 MB | 21.3% |
| redis | 64 MB | 14.1 MB | 5.6% |
| **Total** | **768 MB** | **107.7 MB** | 14.0% |

The containers are not the problem at steady state; they use 108 MB of the 768 MB they
are allowed. The problem is the arithmetic of the ceilings plus the host's own overhead.

### Host processes outside Docker

The largest non-container residents, by RSS: OpenTelemetry collector 55 MB, dockerd
46 MB, systemd-journald 29 MB, containerd 28 MB, multipathd 27 MB, OS Config agent
21 MB, PackageKit 20 MB, sshd 16 MB, guest agent 14 MB. Roughly **260 MB** in total.

### The arithmetic that does not fit

```
container limits   768 MB
host overhead      260 MB
-----------------------------
required worst case 1028 MB   on a 953 MB machine
```

Even with every container at its ceiling, the box is overcommitted by ~75 MB before the
kernel, page cache and swap enter the picture. `vm.overcommit_memory` is `1`, so the
kernel allows the allocation and the shortfall is paid in swap and in page-cache
eviction, which is what a 365 MB swap footprint on an idle host looks like.

This is the mechanism behind the intermittent `503` on `/api/v1/health/integrations`.
That route probes the database with a 1 s deadline; when the API's pages have been
evicted to swap the probe can miss its deadline while `/api/v1/health` (which does not
touch the database) still answers `200`. The fix is more memory, not a code or config
change to the probe.

## 2. Which machine type

**e2-small (2 vCPU shared, 2 GB) is the first step.** e2-medium is not needed.

The decision rule was: use e2-small if measured steady use fits with headroom.
Measured steady use is 495 MB of 2048 MB, or 24%:

```
e2-small   2048 MB
  - container limits   768 MB
  - host overhead      260 MB
  ---------------------------------
  headroom            1020 MB   (50% of the machine)
```

That is a 2.1x increase in RAM over today, and it clears the overcommit by ~1 GB, which
is enough to keep the 1 s database probe off the swap path while leaving the API's 384 MB
ceiling untouched.

e2-medium (4 GB) would leave ~3.0 GB headroom. It is the fallback if, after the upgrade,
the integrations probe still flaps under load: that would mean the constraint is CPU or
I/O rather than memory, and the next step is a bigger box, not a bigger container limit.

## 3. The runbook

Preconditions, all read-only checks:

- A recent database backup exists and the restore drill has been run
  (`docs/operations/restore-drill.md`).
- The instance is in `us-central1-c`, which offers both e2-micro and e2-small.
- Note the boot disk name and the current machine type before starting, so the rollback
  in step 7 has an exact target.

Steps:

1. **Stop the stack gracefully**, from the deploy directory on the host:
   `docker compose -f compose.market.yaml stop`, then confirm with
   `docker compose -f compose.market.yaml ps` that nothing is `Up`. Stopping before the
   VM stop means PostgreSQL shuts down cleanly instead of being killed.
2. **Stop the instance** (`gcloud compute instances stop <instance> --zone us-central1-c`).
   Wait for the status to read `TERMINATED`.
3. **Change the machine type**
   (`gcloud compute instances set-machine-type <instance> --zone us-central1-c --machine-type e2-small`).
   This does not touch the boot disk, the data disks or the network interface. A static
   external address stays attached to the instance resource, so the hostname and DNS
   records keep working; do not release or reassign the address at any point.
4. **Start the instance**
   (`gcloud compute instances start <instance> --zone us-central1-c`) and wait for SSH.
5. **Confirm memory, before starting the stack**: `free -m` should report ~1980 MB total
   and near-zero used swap. If it still reports 953 MB the type change did not apply and
   you should stop here rather than start the stack on the old size.
6. **Start the stack**: `docker compose -f compose.market.yaml up -d`, then confirm
   `ps` shows all four services `Up` and `healthy`, and check
   `curl -fsS https://<public host>/api/v1/health` then
   `curl -fsS -o /dev/null -w '%{http_code}' https://<public host>/api/v1/health/integrations`.
   Run the integrations probe in a short loop (for example 20 calls, 5 s apart) rather
   than once: the failure is intermittent, so a single `200` proves nothing.
7. **Rollback**, if the upgraded instance does not come up or the probe gets worse: stop
   the stack, stop the instance, `set-machine-type` back to `e2-micro`, start, start the
   stack. Rollback is the same three commands with the old type, and it is safe because
   the disk and the address were never changed.

### Container limits

**Change nothing in the same window.** The 768 MB of limits is not what is failing; the
machine being smaller than the sum of those limits is. Raising `mem_limit` while the box
is still 953 MB would make the overcommit worse, and lowering it after the upgrade would
throw away the headroom the upgrade was bought for. Keep 64/384/256/64 and revisit only
with post-upgrade measurements.

### Expected downtime

Plan for **10-15 minutes**: graceful stack stop, VM stop, type change, VM start, stack
start, health checks. The dominant term is the stack's own start, which waits on
PostgreSQL, Redis and the API health checks. Every one of those minutes is user-visible:
during the window the site answers nothing.

## 4. Deployed compose differs from the repository

While measuring, the deployed compose file was compared with
`monolith/deploy/compose.market.yaml` in this repository. They are **not the same file**:
the deployed copy carries four `mem_limit` lines (64m caddy, 384m api, 256m postgres,
64m redis) and 227 lines; the repository copy has no `mem_limit` at all and 200 lines.

So the memory ceilings that this whole document is about are **not in version control**.
Anyone reading the repository sees a stack with no limits. That discrepancy is worth
fixing on its own, as a small change reviewed against the deployed file rather than
guessed at, and it is deliberately **not** fixed here: the deployed copy may carry other
host-specific edits that a blind copy would lose.

## 5. Price

Read from a third-party mirror of the Google Cloud price sheet (`gcloud-compute.com`,
last updated 2026-12-20) for **us-central1**, because the official pricing page did not
render its machine-type table to a readable form and no billing invoice was consulted:

| Machine type | Hourly | Monthly |
|---|---|---|
| e2-micro (today) | free-tier eligible | $0 within the free tier |
| e2-small | $0.0168 | $12.23 |
| e2-medium | $0.0335 | $24.46 |

Status of that number: **unverified against an invoice or the Cloud Billing console.**
Treat it as an estimate of the order of magnitude (a few dollars to low tens of dollars
per month) and confirm it on the billing page at purchase time.

One consequence worth stating plainly: **e2-micro is the free-tier type in us-central1.
Moving off it ends the free tier for this instance**, so the monthly figure above is new
spend, not a delta inside a free allowance.

## 6. What this document does not do

It does not resize anything, buy anything, change billing, or alter the host. It does not
name the instance, the zone's project, the address or the hostname in this file, since
this repository is public. The concrete identifiers live on the tracking item.
