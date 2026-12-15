# map/objects — object-card contract

An object card is one durable noun someone will change, not a file and not an audit report.
Clusters group cards by how an editor asks (`product`, `domain`, `operations`, `docs`); each
cluster has its own `CONTEXT.md`, a generated `_index.md`, and its cards.

## Creating or filling a card

1. Copy `map/_templates/object.md` into the cluster with a kebab-case name.
2. Frontmatter per `map/_meta/schema.md`. Leave `status: stub` until you can fill the card;
   stub files may stay frontmatter-only with `title`/`description`/`entity`.
3. For a load-bearing card: write the one-sentence lead, **Why this shape** (the load-bearing
   why, not a field tour), **Shape** ending in `Citations: \`path:line\``, **Connected to**,
   **If you change this** with first-order **Hits** and **Does not hit** (name the obvious
   wrong next noun), **Surfaces**, and **See** pointing at the owning source.
4. Mark `status: verified` only with `verified: YYYY-MM-DD`, `commit: <sha>` and citations
   checked against that commit. If source drifts and you cannot re-check, use `stale`.
5. Regenerate the cluster index and run the link check:

```powershell
python -I map/_tools/index.py map/objects/product map/objects/domain map/objects/operations map/objects/docs
python -I map/_tools/links.py .
```

## Rules

- No card per file; card per durable noun/type. No speculative clusters or depth beyond the
  four clusters; no empty cluster. Do not copy as-built specs — cite source and state the why.
- One card per noun; cards may link each other from Connected to. A domain or docs stub is a
  placeholder, not a claim: fill it before relying on its Hits.
- Keep `_index.md` generated; never hand-edit it. `links.py` skips `_templates` and `_archive`.

## Clusters

| Cluster | Scope | Current state |
|---|---|---|
| `product/` | shipped surfaces and services | 7 load-bearing cards (verified 2026-12-15) |
| `domain/` | platform domain nouns | 5 frontmatter-only stubs |
| `operations/` | runtime, gate, deploy, CI, release | 5 load-bearing cards (verified 2026-12-15) |
| `docs/` | docs shelves, manifest, contracts | 3 frontmatter-only stubs |
