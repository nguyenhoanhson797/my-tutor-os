# docs — documentation shelf router contract

**Job:** Repository knowledge shelf: planning (blueprint), wire contracts, operating rules,
design notes, run evidence, reference material, compliance/legal and history. This file routes
shelves; it does not replace ADRs or source contracts.

## Inputs

- `docs/blueprint`
- `docs/contracts`
- `docs/design`
- `docs/operations`
- `docs/reference`
- `docs/compliance`
- `docs/evidence`
- `agent/tools/manifest.py`

## Shelves

- **Rules / Contract:** `docs/contracts/` (numbered API/agent/course contracts + A2UI catalog),
  `docs/compliance/`, `docs/legal/`, `docs/security/`, `docs/operations/` (runbooks, launch),
  `docs/testing-strategy.md`, `docs/testing-flake-register.md`.
- **Factory / reference:** `docs/blueprint/` (charter, PRD, roadmap, decisions, risk),
  `docs/reference/` (upstream source register, schemas, templates), `docs/design/` notes and
  mockups, `docs/architecture/`, `docs/product/`, `docs/deploy/`,
  `docs/desktop/`, `docs/implementation/`, `docs/exam/`.
- **Product evidence:** `docs/evidence/` (run captures; `web/scripts/a2ui-lab-check.mjs` writes
  `docs/evidence/a2ui-lab`), `docs/landing/` review screenshots (not the site — see `landing/`).
- **History/notes:** `docs/implementation/`, `docs/exam/`, `docs/architecture/`.

## Rules

- Keep one home per fact. `docs/contracts/a2ui-standard-catalog.json` is a paired copy of
  `monolith/application/mytutoros/platform/agent/a2ui-standard-catalog.json`; both change via
  `web/scripts/export-a2ui-catalog.mjs` (never one alone).
- `agent/tools/manifest.py` includes specific docs paths (`docs/exam/*`, several
  `docs/contracts/*`, operations/blueprint docs); moving or renaming them hits the generated
  `agent/MANIFEST.md` test.
- Some operations docs are stale (for example `docs/operations/CI.md` says workflows are
  manual-only while `ci.yml` triggers on `pull_request`); read the workflow file as the live
  contract and note drift rather than trusting an index blindly.
- `check-pr-decisions.tests.ps1` uses fixture paths under `docs/`; keep them when fixing fixture
  references.

## Check

From the repository root: `python -I map/_tools/links.py .` (all Markdown links and `Inputs`
paths resolve; `_archive/`, `_templates/` and dot-folders skipped). Also verify the shelf you
changed against its owner file/contract; there is no generated docs index today.
