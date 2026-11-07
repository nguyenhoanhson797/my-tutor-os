# Account lifecycle operations

## API and authority

`POST /api/v1/account/export` and `/account/delete` require authenticated
ownership, session-bound CSRF, exact origin, current password and `EXPORT` or
`DELETE` confirmation. The account page uses the shared product API client.
Exports omit identity/session credentials and provider settings. Upstream
SQLite exports use explicit columns from the audited session-store schema;
unknown databases fail closed rather than being exported wholesale.

`PLATFORM_DELETION_LEDGER_PATH` identifies a provisioned external append-only
file. An empty file is valid; a missing or malformed file is not. Place it
outside backups and `PLATFORM_AGENT_STATE_ROOT`, on independently retained
durable storage. File locking serializes concurrent appends. This local
implementation cannot protect against an administrator destroying or rolling
back that external volume. Do not claim immutable/WORM storage guarantees.

The ledger stores only subject UUID, deletion timestamp and completed store
markers. Keep records until all relevant snapshots expire, plus 30 days
(at least 60 days from deletion with the current 30-day snapshot policy).
There is deliberately no automated ledger compaction or deletion.

Deletion writes suppression first, before PostgreSQL or external-store
mutations. Failed database transactions therefore remain suppressed. Identity
and workers must check the ledger. The offline reconciler retries idempotently.
PostgreSQL completion is appended only after commit; incomplete instruction
classification does not receive an S3 completion marker.

## Inventory and retained instruction

Delete owned enrollments, progress, attempts, notes, learning commands, all
seven planner/profile/plan/memory/mastery tables, agent tasks and package
results. Cancel and fence jobs, clear payload/results, revoke memberships and
sessions, remove identity tokens, group membership and link redemptions.
Scrub subject-authored operational prose. Replace account identity with a
non-identifying disabled tombstone so organization attribution FKs survive.

Private S3 assets and SDK subject workspaces are purged. SDK paths are derived
by the agent storage mapping from tenant and user UUIDs, never accepted from a
request. Organization instruction and organization-owned assets survive.
Personal drafts are emptied. Published personal releases keep immutable hashes
and enter `pending_review`; required instructional assets are quarantined.
Other learners' pinned records are never cascade-deleted.

`guard_release` denies deleted personal creators' releases until a platform
operator explicitly classifies them. `retained_instruction` permits only
existing owned enrollment reads, never public access, new enrollment or export.
`takedown` denies reads and cannot silently be reopened. Classification is a
human declaration of non-personal instruction, not an automatic PII detector.
The course resolver must invoke this guard before ordinary grants.

## Staged objects and backups

Provision `PLATFORM_STAGED_OBJECTS_PATH` outside rollback snapshots. Register
exact subject/tenant-scoped keys before S3 puts. Unreferenced registered keys
expire within 24 hours or on subject deletion. Package sweeps cover the
post-handler cancellation window, using only explicit PostgreSQL membership
scopes `packages/{tenant}/{subject}/`. Referenced instructional keys survive.
Never sweep a whole bucket or infer deletion from arbitrary client prefixes.

Backup requires stopped access and workers. Capture PostgreSQL with `pg_dump`,
the serialized SDK workspace tree, and S3 objects in one offline interval.
The manifest records SHA-256 file checksums and 30-day expiry. Checksums detect
corruption, not an attacker replacing the manifest. Deployment must protect
snapshot confidentiality and integrity; encryption/key management is not
provided by these scripts.

Restore requires isolated empty SDK/S3 destinations, verifies the manifest,
restores all three stores, applies the CURRENT external ledger, discards caches,
and remains offline. Redis carries IDs only, never restored authority. The
script never automatically enables access or workers. PostgreSQL client tools
must be installed, or use the container adapter demonstrated in tests.

## Commands and limits

Run from the application root after importing the ignored runtime environment:

```powershell
.venv/Scripts/python.exe -m scripts.platform.health
.venv/Scripts/python.exe -m scripts.platform.lifecycle
.venv/Scripts/python.exe -m scripts.platform.orphan_sweep
.venv/Scripts/python.exe -m scripts.platform.backup_restore backup <new-snapshot>
.venv/Scripts/python.exe -m scripts.platform.backup_restore restore <snapshot>
.venv/Scripts/python.exe -m scripts.platform.retention --backup-root <root> --log-root <root>
```

Lifecycle/restore require maintenance mode. Backup/restore additionally require
explicit stopped-worker evidence; restore requires explicit cache-discard
evidence. Environment flags are operational assertions, not process fencing.
Deployment must enforce exclusive maintenance externally.

The retention command audits overdue 30-day snapshots and content-free logs,
returns nonzero when overdue, and never deletes untracked/user-created files.
Automated snapshot/log expiry scheduling is a deployment gap. S3 lifecycle
rules and operator-reviewed retained-instruction expiry are not provisioned.
No compliance or deployment-readiness guarantee is made.
