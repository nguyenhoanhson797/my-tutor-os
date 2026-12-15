# map/objects/domain — domain cluster

**Scope:** the platform domain nouns under `monolith/application/mytutoros/platform/`. Cards
here are **frontmatter-only stubs** (`status: stub`) until an editor touches that area and
fills the noun properly; the proposed names match `map/CONTEXT.md` and the proposal.

## Cards (stubs)

| Card | Noun | Owning area |
|---|---|---|
| `auth.md` | accounts, sessions, verification, roles | `monolith/application/mytutoros/platform/identity/` |
| `courses-learning.md` | courses, releases, lessons, mastery, progress | `monolith/application/mytutoros/platform/courses/`, `learning/` |
| `marketplace.md` | catalog listings, sharing, marketplace | `monolith/application/mytutoros/platform/catalog/`, `sharing/` |
| `memory-knowledge.md` | learner memory, notes, search, knowledge | `monolith/application/mytutoros/platform/memory/`, `search/` |
| `jobs-worker.md` | background jobs, dispatcher, worker | `monolith/application/mytutoros/platform/jobs/` |

## Rules

- Stubs are placeholders: do not cite a stub's Hits as if verified. When filling one, copy
  `map/_templates/object.md`, cite source `path:line`, set `verified`/`commit`, and regenerate
  `_index.md` with `python -I map/_tools/index.py map/objects/domain`.
- Products/services in `product/` describe the shipping surfaces; domain cards describe
  platform business nouns and their waterfalls (migrations, API routes, web screens, tests).
- Stay at noun resolution; do not create a card per module or speculative future domain.
