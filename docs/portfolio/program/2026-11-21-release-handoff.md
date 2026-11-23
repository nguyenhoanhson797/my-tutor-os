# Release handoff - 2026-11-21

Everything below is prepared and verified. Two acts are reserved for the owner and cannot be
performed by an agent without faking a record: opening the master-store seat session and
approving the release. The commands are exact.

## 1. The candidate

| repo | commit (tag target) | HEAD now | tree |
|---|---|---|---|
| `mytutoros-web` | `c107aa741e3b78b36bf732d754d55f3f02ad60c7` | `e3a6fcc` (store only) | clean |
| `mytutoros-api` | `c568e34dd59108bc9f708d64adea165278d37641` | same | clean |
| `mytutoros-agent` | `4cd67e6dd03affa08a4702b62297eb92373c67fd` | same | clean |

The web tag target is `c107aa7`, not HEAD: the two commits after it (`c1c691a`, `e3a6fcc`)
are rail store records. The proof is bound to the code SHA, and both E2E modes were run at
it with `dirty` zero on all three trees.

Tag name: `v0.1.0-beta.1` (from `docs/blueprint/18_ROADMAP_TO_REAL_USERS.md`; change it here
and in the three commands if you want a different one).

## 2. Owner act 1 - open the seat session

The master store refuses writes from a tokenless caller, and the previous session expired:

```
rail gate
  warning session_stale: the session for seat 'portfolio-lead' expired and remains
```

From a terminal you control:

```powershell
rail seat close portfolio-lead
rail seat open portfolio-lead --print-env
```

`--print-env` prints a `RAIL_SESSION` value. Put it in your shell for the rest of this page.
An agent session cannot mint it, which is the point: the store records who approved what.

## 3. Owner act 2 - tag, then record the approval

```powershell
cd mytutoros-web      ; git tag -a v0.1.0-beta.1 c107aa7 -m "three-service cutover: web c107aa7 api c568e34 agent 4cd67e6"
cd ..\mytutoros-api   ; git tag -a v0.1.0-beta.1 c568e34 -m "three-service cutover: web c107aa7 api c568e34 agent 4cd67e6"
cd ..\mytutoros-agent ; git tag -a v0.1.0-beta.1 4cd67e6 -m "three-service cutover: web c107aa7 api c568e34 agent 4cd67e6"
```

Tags are local; nothing in this page pushes or deploys.

Then the release record, in the master store, once with the session set:

```powershell
rail read show release-project-1-cutover --expect <etag>   # read first, take the etag
rail change move release-project-1-cutover <status> --expect <etag>
```

The gate is `release (checks, acceptance, review, human)`. The three checks and the review are
already recorded at `c107aa7`; the human step is the part only you can sign. If the rail asks
for a typed phrase, it prints it.

After that, write the tag set into the release record body (or `rail loop result`) so the
approved release names the same three SHAs the proof does.

## 4. Register the scale slice (also needs the session)

The scale plan is `docs/blueprint/21_SCALE_ARCHITECTURE.md`. The first slice is below;
register it as a master slice under the cutover project, then its child items per repo.

Suggested title: `Scale baseline P0 - measurable beta`

Body (save as `scale-baseline-p0.md` and pass with `--body-file`):

```markdown
## Objective

Make the beta measurable and remove the three defects that make a 10x redesign instead of a
capacity step: the app-side search scan, mail in the request path, and no telemetry.

## Acceptance

- A load baseline exists for the mixed read path, the search path and an agent turn, with the
  budgets in 21_SCALE_ARCHITECTURE.md section 5 as thresholds, and it is repeatable by one
  command.
- Search answers from the Postgres full-text projection, keeps the existing response contract,
  and meets p95 < 500 ms at 100k courses with no full scan in the plan.
- Sign-up and verification do not send mail in the request path; failures retry and land in a
  dead-letter row.
- OpenTelemetry traces and RED metrics are exported; alerts exist for disk, queue wait,
  provider error rate and p95.
- The web image and a three-service compose exist, and `deploy.sh <tag>` plus smoke is proven
  on a staging host.

## First step

The baseline before the fix, not after: seed a catalog of at least 100k courses in a scratch
database, measure the current search endpoint, then change the implementation and re-measure.
```

## 5. What is already done

- `docs/blueprint/21_SCALE_ARCHITECTURE.md` - design, invariants table with evidence, phases,
  budgets, and decision 1 (managed from P1) recorded.
- `docs/portfolio/program/2026-11-20-three-service-proof.md` - the proof at `c107aa7`.
- Both E2E modes at `c107aa7`, evidence copied, item closed with a separated review.
- Web gate passes; the two stale fast checks were re-run at `c107aa7`; remaining warnings are
  the `fe-agent-ui` budget and untriaged reports, both already known.
