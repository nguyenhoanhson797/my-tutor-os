# Testing strategy

This document states what proof a change must carry before it merges, and how
the existing suites relate to that proof. It is a policy for authoring evidence,
not a report on any single run.

## Guardrail

**Required CI checks stay green under every rule in this document.** The
strategy changes what proof is authored for a change; it never permits skipping
a required gate, deselecting a required CI selection, or weakening an
assertion. A proof may change form — for example from a new unit test to render
proof for a presentation-only change — only by replacing it with
equal-or-better evidence for the same behaviour, recorded in the pull request.

A check must prove the behaviour it names. Evidence that merely looks green,
or that proves a proxy for the behaviour, is not evidence.

## What the suites prove

The repository has several suite categories. Each proves a different class of
behaviour, and none substitutes for another outside its class.

| Suite category | What it proves |
|---|---|
| Backend platform tests (CI form, with PostgreSQL and Redis services) | Platform behaviour on real data paths: authentication, the agent gateway and agent tasks, planning, identity, rate-limit storage, migrations, transactions and concurrency. This is the merge authority for backend behaviour. |
| Backend platform tests (offline selection, no database or Redis services) | Everything in the platform backend that does not need services: router and service logic, agent test doubles, and limiter units. A green offline run never proves a database-backed path. |
| Backend platform tests (PostgreSQL selection) | The database-backed behaviour the offline selection cannot prove: transactions, job and ledger writes, and other persistence paths. |
| Agent tests within the platform backend | Agent gateway behaviour, agent tasks, provider resolution, billing layers, and agent loops and runners. This is heavy logic: a render cannot prove it. |
| Backend test trees outside the platform scope | Upstream product behaviour in areas such as services, API, agents, capabilities, and reading. These trees hold real tests, but see "Suites outside the default gated scope" below for what their results may be cited as. |
| Agent manifest check | The generated agent manifest matches the tracked file list. It catches generated-file drift that no render or behaviour test can see. |
| Web component tests (rendered in a test DOM) | Component behaviour in a simulated DOM: interaction flow, routing and state, accessibility semantics, and copy wiring. This is valuable behaviour proof, but it does not prove layout, viewport, or pixel-level rendering in a real browser. |
| Web node tests | Pure logic with no DOM: library helpers, formatting, token and contract generator inputs, and guard helpers. |
| Web static guards (design tokens, generated contracts, architecture and layer boundaries, file-size budgets, locale completeness, typecheck, lint) | Cross-cutting drift that no per-feature test or render can prove: tokens in sync, generated contracts current, layering respected, budgets respected, and every locale key present in every locale. |
| Web build and route budgets | The web application actually builds, and routes stay inside their size and performance budgets. |
| Desktop tests (Node and Python) | Packaged-application logic: install guards, configuration and database initialisation, marketplace transport, port adoption, and release preparation. |
| Lint, format, migration-graph, and import checks | Style and format drift, a sane migration graph (exactly one migration head), and checkout import correctness. Each is deterministic. |
| The local pull-request gate | Bounded local evidence before merge: each step has a bound, a bounded step that is killed is reported as interrupted rather than as a pass, and worker counts scale to available resources. The gate is local pre-merge evidence; CI remains the merge authority. |
| Redis integration tests (the `redis_integration` marker) | Behaviour that requires a real Redis service. See the ruling on this marker below. |
| Release image builds | Release container images build. This is a release activity, not a test suite. |

## (a) Change class and required proof

| Change class | Required proof | Gate and CI expectation |
|---|---|---|
| Heavy logic — authentication, billing, rate limiting, agent resolution and loops, the data layer, parsers, generators, install and packaging logic | Tests written with the change, failing-first where practical. Logic that touches the database adds database-integration coverage. | The relevant selections are green in CI at the exact head. The local gate runs its database selection when the change touches database paths. |
| UI-only — presentation, layout, styling, wiring over already-tested logic, copy-neutral structure | Render proof under rule (b): an actual render at stated viewports, a self-test run, and a self-judge statement. New heavy mocked scaffolding is not required. A new test is required only for behaviour a render cannot show (see rule (b)). | Existing suites stay green in CI. A UI claim with no render proof is challenged in review. |
| Config and tooling — compose files, CI workflows, gate scripts, build configuration | Self-test by running the tool: the gate step or workflow is exercised at least once on the change, and configuration is validated where CI validates it. | Gate-script changes run the local gate at its full tier. CI is green. |
| Migration — schema or data changes | Tests plus database proof: the upgrade, and the downgrade where one is defined, are exercised in the CI backend job. The migration graph keeps exactly one head. | CI backend job green. The local gate runs its database selection. |
| Copy and locale | Mechanical proof: the locale parity and audit guards are green. A render sample of the changed strings in at least one affected locale and in the fallback locale, with a self-judge statement. | The guards run in CI on every pull request. |
| Docs | No tests. The reviewer checks claims and links against the code at the same head. Generated-contract guards already cover contract documentation. | Documentation-only pull requests still pass CI. |

## (b) New test, or render proof, for UI changes

Write a new test when any of these is true:

- the behaviour has branches or state that a render cannot reach;
- failure would be security-, money-, authentication-, or
  data-integrity-bearing;
- the test is a regression reproduction: the test is written first, then the
  fix;
- the logic is reused across surfaces, so one test covers many renders.

Render proof suffices when the change is presentation over already-tested
logic and the behaviour at risk is what the user sees or does. Render proof
means an **actual render of the application** at the stated viewports — not a
mockup, and not component isolation in a simulated DOM — together with a
self-test run that exercises the paths, and a self-judge statement.

The self-judge statement in the pull request or report must contain all of:

1. the viewports and the route and state rendered;
2. what was exercised — the clicks, inputs, and paths actually run, not merely
   viewed;
3. the expected result and the seen result for each exercised path;
4. any deviation from the specification or mockup, named, or an explicit
   statement that there is none;
5. an overflow, truncation, and console-error check.

Without screenshots from an actual render at the stated viewports there is no
UI proof, whatever the mockups say.

## (c) Runtime budgets

The following are project policy ceilings, tracked over recent pull-request
runs. They are ceilings, not measurements.

| Run | Ceiling |
|---|---|
| CI backend job | 12 minutes |
| CI web job | 10 minutes |
| CI desktop job | 3 minutes |
| Local gate, fast tier | 20 minutes |
| Local gate, full tier | 60 minutes |

A breach means a run over its ceiling. **Breach on 2 of the last 5 runs
triggers a split proposal**: the pull request that breaches the budget must
carry a proposal to split the work — for example sharding the backend suite by
directory, or sharding the web suite by worker count and files. A split
proposal never shards by deleting or deselecting selections. The same
obligation applies when one suite exceeds 60% of its job.

## (d) Flaky-test policy

A flake is a failure at an unchanged head on rerun, or a bound-kill
(interrupted, hang, or timeout) without a code cause at that step.

- Record first, decide second. A flake record states the test, the date, the
  head, and the run. A later rerun-pass does not erase the record.
- Quarantine threshold: three or more flakes of one test within 30 days, or
  two bound-kills of one step class, triggers a quarantine review by QA and
  devops, with a named owner recorded.
- Quarantine form: a skip or expected-failure carrying its reason, date,
  owner, and tracking reference in the record, with an **expiry of at most
  30 days**. An expired quarantine reverts to failing — the skip is removed —
  unless it is renewed with new evidence. There are no silent permanent skips,
  and a skip without a reason, date, owner, and tracking reference found in
  review is a blocking finding.
- No weakened assertions to cure flakes. A timeout increase requires recorded
  load evidence.
- Bounded-kill results count toward the thresholds above and never count as
  pass evidence.

## (e) Deletion and merge criteria

A test may be deleted only with stated evidence in the pull request showing at
least one of:

1. the behaviour it proves no longer exists;
2. another retained test asserts the same input and state with an
   equal-or-stronger oracle — the retained test is named;
3. it asserts only presentation that render proof under rule (b) now covers
   for that change class.

Suites outside the default gated scope are retired only per directory, after
an evidence run, under the ruling below. Never delete a test to make a red
gate green. Never merge two tests unless the merged test asserts every
behaviour both of them asserted.

## (f) Gate tiers

The local gate has two tiers. The tiers differ in scope and execution; neither
drops required evidence, because CI is the merge authority in every tier.

- **Fast tier** (the pull-request-local tier) provides velocity evidence.
  The backend platform scope is not narrowed: the offline selection runs the
  full platform tree. The database selection runs exactly when the change
  touches database paths, or when explicitly requested. Web tests run a
  changed-path selection with a diff-named fallback, and the verdict discloses
  that this evidence is narrower than a full web run. Deterministic guards —
  tokens, contracts, architecture, locale completeness, boundaries — always
  run. Lint may be scoped to changed files where that is
  deterministic. The fast tier may run steps in parallel waves.
- **Full tier** (used for reference runs, main, releases, and gate-script
  changes) adds the database selection unconditionally, the full web test
  suite, the web build and route budgets, and whole-tree lint and typecheck.
  It runs sequentially.

In every tier, CI carries the required checks: the backend with PostgreSQL and
Redis, the full web check (guards, full web tests, build, and route budgets),
and the desktop suites. Verdicts cite the CI run at the exact head. No tier
mapping substitutes a narrower local selection for required CI evidence: the
tier mapping changes the preferred proof, and required checks are never
skipped.

## Suites outside the default gated scope

Test suites outside the default gated scope do not count as gate evidence,
even when run ad hoc. They receive a scheduled, report-only whole-tree run
first. After that evidence exists, living suites migrate into the gated scope
directory by directory, or are retired per directory with evidence runs under
rule (e). Until a suite is migrated, its results must not be cited as gate
evidence in any verdict.

## Redis integration tests

Tests carrying the `redis_integration` marker run in CI with their environment
set. They are not deleted.
