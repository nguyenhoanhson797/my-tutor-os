# map — how to walk the system map

This is a System map of the `my-tutor-os` repository: a record library of nouns
(`objects/`), a short shelf of verbs (`processes/`), and a change-impact index (`effects/`).
`references/system-map.md` is the form reference; this file holds the local decisions.

## Walk

1. Root [`AGENTS.md`](../AGENTS.md) routes here; read [`map/AGENTS.md`](AGENTS.md) first.
2. Pick the cluster in `objects/CONTEXT.md` -> open its `CONTEXT.md` and generated `_index.md`
   -> open only the card you need. Cards cite the owning source; follow `See` to source.
3. For a movement, open `processes/CONTEXT.md` -> one process card.
4. Before changing something, open `effects/CONTEXT.md` and the cards it names; check each
   card's **Hits** / **Does not hit**, then read the owning source. If an index and a card
   disagree, fix the card (the card is closer to source), then regenerate its index.
5. For a new noun or movement, copy `_templates/object.md` or `_templates/process.md`, fill
   frontmatter (`_meta/schema.md`), cite `path:line`, and generate the cluster index.

## Universes

| Universe | Meaning |
|---|---|
| **live** | In force. Implement and cite against these. |
| **leftover** | Still present, no longer the main path. Touch only if that path is in scope. |
| **ghost** | Named or filed, not wired. Do not implement against these. |

Dead material older than the current paths is moved to tracked `_archive/` (copy, verify count
and hashes, remove original; never delete). `links.py` skips `_archive/`.

## Name collisions and leftovers

| Name / area | Universe | Meaning to state once |
|---|---|---|
| `monolith/application/mytutoros/platform/agent/` | live | The platform tutor agent (worker dispatch defaults to deepagents; `loop`/`tool_loop` and opt-in LangGraph are alternatives). Core product agent. |
| `agent/` at repo root | live (exam/map) | Entry map for the agent exam: README + generated `MANIFEST.md` + manifest/export tools. Not a copy of agent code. |
| `monolith/application/mytutoros/agents/` | leftover | Older capability-agent pipelines; platform agent does not use them; listed as legacy in the agent manifest. |
| `monolith/deploy/` | live | Production deploy stack used by `ci.yml` images job and `deploy-checks.yml`. |
| `deploy/` at repo root | leftover / ghost (Dead role) | Legacy self-host/device runtime for the absent three-service child repos; README says unused by the monolith; still referenced by `agent/tools/manifest.py` and some docs. Archived in a later, separate PR. |
| `landing/` | live product | Static public site served by Caddy in `monolith/deploy/compose.prod.yaml` and `compose.market.yaml`. |
| `docs/landing/` | live evidence | Review screenshots; not the site; referenced by `check-pr-decisions.tests.ps1`. |
| `docs/design/` | live reference + images | Design notes, mockups, old screenshots (older blue theme). |
| `monolith/application/web/features/design/` | live product | In-product design/A2UI override UI. |
| `monolith/application/.github/` | leftover for GitHub, live for tests | GitHub ignores nested workflows; `tests/test_release_workflow_guards.py` reads `docker-release.yml` and `pypi-release.yml`; `docker-release.yml` is dormant (no publishing). |
| `.gitignore` `/archive/` vs ICM `_archive/` | environment collision | `/archive/` is ignored and meant for a private Context Rail archive; it is not on `origin/main`. This PR uses tracked `_archive/` for dead repo material. Do not write private state into tracked `_archive/` or dead repo material into ignored `/archive/`. |
| `monolith/application/docs-for-user/` vs root `docs/` | live | Product-distributed CLI/operator docs vs repository blueprint/contracts/operations/evidence. |
| `monolith/application/artifacts/` | ghost (archived) | Old Dito preview screenshots/audits/notes; moved to `_archive/monolith/application/artifacts/`; no live referrers. |

## Local decisions (invariants broken on purpose)

- Product, factory and contract live side by side inside frozen paths (`web/scripts`,
  `web/contracts`, `web/tests`, `monolith/application/scripts`, `docs/evidence`). Moving them
  would break CI, Docker/compose, desktop staging and path-based tests, so area contracts make
  each job explicit instead.
- No numbered stages: code and services are concurrent; process cards describe real order
  without renaming folders. There is no `_shared/` tree; working factory shelves stay put.
- Only working-area `CONTEXT.md` contracts exist (~13 areas); leaf packages rely on cards and
  existing READMEs. **Check** is the existing command (CI/check-pr/tests), not a `check.md`.
- Intentional duplicates stay: `landing/brand` + `landing/fonts` copied from web public assets;
  `agent/MANIFEST.md` generated from git; the A2UI catalog exists in
  `docs/contracts/a2ui-standard-catalog.json` and
  `monolith/application/mytutoros/platform/agent/a2ui-standard-catalog.json` and is synced by
  `web/scripts/export-a2ui-catalog.mjs`; nested application `.github/workflows` stay for the
  test guard.
- Generated indexes are never hand-edited: `agent/MANIFEST.md`, web generated contracts/tokens,
  and `map/objects/*/_index.md` (only via `index.py`).
- `links.py` and `index.py` live in `map/_tools/` (copied from icm-architect, MIT), not at
  workspace root. `links.py` skips `_archive`, `_templates`, `raw`, `node_modules` and
  dot-folders, and ignores Markdown links that sit inside inline code spans (a local fix with
  a comment, so examples like `[link](url)` do not fail the walk); real links that contain a
  code span in their link text are still checked.

## Check (run from repository root)

```powershell
python -I map/_tools/links.py .
python -I map/_tools/index.py map/objects/product map/objects/domain map/objects/operations map/objects/docs
git diff --exit-code -- map/objects
```

CI runs the same three steps in the `backend` job of `.github/workflows/ci.yml`; locally they
take about two seconds. `links.py` exits 1 on a missing Markdown target or `Inputs` path;
`index.py` rewrites `_index.md` and the `git diff` fails if a committed index is stale.
