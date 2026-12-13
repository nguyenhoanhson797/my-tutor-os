# Item 262 — builder build pill (evidence)

Production renders of the builder with the course-build pill replacing the old
progress bar and detailed expansion, from the production build of branch
`nguyenhoanhson797/item262-build-pill`. Seed data only: an isolated throwaway
Postgres/Redis stack (own compose project, ports and volumes, since removed), one
seed user (`seed.proof@example.invalid`), one seed course ("Seed proof course",
4 lessons), and one seeded `course_build` task whose `course_build.*` events were
appended through the backend's own `append_event`. No owner account or course
data is in any shot, and no real build was run.

## Shots

| File | What it proves |
|---|---|
| `builder-1440-running.png` | Pill in the builder header where the strip was: "Building 25%" with the 2 px brand bar; no progress bar, no details toggle, no expansion. |
| `builder-1024-running.png` | Same pill at the tablet width. |
| `builder-390-running.png` | At 390 the pill keeps the percent only ("25%"), 44 px touch height. |
| `drawer-1440-from-pill.png` | Drawer opened from the pill by keyboard (focus + Enter): mode `build` pressed (pre-filtered), this run's lesson rows including the `review_rejected` failure. |
| `builder-1440-done.png` | Same run finished (all lessons done, `course_build.done`, job succeeded): pill reads "Built". |
| `builder-390-done.png` | Done pill at 390. |

The running run also carries the retry touchpoint as events in the same run: the
second lesson failed (`review_rejected`), then reads `writing` again before
finishing done — visible as the failed lesson row in the drawer shot and as the
failed → writing → done sequence in the event log.

## Self-judge against the PR 169 mocks (`docs/evidence/agent-activity/`)

- Drawer at 1440 matches the mock's shape: right-hand panel, `build` badge,
  mode pills with `build` pressed, tree left and detail pane right, Live marker.
- Pill matches the memo inventory: 28 px tall in the strip's place, states
  Queued / Building N% (brand) / failed (danger) / Built (success), no chevron,
  no expansion.
- Percent is one source with the drawer: the pill folds the same
  `GET /agent/tasks/{id}/events` `course_build.*` rows the drawer loads
  (`buildProgressPercent` over `reduceCourseBuild`).

Deviations, stated plainly:

- Colours follow the active theme's tokens (the shots are the default `pop`
  theme, pink brand-soft), not the mock's fixed purple palette — tokens only.
- The in-pill progress bar is subtle at 25% in this theme.
- Drawer lesson rows show truncated lesson UUIDs rather than titles: real
  `course_build.lesson` events carry `lesson_id` only. That is the merged
  drawer's existing rendering, unchanged here.
- Percent counts done lessons over the plan (`buildProgressPercent`, as merged
  and tested: failed lessons are not progress), not the memo draft's
  `(done + failed)` formula.
- `aria-expanded` on the pill is true only while the drawer is open for this
  task (the top-nav precedent), rather than the memo's static `false`.
- The done pill at 390 keeps the word "Built" (there is no percent to keep).
