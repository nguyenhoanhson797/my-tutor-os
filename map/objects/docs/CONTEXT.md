# map/objects/docs — docs cluster

**Scope:** documentation/catalog nouns: the `docs/` shelves, the generated `agent/` manifest
map, and the contract/catalog files. Cards here are **frontmatter-only stubs** (`status: stub`)
until an editor fills them; the `docs/` area contract is `docs/CONTEXT.md`.

## Cards (stubs)

| Card | Noun | Owning area |
|---|---|---|
| `docs-shelves.md` | blueprint/contracts/operations/design/evidence/reference shelves | `docs/` |
| `agent-manifest.md` | generated manifest of agent-related paths | `agent/MANIFEST.md` |
| `contracts-and-catalog.md` | wire contracts and synced A2UI catalog pair | `docs/contracts/` |

## Rules

- Stubs are placeholders, not claims. Filling one follows `map/objects/CONTEXT.md`, cites
  `path:line`, sets `verified`/`commit` where appropriate, and regenerates
  `python -I map/_tools/index.py map/objects/docs`.
- Remember the intentional generated/paired files: `agent/MANIFEST.md` is generated from git;
  `docs/contracts/a2ui-standard-catalog.json` pairs with the backend copy; web generated
  contracts/tokens are never hand-edited. Cards must say so once filled.
- `docs/landing/` is review screenshots, not the site; `landing/` is a product cluster card.
