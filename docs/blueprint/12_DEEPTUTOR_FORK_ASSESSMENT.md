# DeepTutor Fork Assessment — Reuse, Extend, Replace

**Planning baseline:** official HKUDS/DeepTutor tag `v1.7.0`, released 2026-10-28. Verify the latest tag and actual commit immediately before forking; this assessment is a planning snapshot dated 2026-10-30.

## 1. What is verified from public upstream material

- DeepTutor describes itself as an agent-native lifelong personalized tutoring workspace.
- Its README lists capabilities including Chat, Ask Questions, Quiz, Research, Visualize, Solve, Course Study, Mastery Path, Immersive Reading, and Audio Overview.
- Upstream README records Courses with Little Tutor and Ask Questions among features introduced in v1.6.0 (2026-08-27).
- The current Book Engine model source defines a structured Book lifecycle, chapters/pages, progress/quiz stats, and typed block units.
- The `BlockType` enum in the inspected v1.7.0 model source includes text, callout, quiz, user note, figure, interactive, animation, code, timeline, flash cards, deep dive, section, concept graph, diagnostic, pretest, retrieval practice, error diagnosis, module test, and progress dashboard.
- README describes inspectable memory with L1 traces, L2 surface summaries, and L3 synthesis.
- README describes Docker/container and local setup options; local install still has provider/configuration setup and content workspace concepts.
- A third-party notice file lists several MIT-licensed upstream components/adapted concepts. Preserve and audit it.

These facts indicate that DeepTutor offers meaningful reusable learning/agent capabilities. They **do not prove** that it already has the complete course authoring, immutable release, marketplace, organization sharing, paid distribution, or production multi-tenant SaaS behavior proposed here.

## 2. Initial reuse matrix

| Upstream area | Initial recommendation | Audit question |
|---|---|---|
| Next.js frontend | Keep initially | Which routes/layouts can become Learn/Create/Explore surfaces? |
| FastAPI backend | Keep initially | How are API modules and dependencies organized in v1.7.0? |
| Capability/agent runtime | Reuse behind an application service | Can tasks be invoked asynchronously, bounded, authorized, observable? |
| Book Engine data model | Reuse concepts and possibly implementation | How tightly is it coupled to workspace filesystem, generation stages, or manifest files? |
| Typed block renderer | Reuse/extend selectively | Is preview/reader renderer shareable? What are block schemas and security boundaries? |
| Course Study capability | Reuse as tutoring capability | What course schema does it expect? Does it model course releases/enrollment/progress? |
| Mastery Path | Reuse as recommendation input | Which parts are deterministic? How is learner evidence stored? |
| Memory | Reuse/adapt behind a learner-profile domain | Can facts be tenant-scoped, provenance-backed, editable, and deleted? |
| Auth / multi-user | Reuse only after review | What is the exact tenant isolation and authorization boundary? |
| Filesystem workspace | Replace/abstract gradually | Can content/assets be stored by tenant in object storage? |
| Marketplace | Build | No assumption of existing marketplace capability |
| Billing/usage/creator payout | Build/integrate | Identify usage accounting and SaaS billing extension points |

## 3. Audit checklist (first 3–5 engineering days after clone)

### Repository baseline
- [ ] Record tag and full commit SHA; record Python/Node version expectations.
- [ ] Reproduce install, launch, tests, lint/type checks.
- [ ] Record test gaps and flaky tests before editing.
- [ ] Read developer handbook at the same tag as source if present.

### Frontend
- [ ] Map routes, layouts, state management, API client, auth guard.
- [ ] Find Book/lesson renderer and every block component.
- [ ] Find Book editor/authoring flow and block editing persistence.
- [ ] Find Course Study views, API use, and data contracts.
- [ ] Find progress and quiz submission UI.
- [ ] Audit accessibility and mobile support.

### Backend/domain
- [ ] Locate book models, storage services, API routers, generation services.
- [ ] Locate Course Study data model and service.
- [ ] Locate Mastery Path model and tools.
- [ ] Locate memory model, evidence/provenance, and deletion behavior.
- [ ] Locate task queue/worker, idempotency, cancellation, retry, streaming.
- [ ] Locate auth, permissions, shared-resource grants, user/guardian models.
- [ ] Identify every direct path/file access and workspace assumption.

### Data and security
- [ ] Identify canonical source of truth for books/courses/progress/memory.
- [ ] Test access isolation across two real user contexts.
- [ ] Trace authorization through API, file download, websocket, agent tool, export.
- [ ] Identify secrets and credential persistence.
- [ ] Identify tenant-sensitive caches, vector stores, temp directories, logs.

### Deployment and operations
- [ ] Container topology, volumes, user settings, reverse proxy, ports.
- [ ] Backup/restore, upgrade/migration, log retention.
- [ ] Provider configuration and usage accounting.
- [ ] Background task concurrency and failure recovery.

## 4. Integration strategy

Do not rewrite the Book Engine in the first sprint. Build an adapter/anti-corruption layer around it:

- `CourseContentAdapter`: map course release lesson data to compatible Book/Block renderer contracts.
- `LearningProgressAdapter`: convert block/quiz interactions into the new enrollment/progress/evidence model.
- `AgentContextAdapter`: provide authorized learner/course context to upstream capabilities.
- `StorageAdapter`: abstract filesystem workspace and object storage while migrating gradually.

If a direct reuse creates a hard dependency on per-user filesystem manifests or chat sessions, wrap it first and replace it only when the new domain model has parity and tests.

## 5. High-risk unknowns

1. Does Book Engine support creator-authored, manually editable lesson content as a stable first-class mode, or is it primarily generated book compilation?
2. Are existing Courses a full course domain or a capability/view over imported course materials?
3. Can current learner progress be detached from Book/Workspace state and stored against immutable course release IDs?
4. Does current multi-user auth guarantee tenant isolation across every tool, queue, file, vector index, and cache?
5. Can long-running agent jobs recover safely after worker/provider failure?
6. Are bundled dependencies/assets fully inventoried for a commercial distribution?

These are explicit code-audit tasks, not assumptions.

## 6. Recommended strategy

**Reuse capabilities, not accidental boundaries.** Keep the agent runtime, memory concepts, Book renderer/block contracts, and learning algorithms where they fit. Introduce a product-owned course/release/enrollment domain and storage/tenant boundaries. This preserves upstream value while allowing the commercial product to evolve independently.
