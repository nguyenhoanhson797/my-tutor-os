# PR3: lightweight anonymous /discover, locale catalog split, theme runtime-core (item 473 / 480)

Measured on the heavy slot, **2026-12-21** from ~07:16Z to ~07:25Z UTC, on
`D:/orca/workspaces/my-tutor-os/marlin`, branch
`nguyenhoanhson797/item480-pr3-discover-locale-theme`.

| | |
|---|---|
| Base | `origin/main` `1679830384a82ec2ac4f4a517ea463d60c76f265` |
| Measured head | `1ea6f36b45b9569dc11f82f78a97a8d4d6c9b21c` |
| Branch commits | 9 on top of `origin/main` (see the PR body) || Merge base | `git merge-base --is-ancestor origin/main HEAD` exit 0 |

This directory is the CTO-named `docs/evidence/item473-pr3/` (item 473, PR3 of the
472/473/474 web queue; the branch is named for item 480).

## Files

- `capture-discover.mjs` - the driven-render harness. Starts the existing
  production build hidden on a free port, seeds every `/api/**` route (no backend
  is ever contacted), drives headless Chromium at 1440x900 and 390x844, and
  writes `capture-record.json`.
- `capture-record.json` - head SHA, every assertion with its value, the anonymous
  request log, all RAM gates, teardown state, and the screenshot paths.
- `discover-anonymous-1440x900.png`, `discover-signed-in-1440x900.png`
- `discover-anonymous-390x844.png`, `discover-signed-in-390x844.png`
- `measure-chunks.mjs` - the per-route chunk breakdown, using the same method as
  `scripts/route_budgets.mjs`.
- `chunk-measurements.json` - that breakdown: chunk list and total per route.

## 1. What changed

Four slices, one branch.

**Lightweight anonymous `/discover`** (`a4499172d`). `ProductAppShell.tsx` gains
`DiscoverShell`, mounted by `app/(market)/layout.tsx`. For a visitor with no
session it paints `AnonymousMarketShell`: one Marketplace nav pill, Sign in and
Create account, no skeleton and no connection card. It issues exactly one quiet
`GET /api/v1/auth/session` in the background and never the gate's
`/ui/bootstrap` or `/ui/context` aggregate. When that read returns a user it
upgrades in place to the full `ProductAppShell` on the same URL, with no redirect
and no reload.

**Locale catalog split** (`2ca7d51f8`). Each of the 7 locales keeps authored
translations, templates and plural keys in core `app.json` / `settings.json`, and
moves identity-only entries (value === key, no `{{`, not a plural key) into 12
per-surface catalog files under `locales/<locale>/catalogs/`. Every locale ships
the same 12 files, empty ones as `{}`. `i18n/init.ts` loads core plus catalogs for
the 6 non-English locales; English stays on core, where an identity key resolves
to itself. `scripts/i18n_parity.mjs` and `scripts/i18n_audit.mjs` union the
catalogs; `tests/helpers/locale-files.ts` gives the tests the merged namespace.

**Theme runtime-core split** (`1429660ef`). `generated/BUILTIN_THEME_SOURCES`
moves out of `tokens.ts` into `generated/theme-sources.ts`, and the shell theme
store moves into `runtime-core.ts`, which imports only generated tokens.
`runtime.ts` keeps the validator, compiler and generated antd themes and
registers compiled entries into `runtime-core`. `ThemeProvider`, `theme.ts`, the
root layout and `BrandLogo` consume the light modules directly, so the shell hot
path no longer pulls the validator and compiler.

**Approved 2-line settings import** (`8039ebd80`, CTO ruling
`msg_1c5e81614e89`). `features/settings/sections/GeneralSettingsPage.tsx` line 29
was `import { THEMES, themeHasDark } from "@/shared/design";`; it is now those two
names imported from `@/shared/design/generated/tokens` and
`@/shared/design/runtime-core`. One line replaced by two, no other file under
`features/settings` touched. `themeHasDark` behaviour is identical: the barrel
re-exported it from `runtime-core` already, and `runtime-core` reads the same
`THEMES` object.

Four further commits came out of running the gates on the rebased tree, each
described where it bit:

- `d1093df13` - the theme split made `listingOf` require
  `ThemeDefinition.hasDark`, but `builtinThemes()` returns `ResolvedTheme`, which
  carries `dark` instead, so `npm run typecheck` failed at `runtime.ts:77` with
  TS2345. The listing now passes `hasDark: dark !== null` for built-ins, the same
  value the pre-split function computed there.
- `035860a7f` - two locale guards read `locales/<locale>/settings.json` directly
  and stopped seeing copy the split moved into catalogs. They now read the merged
  bundle; zero keys are missing in any locale.
- `1ea6f36b4` - the discover-shell spec cleared the session store in its own
  `afterEach`, which runs before the shared `cleanup()`, so the store listener
  fired outside `act`.

## 2. Route budgets and chunks

`npm run build` exit 0 (148.9 s) and `npm run perf:check` exit 0, with **every
constant unchanged**:

```
Route budgets (raw production JS; framework and root app shell excluded):
OK   /learn/today                                     131KB / budget 214KB
OK   /learn/courses/[enrollmentId]/lessons/[lessonId]  114KB / budget 321KB
OK   /settings/[section]                              111KB / budget 117KB
OK   /discover                                         45KB / budget 45KB
OK   /create/courses/[courseId]/[tab]                 144KB / budget 1230KB
OK   /learn/courses                                    35KB / budget 37KB
OK   /learn/progress                                   15KB / budget 15KB
OK   /learn/planner                                    63KB / budget 65KB
OK   root-app-shell                                   404KB / budget 1369KB
```

`measure-chunks.mjs` reproduces those same numbers independently, by fetching
each route from the production server, collecting the `<script src>` chunks its
HTML references, and subtracting the framework chunks and the root app shell:

| Route | Route code | Chunks | HTML |
|---|---|---|---|
| `/discover` | **45 KB** | 3 | 27.6 KB |
| `/learn/today` | **131 KB** | 5 | 25.9 KB |
| `/learn/progress` | **15 KB** | 2 | 25.4 KB |
| `/settings/agents` | **111 KB** | 7 | 28.1 KB |
| `/learn/courses` | 35 KB | 2 | 25.5 KB |
| `/learn/planner` | 63 KB | 3 | 25.6 KB |
| lesson | 114 KB | 6 | 28.0 KB |
| builder | 144 KB | 6 | 30.6 KB |
| root app shell | 404 KB | - | - |

What the three rows the brief names say:

- **`/discover` 45 KB against a 45 KB budget**: at the ceiling, not above it. The
  anonymous shell shares the product shell's module, so the budget that existed
  for the signed-in `/discover` still holds; the lightweight shell is what keeps
  it there rather than growing it.
- **`/learn/progress` 15 KB against 15 KB**: unchanged, at the ceiling, not
  growing.
- **`/settings/[section]` 111 KB against 117 KB**: 6 KB of headroom, measured on
  this branch, which carries the approved 2-line import. The settings page no
  longer reaches the design barrel, so it no longer pulls the theme validator,
  compiler, generated antd themes and raw built-in theme sources.

## 3. Browser evidence

Headless Chromium only, on the production artifact, every `/api/**` request
fulfilled by the harness's seed routes (`MYTUTOROS_API_BASE_URL` points at a dead
port, so no backend is ever contacted). **26 assertions, 0 failed**, at both
1440x900 and 390x844:

| Assertion | 1440x900 | 390x844 |
|---|---|---|
| `/discover` HTTP status | 200 | 200 |
| Anonymous chrome paints | Marketplace, Sign in, Create account | same |
| No gate redirect | path stays `/discover` | same |
| Anonymous request log | 1x session, 1x collections, 2x listings, 1x featured | same |
| `/ui/bootstrap` or `/ui/context` on the anonymous paint | **none** | **none** |
| Horizontal overflow | 1440 = 1440 | 390 = 390 |
| Keyboard focus trail (Tab) | 6 stops, focus ring visible | 6 stops, focus ring visible |
| Signed-in upgrade | stays `/discover`, Account menu present | same |
| Console errors / page errors / failed requests | 0 / 0 / 0 | 0 / 0 / 0 |

The anonymous request log is the load-bearing line: a visitor's `/discover`
issues one `auth/session` read and three catalog reads, and never the gate's
bootstrap aggregate. The upgrade is proven by the signed-in screenshots: same
URL, and the compiled rail, Activity and Account menu have replaced the anonymous
actions.

Tabs reach `Marketplace`, the search input, and `Sign in` / `Create account`,
each with a visible focus ring; Enter on a focused link follows it.

### Screenshots

- `discover-anonymous-1440x900.png` - the visitor's catalog: one Marketplace pill,
  Sign in / Create account, the seeded-empty catalog with its own empty state.
- `discover-signed-in-1440x900.png` - the same URL after the session read returns
  a user: compiled rail, Activity, Account menu.
- `discover-anonymous-390x844.png` - the 390-wide visitor view.
- `discover-signed-in-390x844.png` - the 390-wide upgraded view.

## 4. Gates and RAM

Every heavy stage was spawned hidden and sampled immediately before it ran.

| Stage | RAM before (GB) | Result |
|---|---|---|
| `npm ci` | 6.023 | exit 0, 599.8 s |
| `npm run typecheck` (first) | 5.426 | **exit 2**, TS2345 in `runtime.ts` |
| `npm run typecheck` (after `d1093df13`) | 5.587 | exit 0, 29.9 s |
| `npm run test:node` (after `035860a7f`) | 6.186 | exit 0, 343/343 pass |
| targeted vitest | 5.648 | exit 0, 39 files / 402 tests |
| `npm run lint` | 5.794 | exit 0, 0 errors (112 pre-existing warnings) |
| `npm run i18n:check` | 5.925 | exit 0, parity OK, audit 100% on all 7 locales |
| `npm run build` | 5.847 | exit 0, 148.9 s |
| `npm run perf:check` | 6.128 | exit 0, all 9 rows |
| browser evidence | 6.254 | exit 0, 26/26 assertions |
| chunk measurement | 6.215 | exit 0, reproduces the gate |

Never below the 3.0 GB gate. The lowest sample was 5.426 GB.

`package.json` and `package-lock.json` are identical between the old base and
`origin/main`, so `npm ci` installed the same dependency set the branch was
reviewed against.

## 5. Locale split: recomputed, not forced

The rebase conflicted in 14 files - all 7 locales' `app.json` and `settings.json`
- because `origin/main` added 3 and removed 1 key per locale in `app.json` and
added 54 keys per locale in `settings.json`, while the split commit rewrites both
files per locale.

The split was recomputed from `origin/main`'s data with the rule above, and the
result is proven rather than asserted:

- **Union equality per locale.** `union(core app + core settings + 12 catalogs)`
  equals what `origin/main`'s `app.json + settings.json` resolve to under the
  runtime merge order (`app`, then `settings`, then catalogs): en 8238, zh 8238,
  de 8239, fr 8243, pl 8247, uk 8247, vi 8239 keys, with **0 missing, 0 extra,
  0 changed values** in every locale at the split commit.
- **Identity invariant.** No catalog holds a non-identity entry; no key is in
  both a core file and a catalog; no identity-only row is left in a core file;
  every locale ships exactly the same 12 catalog files.
- **The algorithm is faithful.** Run against the *old* base's locale data it
  reproduces the already-reviewed branch tip byte-for-byte across all 14 files
  and 84 catalogs, so applying it to current main cannot silently change policy.
- **Surface assignment.** An identity key keeps the surface it already had on the
  branch. A new identity key goes to the surface that uses it; all 39 new
  settings-kit keys went to `catalogs/settings.json`, and the 3 new auth keys to
  `catalogs/platform.json`.

**Deviations and limits, stated plainly.**

- **The pre-existing locale gaps are cleaned up, not pinned.** At the split
  commit `de`, `fr`, `pl`, `uk` and `vi` lacked English's identity-only
  `"Not configured yet"` and carried their own dead identity rows instead
  (`Noch nicht konfiguriert`, `Der Standardpfad des Tutors` and its siblings).
  Those rows exist in `origin/main` and predate this branch; no code references
  them. A later commit on this branch removes the 11 dead rows and gives
  `"Not configured yet"` the translation each locale had already authored in
  core `settings.json`, so the namespace is now uniform: the parity script and
  the split spec assert **exact** key equality, with no pin and no tolerance
  (only a locale's own `_few`/`_many` plural forms may differ). The Python i18n
  suite reads the same merged bundle through
  `tests/i18n/locale_bundle.py`, so it asserts what i18next actually serves
  instead of one file.
- **Two German copy guards now scan core `app.json` plus the surface catalogs,
  and not core `settings.json`.** That is exactly the scope they had before the
  split, when they read `locales/de/app.json` alone: zero findings there before
  and after, so nothing is weakened. Core `settings.json` carries pre-existing
  offenders that this branch did not introduce and that the guards never saw: 12
  formal-address rows (`Fügen Sie`, `Wählen Sie`, `Bleiben Sie`, ...), 3 em dashes
  (`Nur CLI-Modus — ACP braucht einen Menschen.`, `Ausgeschaltet — nicht
  angeboten`, `„{{title}}“ veröffentlicht — {{status}}...`) and the off-glossary
  `Erziehungsberechtigte` at `settings.nav.guardian.label`. All of these are
  present verbatim in `origin/main`'s `locales/de/settings.json`. They are a
  separate translation cleanup, and deliberately not fixed here.
- **`npm run test:node` runs the whole node lane** (343 tests, 343 pass). The
  full `vitest run` was not run locally: 39 files / 402 tests covering the PR3
  scope and its neighbours were, and the rest stays CI-covered. The suite is
  CI-covered in full.
- **`scripts/check-pr.ps1` was never run** (out of scope by instruction) **and
  nothing was merged.**
- **The browser evidence is seed-mocked.** Every `/api/**` request is fulfilled by
  the harness, so what is verified is the shell's own behaviour - one session
  read, no bootstrap, in-place upgrade, keyboard path, no overflow - not the
  contents of a real catalog.

## 6. Teardown

Every stage killed only its own spawned PIDs, by exact PID.

- `npm ci`, typecheck, test, lint, build and perf stages each ran under a wrapper
  that prints its stage PID, waits for exit, and prints the exit code; nothing of
  theirs survived.
- The browser harness stopped its server with
  `taskkill /PID <serverPid> /T /F` (exit 0, killing the child server too),
  verified the port was free, and recorded the result in `capture-record.json`:
  `taskkillCode: 0`, `portFree: true`.
- The chunk measurement stopped its server the same way (taskkill exit 0).
- No node, next or Chromium process of this run is left; no route-budget, dev or
  Playwright server is running; the working tree is clean.
- An unrelated `vitest` process (PID 23548, another worktree) was left untouched
  throughout, as instructed.
- Final free RAM: 6.31 GB (above the 3.0 GB gate).
