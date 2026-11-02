# ADR 0002: Approved frontend security dependency update

Status: coordinator explicitly approved implementation,2026-10-31. No audit-fix/force used.

## Decision and reason

Extend the pinned DeepTutor foundation with a scoped dependency remediation. Upstream source commit stays f9a687575f345cdc570f1031f7494a193d59b6b6 and modification diff lives on feature/my-tutor-os. No capability/domain sources changed in this task.

| Package | Original locked | New exact version | Reason |
|---|---|---|---|
| next |16.2.3|16.4.1|Reviewed Windows unauthenticated RCE GHSA-p293-qw3h-jr36 plus subsequent framework fixes; public exposure blocked until verified. Node22 meets engine>=20.9. |
| eslint-config-next |16.2.3|16.4.1|Keep framework lint config aligned with Next. |
| mermaid |11.14.0|11.16.1|Direct product diagram parser has XY/Gantt/radar DoS and injection/pollution flaws. Output sandbox does not bound parent parser execution. |
| katex |0.16.27|0.18.2|Patched floor for trust/prototype pollution advisory. |
| dompurify |3.4.0|3.4.17|Patched floor across audited sanitization vulnerabilities. |
| sharp |0.34.5|0.35.5|Patched native image dependencies including Linux SVG issue, independently conditional in Windows. |

Direct dependencies Next/Mermaid/KaTeX use exact pins and aligned eslint-config-next exact pin. Overrides `katex: "$katex"`, `dompurify: "3.4.17"`, `sharp: "0.35.5"` enforce floors through every nested chain. Necessary because Mermaid11.16.1 and existing math wrappers still declare KaTeX0.16 ranges; merely upgrading root would leave vulnerable nested KaTeX. This range override is an explicit compatibility risk, checked by existing tests and whole-project typecheck rather than silently assumed safe. Existing epubjs XML override preserved.

## Lockfile evidence

`web/package.json`:7 additions/4 removals. `web/package-lock.json`:508 additions/551 removals at initial approved resolution. npm10 recalculates transitive Next native/image/SWC, Mermaid rendering/parser and aligned lint-family edges and removes superseded nodes; this is why the diff exceeds six version strings. No unrelated direct dependency was intentionally changed. Package-lock-only resolve invoked with legacy-peer-deps and ignore-scripts exit0. Exact resolved six versions above verified by reading lock nodes; only one KaTeX and DOMPurify node remains. `git diff --check` exit0.

Original audit47 names(5low30moderate11high1critical); lock-only resolve reports35(28moderate7high), zero critical/low. This is not a vulnerability-free claim. Complete post-install audit and compatibility checks must distinguish remaining dev/legacy production warnings.

Clean `npm ci --legacy-peer-deps` completed exit0,980 installed packages in10minutes, same35 findings. Actual installed six versions match lock. Mermaid bundle inspection: alternative self-contained `dist/mermaid.esm.mjs` chunks still embed DOMPurify3.4.0. However package.json exports `.` import/default to `dist/mermaid.core.mjs`, which imports external `dompurify` (line873 and core chunks), so ordinary product `import('mermaid')` resolves the patched3.4.17 override. Do not introduce explicit self-contained ESM/CDN artifact imports without separately auditing those bundled copies. No import source changes needed for current product route.

## Reproduction and validation

Use checksum-verified portable Node22.23.4/npm10.9.9 under runtime/tools; prepend Node directory to process PATH, enter application/web.

```powershell
node npm-cli.js install --package-lock-only --legacy-peer-deps --ignore-scripts
node npm-cli.js ci --legacy-peer-deps
node node_modules/vitest/vitest.mjs run tests/platform --maxWorkers=1
node node_modules/eslint/bin/eslint.js features/platform 'app/(platform)' tests/platform tests/platform-*.spec.ts tests/platform-*.spec.tsx
node npm-cli.js run typecheck
```

Commands above show entry points; npm-cli.js lives in portable Node's node_modules/npm/bin and node is its absolute node.exe. Product Vitest suite selected via tests/platform substring to include root tests/platform-* and nested tests/platform/*. Tests/lint/typecheck ran serially; no new permanent tests created for version maintenance.

| Command | Exit | Evidence |
|---|---|---|
| npm install --package-lock-only --legacy-peer-deps --ignore-scripts |0|Approved lock resolution succeeded,35 vulnerabilities reported |
| npm ci --legacy-peer-deps |0|980packages installed,35 findings(28moderate7high), zero critical/low |
| vitest run tests/platform --maxWorkers=1 |0|7files29tests passed68.44seconds; runtime/state/security-upgrade-vitest.log |
| Scoped ESLint features/platform, app/(platform), tests/platform and five root platform spec files |1|6errors499warnings; runtime/state/security-upgrade-eslint.log |
| npm run typecheck (whole project) |0|No TypeScript errors; runtime/state/security-upgrade-typecheck.log |
| Pristine upstream learner-card-math serial check before upgrade |1|1failed2passed, original deps; runtime/state/learner-math-pristine.log |
| git diff --check package.json/package-lock.json |0|No whitespace errors |

ESLint blocking errors are `react-hooks/set-state-in-effect`: creator/CourseEditor.tsx32:50, creator/CourseList.tsx11:26, identity/SessionProvider.tsx54:10, identity/WorkspacePage.tsx22:5, learner/LearnerWorkspace.tsx121:5 and203:5. Coordinate source fixes through those owners; this dependency task does not suppress the rule or edit their code. Most warnings are untranslated product strings, plus img performance guidance. Whole typecheck passing does not erase scoped lint failure. Node dependency installation/check phase is finished; frontend owners can run their scoped fixes/checks now.

Pristine baseline BEFORE package changes: detached upstream worktree runtime/state/upstream-pristine at exact f9a6875, old pinned deps via node_modules junction. `vitest run tests/learner-card-math.spec.tsx --maxWorkers=1` exit1,1failed2passed. Mastery question math case observed0.katex where>=4 required; ask-user and trace cases passed. Log runtime/state/learner-math-pristine.log. This is an upstream baseline gap, not introduced by product code/security upgrade. Do not weaken it or change unrelated renderer source to claim a green full upstream suite.

## Remaining decisions

Any remaining advisory or compatibility failure needs explicit scoped owner remediation. Do not auto-downgrade ESLint/math wrappers per audit recommendations. Public exposure remains gated by integrated runtime/security checks; exact pins alone do not prove hosted safety.
