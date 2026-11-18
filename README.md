# MyTutorOS — Product Blueprint

> **Brand:** MyTutorOS  
> **Purpose:** Product, UX, architecture, data, security, and delivery blueprint for turning a MyTutorOS fork into a hosted, course-native AI learning platform.  
> **Prepared:** 2026-10-30  
> **Upstream baseline for planning:** HKUDS/DeepTutor `v1.7.0` (tagged 2026-10-28)

## Start here

For the release path from the current implementation to a real-user beta and
public launch, read [`docs/18_ROADMAP_TO_REAL_USERS.md`](docs/18_ROADMAP_TO_REAL_USERS.md).

1. Read [`PROJECT_CHARTER.md`](PROJECT_CHARTER.md) for the product thesis, scope, non-goals, and success measures.
2. Read [`docs/00_MASTER_PLAN.md`](docs/00_MASTER_PLAN.md) for the executive implementation plan.
3. Review [`docs/12_DEEPTUTOR_FORK_ASSESSMENT.md`](docs/12_DEEPTUTOR_FORK_ASSESSMENT.md) before changing upstream code.
4. Review [`docs/03_COURSE_AND_LESSON_MODEL.md`](docs/03_COURSE_AND_LESSON_MODEL.md) and [`docs/04_LESSON_BLOCK_SYSTEM.md`](docs/04_LESSON_BLOCK_SYSTEM.md) before building authoring or rendering.
5. Review [`docs/05_PERSONAL_LEARNING_AGENT.md`](docs/05_PERSONAL_LEARNING_AGENT.md) and [`docs/06_MARKETPLACE_AND_SHARING.md`](docs/06_MARKETPLACE_AND_SHARING.md) before implementing personalization or publishing.
6. Use the mockups in [`assets/mockups/`](assets/mockups/) as visual direction, not production-ready specs.
7. The reference files and links are collected in [`refs/`](refs/).

## Package map

| Path | Contents |
|---|---|
| `PROJECT_CHARTER.md` | Product vision, users, outcomes, product principles |
| `docs/` | Detailed PRD, UX, architecture, schemas, agent, SaaS, security, roadmap, tests, risks, and backlog |
| `mytutoros-api/` | BE child repository; own git history and Context Rail store |
| `mytutoros-agent/` | Agent child repository; own git history and Context Rail store |
| `mytutoros-web/` | FE child repository; own git history and Context Rail store |
| `application/` | The monolith, kept deployable until the `monolith-final` cutover |
| `context-rail/` | Master portfolio store |
| `context-rail-basic/` | Archived basic store, kept read-only |
| `deploy/` | Compose stack, deployment scripts and rehearsal evidence |
| `assets/mockups/` | Generated dashboard, lesson editor, and marketplace reference images |
| `diagrams/` | Mermaid source diagrams for system, data ownership, and event flow |
| `schemas/` | Starter JSON Schemas and PostgreSQL conceptual DDL |
| `examples/` | Example course manifest, lesson, and learning events |
| `refs/` | Upstream MyTutorOS references, pinned license text, legal checklist, and source register |
| `templates/` | ADR template and feature specification template |

## Product thesis

**Structured content is the default learning surface; the personal agent is the adaptive intelligence layer.** A learner must be able to open a published lesson, read/watch/operate its blocks, complete assessments, and save progress without waiting for an LLM. The agent supports discovery, authoring, explanation, diagnosis, planning, and adaptation—but ordinary navigation and deterministic learning operations remain fast and predictable.

## Important scope note

This repository is the master hub. The product blueprint lives here with the deployment
stack under `deploy/` and the master portfolio store under `context-rail/`. The BE, Agent
and FE implementations are separate git repositories nested as `mytutoros-api/`,
`mytutoros-agent/` and `mytutoros-web/`; the original monolith under `application/` stays
deployable until the `monolith-final` cutover. The blueprint is not legal advice. Before
distributing a commercial fork, pin the exact upstream commit you actually fork, preserve
the upstream license and notices, and audit all dependencies, bundled assets,
model-provider terms, and trademarks.

## Suggested first engineering action

Follow the release roadmap in [`docs/18_ROADMAP_TO_REAL_USERS.md`](docs/18_ROADMAP_TO_REAL_USERS.md). The fork and baseline already live in `application/`; do not rewrite the agent runtime or replace the application architecture before the beta gates are closed.
