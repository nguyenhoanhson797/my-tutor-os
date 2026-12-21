# Wave B4 - "My tutor" nav icon becomes a tutor/chat glyph (issue 583)

Branch: `nguyenhoanhson797/wave-b4-nav-icon`
Base: `1397817a436a9abfbc08da36b35267d751dd76e9` (`origin/main` when the branch was created).
While the slice ran, `origin/main` advanced to `2cd73c2ef8f41a8816a6f021dcfa3259892f61cf`; neither touched
file changed on main and `git merge-tree` reports no conflict, so the branch was not rebased (that
would force a rerun of the whole heavy slice). The PR targets current main and CI runs on the merge result.

Issue note: `gh issue view 583 -R nguyenhoanhson797/my-tutor-os` returns a public-mirror issue
about partner bus lanes (item 609), unrelated to this brief. The CTO brief in the task is the
spec; this evidence is built from it.

## Change

- `monolith/application/web/features/app-shell/navIcons.ts` - the compiled `today` section
  (the "My tutor" entry at `/learn/today`) maps to `MessageCircle` instead of
  `CalendarCheck`. The same map feeds both nav surfaces: the `lg` icon rail
  (`IconRail.tsx`) and the sub-`lg` section row (`SubNav.tsx`), so 1440 and 390 show the same glyph.
- `monolith/application/web/tests/product-shell/top-nav.spec.tsx` - the existing icon spec now
  also pins `sectionIcon("learn:today")` to `MessageCircle`; no assertion was removed or weakened.

No tokens, no new strings, no lib/llm-options import, no route budget constants.

## Tests and checks

| Stage | Result | Log |
|---|---|---|
| `npm ci` | exit 0 (ran past the 10-min foreground window, continued in background; no hang, no kill) | `npm-ci.txt` |
| Typecheck (`npm run typecheck`) | exit 0 | `typecheck.txt` |
| Targeted vitest (`tests/product-shell/top-nav.spec.tsx --maxWorkers=1`) | run 1: forks-worker startup flake (no tests ran); retry: 1 file / 26 tests passed | `vitest-top-nav.txt`, `vitest-top-nav-retry.txt` |
| Lint (`npm run lint`) | exit 0 | `lint.txt` |
| Production build (`npm run build`, once) | exit 0 | `build.txt` |
| Perf check (`npm run perf:check`) | exit 0, all 9 rows OK | `perf-check.txt` |

## Perf (route budgets, constants unchanged)

`scripts/route_budgets.mjs` is not modified (`git status` lists only the two product files plus this
evidence directory).

| Route | Measured / budget |
|---|---|
| `/learn/today` | 133KB / 214KB OK |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 118KB / 321KB OK |
| `/settings/[section]` | 111KB / 117KB OK |
| `/discover` | 45KB / 45KB OK (unchanged, did not grow) |
| `/create/courses/[courseId]/[tab]` | 144KB / 1230KB OK |
| `/learn/courses` | 35KB / 37KB OK |
| `/learn/progress` | 15KB / 15KB OK (unchanged, did not grow) |
| `/learn/planner` | 63KB / 65KB OK |
| `root-app-shell` | 404KB / 1369KB OK |

## Render evidence (1440x900 and 390x844)

Headless Chromium against the production artifact (`next start` from the build above), every
`/api/**` call fulfilled from seeds (no backend, database, Docker stack or owner data), route
`/learn/today`. Harness: `browser-evidence.mjs`; metrics: `browser-evidence.json`; screenshots in
`screenshots/`; run log: `browser-evidence-run.txt`.

| Check | 1440x900 | 390x844 |
|---|---|---|
| Nav surface | `lg` icon rail | section row |
| My tutor icon class | `lucide lucide-message-circle` | `lucide lucide-message-circle shrink-0` |
| Entry href / `aria-current` | `/learn/today` / `page` | `/learn/today` / `page` |
| Label | icon-only rail by default; `aria-label="My tutor"`, label shown in expanded shot | visible `My tutor` |
| Keyboard path | 12 Tab stops to the entry | 6 Tab stops |
| Focus visible | yes, `:focus-visible`, outline `solid 2px rgb(6, 6, 6)` | yes, same |
| Horizontal overflow | none | none |
| Console / page errors | 0 / 0 | 0 / 0 |
| Unseeded API calls | 0 | 0 |

Screenshots: `nav-1440.png`, `nav-expanded-1440.png`, `nav-focus-1440.png`, `nav-390.png`,
`nav-focus-390.png`.

## RAM samples

Gate 3072 MB, sampled immediately before each heavy stage (`ram-samples.txt`). Stages below the
gate were parked, not run: 2966 and 3027 MB (typecheck), reported pending-once; the coordinator
armed retries and sent a GO when a sample cleared the gate.

| Stage | Sample |
|---|---|
| npm ci | 3162 MB |
| typecheck (retry) | 3374 MB |
| vitest | 3994 MB |
| vitest retry | 4041 MB |
| lint | 4049 MB |
| build | 3962 MB |
| perf:check | 3986 MB |
| browser evidence (final) | 3873 MB |
| after teardown | 3794 MB |

## Deviations

- Issue 583 on the public mirror is unrelated (see above); the brief was the spec.
- RAM parks as listed above; no stage ran below the gate.
- `npm ci` moved to the background after 10 minutes and then completed with exit 0.
- Vitest run 1 was the known forks-worker startup flake; one retry passed (both logs kept).
- Browser evidence took three harness iterations: attempt 1 failed only on a harness check that
  expected a visible label on the collapsed icon rail (the rail is icon-only by design, label in
  tooltip/aria-label); attempt 2 passed its checks but its Tab loop matched the TopNav brand link,
  which shares the `/learn/today` href; the final run matches the entry inside the section nav.
  Only the final run's log and JSON are kept.
- `next-env.d.ts` churn from the build was reverted before commit.

## Teardown

The evidence server (last run PID 16004, port 52203) and headless Chromium were closed by the
harness; the `npm ci` process (PID 1280) had already exited. Verified after the run: no
node/chrome/chromium process matching this worktree or Playwright remains, ports 59608, 60897 and
52203 have zero listeners, working tree holds only the two intended edits plus this evidence
directory. Final free RAM: 3794 MB.
