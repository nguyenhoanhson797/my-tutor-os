# DeepTutor source audit and baseline evidence

Audited 2026-10-31. This is source/setup evidence, not a production-readiness claim.

## Acquisition and compliance

- Official source: https://github.com/HKUDS/DeepTutor.
- Tag v1.7.0 (2026-10-28), annotated tag object a44d28a6aeb4849df58f3ef8c52d7940eec77c80 resolves to COMMIT **f9a687575f345cdc570f1031f7494a193d59b6b6**. Tag is unsigned. GitHub ref/tag APIs inspected before clone; local `git rev-parse HEAD` confirmed exact commit.
- Checkout `application/`, branch `feature/my-tutor-os`, shallow tag clone. Blueprint root remains outside Git; no root initialization, commits, pushes or history rewrite.
- Exact upstream `application/LICENSE` and `THIRD_PARTY_NOTICES.md` retained unmodified. No root tracked NOTICE file found using `git ls-files LICENSE THIRD_PARTY_NOTICES.md NOTICE`.
- Apache2.0 project copyright/application text retained. MIT notices cover CSSwitch, Hermes Agent and vendored thinking-orbs. This is not a complete distribution dependency/asset inventory; SBOM, dependency license inventory and modification notices remain release gates.

## Local setup and checks

Installed isolated source `.venv` with uv, CPython3.11.15. Exact source setup (PowerShell with repository explicit):

```powershell
cd C:/Users/LENOVO/Desktop/my-tutor-os/application
uv venv --python 3.11 --seed .venv
uv pip install --python .venv/Scripts/python.exe -r requirements/full.txt
uv pip install --python .venv/Scripts/python.exe -e . --no-deps
.venv/Scripts/python.exe -m pip check
.venv/Scripts/python.exe scripts/sync_module_requirements.py --check
uv pip install --python .venv/Scripts/python.exe pytest pytest-asyncio
.venv/Scripts/python.exe -m pytest tests/test_packaging_metadata.py tests/modules/test_modules.py -q
```

| Check | Actual outcome |
|---|---|
| Full source Python dependency installation | PASSED exit0,192 packages installed; editable deeptutor1.7.0 installed |
| Python `pip check` | PASSED, no broken requirements |
| Generated module requirements drift | PASSED exit0 |
| Focused upstream packaging/module tests | PASSED exit0,43 tests in23.17seconds |
| Node22 web `npm ci --legacy-peer-deps` | PASSED exit0,989 packages in13minutes; npm reports46 vulnerabilities(5low,29moderate,11high,1critical), advisory review pending |
| Offline init / module readiness | PASSED exit0 under isolated runtime/baseline-upstream home; core/server/web/books/common features ready; optional docling,liteparse,markitdown,Manim/LaTeX missing |
| Upstream lint/typecheck | Both TIMED OUT with no diagnostics beyond npm script banner (300second configured limit); concurrent feature edits began before checks finished, so no pristine frontend pass claim |
| Detailed npm audit | Initial120second attempt timed out; extended900second limit completed185seconds, exit1 for vulnerability findings; full JSON saved outside repo runtime/state/npm-audit-upstream.json. Current47 package findings,5low30moderate11high1critical |
| Upstream build/start | Not yet run; startup never requires live provider credentials |
| Live LLM/RAG/provider probe | Not run, no credentials/paid provider use authorized |
| Full upstream tests | Not run; focused baseline first, no exhaustive baseline gate |

Runtime owner supplied official checksum-verified portable Node22.23.4, npm10.9.9 at `C:/Users/LENOVO/Desktop/my-tutor-os/runtime/tools/node-v22.23.4-win-x64`. Command prepends that directory to process PATH, enters `application/web`, invokes exact `node.exe` with `node_modules/npm/bin/npm-cli.js ci --legacy-peer-deps`. Node26 system installation remains untouched. Docker Linux daemon initially unavailable; coordinator later verified successful Docker Desktop startup. Product service integration/migrations still need real PostgreSQL/Redis/MinIO checks by owning agents.

Upstream setup is source modular: use requirements/full.txt then editable no-deps, never same-version feature wheels over source. Source Python requires >=3.11,<3.15; web package Next^16.2.3/React^19, Node22 source recommendation. Full requirements are minimum/range bounds, not an immutable lock; runtime owner must retain resolved versions in product lock. Optional Manim/LaTeX/extras are not installed. Arbitrary code execution remains disabled.

## Exact component decisions

Paths below relative to application/. Inspected real source, not just blueprint excerpts.

| Component/source | Decision and reason |
|---|---|
| `deeptutor/app/facade.py`, `app/service.py`, `app/contracts.py`, `core/turn_request.py` | REUSE privately. SDK `DeepTutorApp(workspace_id=...)` uses start_turn/stream_turn/cancel_turn through TurnApplicationService durable session runtime. The advertised old app.py path does not exist at this tag. |
| `deeptutor/app/container.py`, `runtime/coordination/`, `services/session/{sqlite_store,turn_runtime,scope}.py` | REUSE behind single capability host; product scoped job state remains PostgreSQL authoritative. Per-request context and explicit tenant+subject scope mapping mandatory. |
| `deeptutor/runtime/agentic/usage.py`, `capabilities/_shared.py` | REUSE usage/result envelope; normalize product accounting with turn/job correlation and quotas, do not log private content. |
| `deeptutor/book/models.py` | ADAPT Book/Page/Block concepts, not product persistence contract. Block payload arbitrary dict and extra allow; IDs bk/pg/blk and generated status lifecycle. Progress per-book with visited pages and quiz attempts, not immutable release enrollment. Book revision exists but publication snapshot domain absent here. |
| `deeptutor/book/storage.py` | REUSE only isolated private worker state. Atomic JSON per-book/page files plus synchronous single-process read-modify-write assumption explicitly documented. Cannot safely multiworker/thread this store without new locking. |
| `web/app/(workspace)/learning/books/components/blocks/BlockRenderer.tsx` | EXTEND patterns, not direct product renderer. Combines generation/loading, body edits, deletion/regeneration, book navigation and learner state. Product LessonBlocks has stricter14 types and no runtime actions. |
| Same directory `QuizBlock.tsx`; `web/lib/quiz-question-type.ts` | REPLACE product assessment evaluator/payload. Existing client receives correct_answer/explanation and emits isCorrect from client. Incompatible with server-private keys and immutable verified attempts. Reuse visual/accessibility patterns only after assessment-specific review. |
| Same directory `BlockBodyEditor.tsx`, `TextBlock.tsx`, `CodeBlock.tsx`, `FigureBlock.tsx`, `CalloutBlock.tsx`, `FlashCardsBlock.tsx` | SELECTIVE leaf presentation/editor reuse candidates. Body editor only text/callout. All product payloads need approved schema and sanitized projection. Interactive/animation/deep-dive are excluded release blocks. |
| `web/features/co-writer/components/CoWriterWorkspace.tsx`, model/editor-state.ts, storage/drafts.ts | REUSE interaction/state ideas selectively; authored notes are not course/release authoring. Product drafts need server revisions, course ownership and publish validation. |
| `deeptutor/services/auth.py`, `api/routers/auth.py`, `web/features/multi-user/` | REUSE audited hashing/session primitives only where safe; REPLACE product policy/storage/bootstrap. Auth-disabled default/first-registration-admin never inherited. Product app exposes authorized routers ONLY, raw upstream remains worker-private. |
| `deeptutor/api/main.py`, `web/app/layout.tsx` | Keep upstream architecture; public product API separate safe entrypoint in SAME namespace (`deeptutor.platform.app:create_app`). Frontend remains existing Next app, new route group shares root theme/i18n/providers. Root font loading may require network during build, report if encountered. |
| `deeptutor/services/path_service.py`, services/workspace/, services/config/ | ADAPT context/storage boundary. Runtime home differs from content workspace. Root .env ignored by upstream; settings JSON/files private. Product database config cannot migrate those stores. |
| `deeptutor/capabilities/mastery/`, `services/memory/`, reading/ | Reuse bounded algorithms/context where useful, product goals/evidence/privacy canonical. No separate literal course_study implementation found by source string search; advertised Course Study is not evidence of complete courses/releases/enrollment domain. |

## Safety and lifecycle gates

Product ActorContext permissions, block schemas, jobs/outbox, HTTP shapes and source grant exceptions are frozen in CONTRACTS.md. Identity owns central domain registry and migrations; no duplicate jobs/outbox or renderer. File ownership and subsystem briefs in FILE_OWNERSHIP.md.

No public execution tools/plugins/MCP/CLI apps or arbitrary URL ingestion. Restricted Windows subprocess fallback is not an enforceable product sandbox. Agent context must authorize records at service layer and bind tenant+user workspace; no prompt-only security. Runtime captures provider-unavailable honestly while ordinary reading/grading/scheduling remains deterministic.

Deletion/export and restore span PostgreSQL, upstream SQLite/JSON/files/durable turns, S3 assets and jobs/indexes. Subject-owned assets purged; organization-owned instructional content retained under explicit ownership with pseudonymized attribution. Rollback-resistant ledger applied BEFORE restored access/workers, remains until all relevant snapshots expire plus safety window. See approved CONTRACTS retention defaults; no instant immutable-backup erasure promise.

## Remaining evidence

Source/setup gate complete with passing focused tests and web install. Frontend lint/typecheck timed out, not passed. Build/start deferred to coordinator/runtime to avoid colliding with active frontend edits and shared generated files. No automatic npm audit fix or upstream dependency changes were made. Advisory triage below completed read-only; remediation, full shipped SBOM/license inventory and integrated build/runtime checks remain coordinator/feature-owner release gates. No model-enabled start or live inference was used. Product full integration remains feature owners/coordinator scope.

## Dependency advisory triage, 2026-10-31

Extended audit invoked portable Node22/npm10 `audit --json`, configured900second timeout, completed185seconds. Exit1 is the expected finding exit, not a failed fetch. Output `runtime/state/npm-audit-upstream.json` is outside application Git repository. Audit now counts **47 affected package names**, not the install's earlier46: **5 low,30 moderate,11 high,1 critical**. These are package/metavulnerability counts, not47 independently exploitable defects. Registry advisories changed between snapshots; no lockfile changes were made. Exact locked versions and parent edges inspected in package-lock.json.

Of47 names, **26 are dev-only** (every affected lock node dev:true), **21 exist in the production dependency tree**. Of production21, four names are on the product diagram/framework path(next,mermaid,dompurify,uuid), one is conditional framework image processing(sharp), four are legacy math, two are build/source-map paths, ten are legacy export/archive paths. Runtime presence alone is NOT proof the vulnerable primitive is called. No destructive exploit or vulnerable parser PoC was executed.

### Top five runtime-reachable priorities

**Decision required:** The coordinator must explicitly approve any Next/framework or product-owned Mermaid upgrade as a separate change. This audit authorizes no package, lockfile or source changes. Windows Next RCE remains the top open security decision; public/production exposure is blocked pending remediation and verification. Mermaid minimum11.16.1 plus transitive KaTeX>=0.18.2 and DOMPurify>=3.4.17 are candidate compatibility-tested fixes, not installed fixes.

| Priority | Locked package / advisory | Code reachability and prerequisite assessment | Required action |
|---|---|---|---|
| 1 | next16.2.3, critical Windows RCE [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) | Product shares existing Next App Router on Windows; next.config.js does not enable Cache Components, matching advisory's Windows/AppRouter/noCache prerequisites. Reviewed advisory explicitly says no known workaround. No exploit attempted. | Upgrade Next to at least16.4.1(the latest audited patched floor covering subsequent October issues), matching eslint-config-next. Until verified, remain loopback only, no public deployment. |
| 2 | next16.2.3 proxy bypass [GHSA-267c-6grr-h53f](https://github.com/advisories/GHSA-267c-6grr-h53f), follow-up [GHSA-26hh-7cqf-hhc6](https://github.com/advisories/GHSA-26hh-7cqf-hhc6) | Actual web/proxy.ts rewrites API routes and enforces upstream route auth. Segment-prefetch/dynamic route paths reachable at framework boundary. Follow-up specifically middleware.ts+Turbopack, so do not falsely call every variant confirmed on proxy.ts/webpack. Product PostgreSQL API auth independently remains required. | Next upgrade and preserve backend authorization. Regression-test prefetch/dynamic routes and public upstream route exclusion. |
| 3 | mermaid11.14.0, XY/Gantt/radar loop and architecture pollution [GHSA-2v8p-3f2j-5mp7](https://github.com/advisories/GHSA-2v8p-3f2j-5mp7) | Product features/platform/blocks/LessonBlocks.tsx:140 imports mermaid and149 renders user-authored source in parent browser JS before iframe. Published advisory XY input uses no banned `<`, `>`, click, URL or directive tokens; current blacklist/20KB cap does not stop its loop. iframe sandbox protects rendered output, NOT parser CPU/memory. | Upgrade Mermaid>=11.16.1 for its direct flaws; separately resolve KaTeX transitive advisories. Until patched restrict diagram grammar to validated flowchart or disable diagram execution; no prompt-only safety. |
| 4 | sharp0.34.5 via Next, high native parser defects; Next critical SVG [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | Existing SidebarShell/preview/notes use next/image and image optimizer is framework-accessible. October SVG RCE requires glibc Linux, NOT this Windows server. Native image parsing high-risk if attacker-supplied local/remote images become optimizable; platform blocks currently use ordinary img, so learner asset path not confirmed. No remotePatterns/dangerouslyAllowSVG configuration observed. | Next>=16.4.1 with sharp>=0.35.5, test actual resolved native version. Keep asset optimizer inputs bounded; do not equate Linux advisory with proven Windows exploitation. |
| 5 | dompurify3.4.0(mermaid/jsPDF), high aggregate XSS advisory | Mermaid actually calls DOMPurify.sanitize on generated SVG/text. Most reported advisories require IN_PLACE, hooks, custom elements or XHTML parser options not enabled by inspected product renderer; specific high IN_PLACE/hook exploit NOT proven. Product final SVG goes into scriptless sandbox iframe, reducing output impact, but Mermaid builds intermediate DOM in parent. | Patch DOMPurify>=3.4.17(advisory maximum vulnerable3.4.16); upgrade Mermaid distribution and verify bundled copies, not just hoisted package. Keep strict/sandbox output. |

Other Next advisories require Server Actions, ImageResponse, CSP nonces, custom servers or use-cache. No application source `use server`, `use cache` or `next/og` usage found in scoped search, so those prerequisites remain absent/unconfirmed, not additional confirmed exploits. AppRouter existence alone does not prove a Server Function DoS endpoint. Framework upgrade is still mandatory for Windows RCE.

### All47 package names, grouped with evidence and remediation

| Group/count | Affected package names | Reachability and upgrade decision |
|---|---|---|
| Product runtime4 | next,mermaid,dompurify,uuid | Above priorities cover first3. uuid11.1.0 comes through Mermaid; its advisory requires v3/v5/v6 caller-provided output buffer, not demonstrated in product path. Upgrade uuid>=11.1.1 for this copy; ExcelJS uuid8 needs parent migration rather than incompatible blind override. |
| Conditional optimizer1 | sharp | Framework next/image path above. Upgrade sharp>=0.35.5 plus Next. |
| Legacy math4 | katex, micromark-extension-math, rehype-katex, remark-math | Direct katex0.16.27 + RichMarkdownRenderer/NoteMath path, no direct platform MarkdownRenderer import found. Advisory requires pre-existing prototype pollution to bypass trust; not a standalone proven XSS. Patch KaTeX>=0.18.2 (audit offers0.19.1) and compatible wrappers/Mermaid; check trust/prototype behavior. Do NOT downgrade remark/rehype to audit-suggested historical majors. |
| Build-only production nodes2 | postcss,source-map-js | Next pins nested postcss8.4.31; source-map-js1.2.1. CSS/sourceMappingURL parser issues require attacker CSS/map fed to build/parser; product course schema forbids raw CSS and no parser imports found in product runtime. Upgrade nested PostCSS>=8.5.23 and source-map-js>=1.2.2 through supported Next upgrade; CI must not compile untrusted imported assets as app source. |
| Legacy spreadsheet/archive9 | exceljs,archiver,archiver-utils,brace-expansion,glob,minimatch,readdir-glob,rimraf,zip-stream | ExcelJS4.4.0 dynamically imported in components/chat/preview/previewers/XlsxPreview.tsx:44 to read uploaded XLSX. Browser bundle/path exists, but directory glob/archive creation and attacker-controlled glob primitive not confirmed in XLSX read, and new product renderer does not import ExcelJS. brace/glob/minimatch also have dev parents. Upgrade maintained ExcelJS/archiver chain, or isolate/remove unused production export dependencies after compatibility check. Vulnerable brace copies1.1.14/2.1.x require>=1.1.21 or>=2.1.7; minimatch audit requires>=11.0.1, a major compatibility decision, NOT a global forced override. |
| Test-only production-marked node1 | fflate | fflate0.8.2 via jsPDF4.2.0; only app-source jsPDF import found in tests/e2e/pdf-reading-resize.audit.ts. Malformed ZIP64 unzipSync infinite loop not reached by demonstrated runtime import. Remove/move jsPDF to dev if truly test-only, or upgrade fflate>=0.8.3 and verify actual unzip usage. Not product .coursepkg parser(which is Python). |
| Lint dev15 | @babel/core,@eslint-community/eslint-utils,@eslint/config-array,@eslint/eslintrc,@humanfs/node,@typescript-eslint/eslint-plugin,@typescript-eslint/parser,@typescript-eslint/type-utils,@typescript-eslint/typescript-estree,@typescript-eslint/utils,eslint,eslint-config-next,eslint-plugin-import,eslint-plugin-jsx-a11y,eslint-plugin-react | All affected lock nodes dev:true. Build/lint adversarial source/symlinks/glob patterns, not served learner runtime. Babel sourceMappingURL read and humanfs symlink copy require developer/CI input. Update supported ESLint/Next-eslint/TS-eslint families; @babel/core>7.29.0, humanfs>=0.16.8 and compatible patched minimatch chains. Audit's eslint4.0/eslint-config-next0.2.4 downgrade suggestions rejected. |
| Additional lint dev2 | typescript-eslint,zod | Zod4.3.5 solely through eslint-plugin-react-hooks; constrained oversized collection issue, no product zod import. Upgrade zod>=4.6.6 through updated plugin and TS-eslint. |
| Schema generation dev3 | @redocly/openapi-core,js-yaml,openapi-typescript | OpenAPI codegen, not frontend server. js-yaml4.3.1 empty merge-source CPU issue requires attacker YAML processed by generator; contracts schema input repository-controlled. Upgrade js-yaml>=4.3.2 and maintained Redocly/openapi-typescript resolving pinned dependency, not proposed openapi-typescript6.7.6 downgrade. |
| CSS build dev2 | browserslist,postcss-selector-parser | browserslist4.28.1 query/custom stats; selector-parser6.1.2 recursion/CPU. No user course CSS compilation. Upgrade browserslist>4.28.6 and selector-parser>=6.1.5 via maintained Tailwind/PostCSS tooling. |
| Test/dev server4 | @vitest/mocker,vitest,vite,undici | Vitest4.1.11 mock HTTP registration/traversal; Vite8.2.2 editor Windows command paths; undici7.29.0 is jsdom dev dependency, NOT proven Node-builtin fetch copy. Upgrade Vitest/mocker>=4.1.12, Vite>=8.2.4, undici>=7.30.1. Test/watch servers must remain loopback and not process remote untrusted tests. Node's bundled HTTP implementation separately needs its own runtime security maintenance. |

Counts: production groups4+1+4+2+9+1=21; dev groups15+2+3+2+4=26. Minimum patched versions derive from advisory affected ranges, not independently install-tested compatibility. All remediation requires approved focused package/lock changes, clean reinstall, re-audit and frontend tests/build. Current audit remediation suggestions include unsafe downgrade paths; **do not run npm audit fix or --force**.

### Verification and limits

Read complete audit JSON and lock graph; searched actual production imports/product block renderer/proxy/config; fetched reviewed public advisories for Windows RCE, proxy follow-up, RSC DoS, Mermaid XY loop and Linux SVG native issue. No exploit executed and no dependency/lock modifications. Full audit output retained for independent review. Critical Next upgrade blocks public/production exposure; local loopback development can continue with documented risk. Complete exploitability of optional native image, DOMPurify advanced modes, legacy archive and codegen paths remains conditional and should not be presented as confirmed47 exploitable application bugs.

## Approved remediation checkpoint

Coordinator subsequently explicitly approved dependency changes on feature/my-tutor-os. Installed exact Next/eslint-config-next16.4.1, Mermaid11.16.1, KaTeX0.18.2 and overrides DOMPurify3.4.17/sharp0.35.5/KaTeX$katex. Manifest/lock changed deliberately, no audit fix; ADR0002 records508+/551- lock rationale and reproducible commands. Clean npmci exit0 now35 findings(28moderate7high), zero critical/low. Historical47-finding triage above describes the original pinned lock, not the patched lock.

Requested serial compatibility checks: product Vitest7files29tests exit0; whole-project typecheck exit0; scoped ESLint exit1 with6react-hooks/set-state-in-effect errors and499warnings, source owners notified. Do not claim all checks passing. Pristine original upstream f9a6875 with OLD deps already fails learner-card-math.spec.tsx mastery-question case(0.katex versus>=4),2other cases pass; baseline gap, not product regression. See ADR0002 and runtime/state/security-upgrade logs. Mermaid ordinary package exports use core.mjs with external patched DOMPurify; alternate self-contained ESM artifact still bundles3.4.0 and must not be introduced without audit.
