# Risk Register

| ID | Risk | Likelihood / impact | Early warning | Mitigation / owner |
|---|---|---|---|---|
| R1 | Reuse assumptions wrong; Book/Course code coupled to workspace filesystem | High / High | Hard-coded paths, manifest coupling, per-user local state | Audit before architecture changes; adapters; storage abstraction — Tech lead |
| R2 | Lesson engine becomes a mini web runtime with unsafe content | Medium / Critical | Marketplace supports arbitrary HTML/JS | Native typed blocks first; isolated sandbox; security review — Security lead |
| R3 | Cross-tenant data leak through agent tools or search | Medium / Critical | Tenant ID not checked at retrieval and tool layer | Central policy checks, scoped service identity, negative tests — Backend lead |
| R4 | Agent calls add latency/cost to routine learning | High / High | Renderer or progress endpoint calls model | Separate deterministic learning path; budgets; cost observability — Product/AI lead |
| R5 | AI-generated lessons are inaccurate or poorly structured | High / High | Low creator acceptance; learners flag errors | Draft-only generation, source provenance, schema validation, review — Learning/content lead |
| R6 | Marketplace content copyright or quality problems | Medium / High | Missing license, user reports, takedown | Creator warranties, license metadata, moderation, response process — Marketplace lead |
| R7 | Course release updates break learner progress | Medium / High | Content IDs unstable; scores migrated blindly | Immutable release, stable IDs, upgrade preview, mapping rules — Domain lead |
| R8 | SaaS operation and LLM bills exceed revenue | Medium / High | Cost per active learner rises | Tiered models, quotas, caching, BYOK option, budget alerts — Platform lead |
| R9 | Product scope expands before core learning loop is validated | High / High | Marketplace/billing/multi-agent work starts before lesson MVP | Phase gates and narrow vertical slice — Product owner |
| R10 | User memory feels intrusive or wrong | Medium / High | Frequent corrections, opt-out, complaints | Provenance, confidence, consent, edit/delete, no unsupported inference — AI/UX lead |
| R11 | Import packages contain malware, zip bombs, or path traversal | Medium / Critical | Untrusted ZIP parser or unrestricted asset links | Safe extraction, limits, scanning, no execution — Security lead |
| R12 | Upstream release changes break fork | High / Medium | Merge conflicts, incompatible data migration | Pin baseline, maintain upstream sync cadence, regression suite — Tech lead |
| R13 | No non-technical onboarding despite cloud hosting | Medium / High | User must configure API keys/storage/vector DB | Platform-managed defaults, progressive setup, no-LLM core path — Product/platform |
| R14 | Mastery score misleads users | Medium / High | Single quiz drives “weak/strong” labels | Evidence-based multi-signal model; show date/confidence/limits — Learning lead |

## Top three risk burn-down tasks

1. **R1:** inspect the actual code and write a component-level reuse map before large refactoring.
2. **R2/R3:** threat-model lesson block execution and tenant-aware agent retrieval before marketplace or organization launch.
3. **R4:** instrument one full lesson journey and prove that no model call is needed for render, quiz, progress, or resume.
