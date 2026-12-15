# `_archive/` — dead material kept for history

Nothing in `_archive/` is built, tested, imported or served. It exists so dead or superseded
material can leave the live tree without deleting history. Moves use **copy -> verify file
count and SHA-256 parity -> remove original**; nothing is deleted. `map/_tools/links.py` skips
`_archive/` by default (as it skips `_templates/`, `raw/`, `node_modules/` and dot-folders).

Do not confuse this tracked `_archive/` with the ignored `/archive/` in `.gitignore`, which is
reserved for a private Context Rail archive and is not part of this repository.

## Archived trees

| Old path | Archived path | Reason | Date | Referrer check / removal record |
|---|---|---|---|---|
| `monolith/application/artifacts/` | `_archive/monolith/application/artifacts/` | Dead preview/review material: old Dito preview screenshots, audits, notes and research; last touched 2026-11-19; four broken internal image links; no product, CI, test or script consumer. | 2026-12-15 | Repository-wide search found no references outside the folder itself (`git grep`/`rg` over agent manifest, tests, workflows, scripts, docs); `agent/tools/manifest.py` did not list any file under it. Original removed after copy; 206 files and all SHA-256 hashes matched before removal. Internal links in `dito-preview/prototype-qa.md` stay broken-but-archived and are not checked because `links.py` skips `_archive/`. |
| `deploy/` | `_archive/deploy/` | Legacy root self-host/device runtime for the removed three-service child repos (`mytutoros-api`, `mytutoros-agent`, `mytutoros-web`); no product, CI, test or script consumer. | 2026-12-15 | Removed the `deploy/selfhost/postgres-init/01-agent-db.sql` entry from `agent/tools/manifest.py` and regenerated `agent/MANIFEST.md`; removed `/deploy/local/` entries from `.gitignore`; updated docs, map and area contracts to `_archive/deploy/` or `monolith/deploy/`; confirmed no root CI workflow, test or script reads root `deploy/` (the `deploy/local` tests are not in root CI). Original removed after copy; 12 files and all SHA-256 hashes matched before removal. |

## Not archived here (follow-ups)

- No live product, factory or contract path is archived in this PR; those paths remain frozen.
