# Upload round-trip proof (S1 exit check 2)

**Slice:** desktop uploads — local storage and a local scanner.
**Check:** a learner can attach a file and it survives a restart; upload by file picker and by
drag and drop; the file is on local disk; it is still present after a restart.
**Verdict:** PASS for the upload, the on-disk object, the database row and the restart, on both
storage modes. PASS for approval and download in the desktop (local storage + local scanner)
configuration, proven by an integration test that boots the real app twice. Not run on this
machine: a click-through inside the packaged desktop app, and ClamAV approval on the developer
stack (the container needs about 4 GiB; this machine had less).

## What "survives a restart" means

A restart replaces every in-memory thing the upload used: the API process, its SQLAlchemy engine
and connection pool, its signing key, and the storage object itself. The two things that must
still be there afterwards are:

1. **The object bytes**, under the directory the deployment configured, at the key the row names
   (`quarantine/<tenant_id>/<asset_id>`).
2. **The `platform_assets` row**, with the same `id`, `object_key`, `sha256`, `size_bytes` and
   `status`, in PostgreSQL.

If either is missing, the file is lost even though the upload answered 201. The integration test
below therefore rebuilds a new engine and a new app over the same database and directory; the
developer-stack recipe stops and starts the whole stack.

## Where the bytes live

| Deployment | Configured by | Object path |
| --- | --- | --- |
| Desktop (local storage) | `PLATFORM_ASSET_STORAGE=local`, `PLATFORM_ASSET_LOCAL_DIR=<home>/assets` | `<home>\assets\quarantine\<tenant_id>\<asset_id>` |
| Developer stack (S3-compatible) | `PLATFORM_S3_ENDPOINT_URL`, `PLATFORM_S3_BUCKET` | Docker volume `my-tutor-os-local_minio_data`, bucket `<PLATFORM_S3_BUCKET>`, key `quarantine/<tenant_id>/<asset_id>` |

The desktop home is `%APPDATA%\MyTutorOS\home` unless `settings.json` names another folder. The
asset file has no extension; its name is the asset id, and the MIME type is in the row. MinIO
inlines objects of this size into `xl.meta` (the 67-byte fixture's PNG signature was found there);
larger objects get a `part.1` next to it.

The row is `platform_assets`: `id`, `tenant_id`, `owner_id`, `object_key`, `filename`,
`mime_type`, `size_bytes`, `sha256`, `status`, `created_at`. A personal tenant stores
`owner_id = <user>`; an organization workspace stores `owner_id = NULL` and the tenant owns it.

## What was observed

Date: 2026-11-29. Developer stack: `pwsh monolith/runtime/mtos.ps1 start` from
`C:\Users\LENOVO\Desktop\my-tutor-os`, API on 127.0.0.1:58000, web on 127.0.0.1:53000.

Uploaded a 67-byte PNG with `X-Filename: s1-proof.png` as a verified personal account:

| Field | Value |
| --- | --- |
| asset id | `dae176b9-e128-4384-b469-34a279c1aa5e` |
| tenant id | `84f19b55-7ca6-47fa-8ba2-f2c7fb255e8c` |
| object key | `quarantine/84f19b55-7ca6-47fa-8ba2-f2c7fb255e8c/dae176b9-e128-4384-b469-34a279c1aa5e` |
| filename / type / size | `s1-proof.png` / `image/png` / 67 |
| sha256 (row, object, payload) | `ebf4f635a17d10d6eb46ba680b70142419aa3220f228001a036d311a22ee9d2a` |
| status at upload | `quarantined` |
| scan request | 202, job `e36277c4-8eb0-4993-b3f8-b921fe97641e` |

`POST /api/v1/assets` answered 201, `POST /api/v1/assets/{id}/scan` answered 202 on the next
request, and reading the object through the S3 API returned the same 67 bytes and the same
sha256. On this machine the scan job then failed with `worker_failed` because ClamAV was not
running (see "Not verified here").

After `mtos.ps1 stop` and `mtos.ps1 start` (the whole stack, including MinIO and PostgreSQL,
stopped and started again), the same account signed in and read the same values:

| Read after the restart | Result |
| --- | --- |
| `GET /api/v1/assets?mine=true` | 200; the asset is listed with `status: pending` (the public name for `quarantined`) |
| `platform_assets` row | same id, tenant, `object_key`, filename, size 67, `status: quarantined`, same sha256 |
| S3 read of the same key | 67 bytes, sha256 `ebf4f635…9d2a`, identical to the upload |
| `GET /api/v1/assets/<id>/content` | 404, because the asset is not approved (no ClamAV on this machine) |

The object is still in the Docker volume `my-tutor-os-local_minio_data` and the row is still in
PostgreSQL; nothing in the restart re-created or re-uploaded either.

## Reproduce it

### Developer stack

```powershell
pwsh monolith/runtime/mtos.ps1 start
```

1. Open http://127.0.0.1:53000, sign up, and verify through the local inbox at
   http://127.0.0.1:58025 (the verification mail carries the link).
2. Create a course, open Studio → **Assets**, and either choose a file or drop one on the dialog.
   The control shows **Scanning**; with ClamAV up it then shows **Approved**. Without ClamAV the
   upload is still stored and listed as `pending`, and the scan job fails with `worker_failed`
   (see below).
3. Note the asset id in the dialog (or the network response) and check the store:

```powershell
docker volume inspect my-tutor-os-local_minio_data --format '{{.Mountpoint}}'
# /var/lib/docker/volumes/my-tutor-os-local_minio_data/_data  (inside the Docker VM)
```

4. Stop and start the whole stack, sign in again, and open the course. The asset library still
   lists the file, and once the asset is approved `GET /api/v1/assets/<id>/content` returns the
   same bytes.
5. Confirm the row:

```sql
select id, tenant_id, object_key, filename, size_bytes, status, sha256
from platform_assets where id = '<asset id>';
```

If you want the scan to approve the upload on this stack, ClamAV has to be running first
(approximately 4 GiB of RAM):

```powershell
& 'C:\Users\LENOVO\Desktop\my-tutor-os\monolith\runtime\Invoke-Compose.ps1' up -d --wait --wait-timeout 420 clamav
```

Without it, the upload, the object and the row are still real, but the asset stays `quarantined`
and the content route answers 404 by design.

### Desktop (the S1 surface)

1. Launch the desktop app. Uploads go to `%APPDATA%\MyTutorOS\home\assets`, scanned by the local
   format/size scanner; no MinIO, ClamAV or network is involved.
2. Studio → Assets → choose a file, then drop a second file on the same dialog.
3. Both files appear approved; check
   `%APPDATA%\MyTutorOS\home\assets\quarantine\<tenant_id>\<asset_id>`.
4. Quit the app completely, reopen it, sign in, open the course: the files are still there.

## Upload entry points and their desktop status

| Entry point | Picker | Drag and drop | Desktop status |
| --- | --- | --- | --- |
| Studio → Assets dialog (`AssetLibraryDialog`) | yes | yes | works |
| Studio → Course tab → cover (`CoverUpload`) | yes | yes | works |
| Studio → lesson block inspector, image / file / video (`mediaEditors`) | yes | yes | works |
| Sharing & portability → course package import (`PackageWorkspace`) | yes | yes | works (`.coursepkg`, `application/zip`, package validator) |
| Settings → service preview (speech to text) | yes | no | not an asset upload; sends audio to the configured provider |

Both the picker and the drop surface end in `uploadAsset(file)` (`web/features/studio/api.ts`):
the picker's `onChange` and the drop handler's `onFiles` both call `useAssetUpload.upload`, which
posts `POST /api/v1/assets` and then `POST /api/v1/assets/{id}/scan`. The drop helper refuses
folders and text drags before anything is sent (`shared/upload/assetDrop.ts`,
`shared/upload/useAssetDrop.ts`).

## Tests and commands

```text
# backend assets suite, offline (storage, scanner, wiring, package)
cd monolith/application
python -m pytest tests/platform/assets -q
# 96 passed, 18 skipped

# the same suite against real PostgreSQL, with the developer stack up for the live S3 test
python -m pytest tests/platform/assets -q -m integration
# 11 passed, 1 skipped

# identity, after the two confirm routes commit before returning
python -m pytest tests/platform/identity -q -m "not integration and not redis_integration"
# 34 passed, 14 skipped, 1 xfailed
python -m pytest tests/platform/identity -q -m "integration and not redis_integration"
# 15 passed
```

The live S3 test in the integration run needs the developer stack's MinIO reachable; with the
stack down it fails on an unreachable endpoint rather than skipping.

`tests/platform/assets/test_local_upload_flow.py::test_approved_asset_survives_an_api_restart`
uploads through HTTP, runs the scan worker, reads the content, then builds a **new engine, new
session factory, new app and new storage object** over the same schema and directory and reads
the same asset id, row, listed entry and bytes again. It fails if the object only lived in the
first process.

## Gaps found and fixed

1. **The scan request could answer 404 for an upload that had just answered 201.** The session
   dependency commits after the response is sent, and the studio posts `/scan` the moment the
   upload response lands. On the running stack this was reproduced: 201, then 404 `not_found`;
   the same scan a minute later answered 202. `POST /assets` now commits before returning.
2. **The same ordering made a just-confirmed email look unverified for about 0.3 s.** Measured
   on the stack: the confirm answered 200, `GET /auth/session` said `email_verified: false` at
   +0.037 s and true at +0.306 s. `/auth/verification/confirm` and `/auth/recovery/confirm` now
   commit before returning, so the next request (session read, upload, sign-in) sees the change.
3. **The developer stack could not upload at all on a machine whose object-store port is
   excluded by Windows.** `mtos.ps1 start` brought up Postgres, Redis and Mailpit only, while
   `platform.env` configures an S3 endpoint, so the API booted with an object store that was not
   running; the configured MinIO port was also inside an excluded range (59275–59374). The port
   resolver and the `MTOS_S3_PORT` pass-through landed in #217; this change makes `start` also
   bring MinIO up when `platform.env` configures an S3 endpoint, names it in the compose failure
   message, prints the ClamAV command when scans would otherwise wait, and shows ClamAV in
   `status`.

## Not verified here

- A click-through inside the packaged desktop app: this machine has no installed build, and
  building/running the desktop app was outside this check. The desktop configuration (local
  storage + local scanner) is covered by the integration test, which uses the same app factory,
  storage class and scanner class the desktop starts.
- Approval on the developer stack: ClamAV was not started (about 4 GiB needed; 1.8 GB free).
  The scan job is recorded as `worker_failed`, the asset stays `quarantined`, and the content
  route answers 404, which is the documented fail-closed behaviour.
- A browser-driven drag from Windows Explorer into the desktop window. The drop path is covered
  by component tests (`web/tests/studio/asset-drop.spec.tsx`) that dispatch a file drop and
  assert the same `POST /assets` as the picker, and by the entry-point table above.

## Evidence to photograph for S1

1. **Picker:** Studio → Assets dialog with the file picker open (or the chosen file shown) and
   the upload control in its `Scanning` or `Approved` state.
2. **Drag and drop:** the same dialog with a file held over the drop surface, showing the drop
   highlight and the "Drop to upload" line, then the approved asset in the course after the
   restart.
