# Item 298 — block grouping in the agent activity drawer (evidence)

Production renders of the grouped drawer from the production build of branch
`nguyenhoanhson797/feat-tutor-ui-block`, opened from the PR 384 build pill
(session/task-scoped, keyboard) and from the PR 391 chromeless studio entry
(pointer), at 1440, 1024 and 390, expanded and collapsed. Seed data only: the
standalone production server was driven headlessly (`headless: true`) while
every `/api/v1` read was answered from seed JSON in the driver (seed session,
seed course/draft, one seeded build task with 16 `course_build.*` / tool /
thinking events). No owner account, course or conversation data is in any
shot, and no real build ran.

The seeded long run carries four blocks — lesson `Practice` (3 rows), lesson
`Review` (5 rows incl. the `review_rejected` failure and its retry), payload
`block_id` `seed-block-a` (2 rows) and `seed-block-b` (2 rows) — plus an
ungrouped remainder under the turn (the run's started/usage rows and one tool
result, 4 rows) rendering headerless exactly as before.

## Shots

| File | What it proves |
|---|---|
| `pill-1440-drawer.png` | Drawer from the pill by keyboard (focus + Enter): turn header, ungrouped remainder, then Practice / seed-block-a / Review / seed-block-b block headers with counts, detail pane right. Focus ring on the Practice header. |
| `pill-1440-drawer-collapsed.png` | Practice and Review collapsed by pointer/keys: headers stay with counts and `aria-expanded=false` state, their rows leave the tree. |
| `pill-1024-drawer.png`, `pill-390-drawer.png` | Same grouped drawer at tablet/phone widths (bottom sheet at 390). |
| `pill-390-drawer-collapsed.png` | Phone width with both lesson blocks collapsed. |
| `chromeless-1440-drawer.png`, `chromeless-390-drawer.png` | Drawer opened from the studio chromeless entry (pointer), task-scoped like the pill. |
| `chromeless-1024-drawer-collapsed.png` | Chromeless open at 1024 with `seed-block-b` collapsed by pointer. |

Driver self-tests (all passed in the same drive): ArrowDown/ArrowRight move
selection and open the detail; a block header collapses/expands by Enter,
ArrowRight and ArrowLeft; the kinds filter keeps in-block tool rows and drops
the lesson blocks it empties; search `review_rejected` narrows inside blocks
and the emptied Practice block disappears; the detail pane opens for a row
inside a block.

## Inventory (memo `docs/design/79-agent-activity-drawer-ui.md`, PR 169)

Grouping key order, §3 (restated §5): **mode > session > turn (task) >
course > block**. Each level is a sticky group row with a count and a collapse
chevron; the block level is absent when the run has no block; the turn level
collapses to nothing for a single-turn session. Backend memo (PR 167):
grouping is a client grouping over the session list, with `course_id` /
`lesson_id` / `block_id` read from task scope/inputs; lesson and task appear
where they exist.

What main already had: session and turn groups (`buildTree`), sub-agent span
collapse, no course or block level (the model's own comment promised them).

Ambiguities and the readings taken (smallest consistent with existing event
kinds; backend unchanged, no new event types):

1. **Mode and course levels.** A drawer view loads one session, so mode is
   the header badge/breadcrumb and the session's one course would add a click
   with no information. Both collapse to nothing, extending the memo's own
   single-turn rule by analogy. A payload `course_id` still prefixes block
   keys, so the same block id under two courses never merges, but no course
   header is drawn (deviation, stated).
2. **The block key.** `ActivityEvent` has no block field, and the memo never
   names a per-event field. The backend's stored payload vocabulary does:
   `block_id` (task `SCOPE_KEYS`, the sessions API scope projection,
   `assist_block` tasks) and `lesson_id` (every `course_build.lesson` and
   `course_build.agent` payload in `course_build.py`). Reading chosen:
   block key = payload `course_id` prefix + `block_id`/`blockId`, else
   `lesson_id`/`lessonId`; title = `block_title`|`title`|`module_title`|id.
   So `build.lesson` rows and lesson-scoped `course_build.agent` rows group
   under their lesson, and any row whose payload carries a block id groups
   under that block. Tool arguments are *not* read: stored events carry args
   as a redacted summary string, so an args object exists only in the lab
   fixture, and grouping on it would split a tool call from its result.
3. **Everything else stays ungrouped**: run, input, message/thinking (unless
   the payload carries an id), model, proposal and sub-agent rows without a
   payload scope id render headerless under their turn, in place.
4. **Order.** Segments sit at their first row's position and bucket by key,
   so interleaved lesson writes cluster by lesson instead of alternating;
   the render window still slices rows in stored order.
5. **Collapse/expand.** The memo specifies it for every level (§3 chevron,
   §4 arrow keys, aria-expanded buttons), so session, turn and block headers
   are real buttons: native Enter/Space activation, ArrowRight/ArrowLeft,
   kit `focusRing`, chevrons, counts, and names of the form
   “`<title>` · Collapse/Expand group” from the already-localised
   `activity.json` keys (no new strings). Collapsed state is view state in
   the drawer only; filters, search, nesting and redaction are untouched
   (segments are rebuilt from the already-filtered/search rows).

Redaction note: grouping reads only the scope-id fields above; payload text
renders exactly as received, as before.

## Self-judge against the PR 169 mocks (`docs/evidence/agent-activity/`)

- Matches: right-hand drawer at 1440 with tree + detail, mode badge/pills,
  Live marker, search and header count; full-screen sheet at 390; group
  headers are sticky rows with counts and chevrons (`▾`/`▸` via lucide) as
  the mock's single “Run” group row; sub-agent rows keep their exact row
  components and one-level indent inside blocks.
- The mock shows only the collapsed-to-one “Run” group for its short curated
  run; this slice adds the memo's block level under it, which the mock's run
  (no block ids) does not reach — with no payload ids the tree is unchanged.
- Deviations: colours follow the active theme's tokens (default `pop`
  theme), not the mock's fixed purple; there is no course header (reading 1
  above); lesson block titles come from the payload `title` when present
  (the fixture/seed shape) and fall back to the lesson id against the real
  backend, whose `course_build.lesson` payloads carry `lesson_id` only —
  the same pre-existing rendering choice PR 384 recorded.

## Method (repeatable)

Fresh `npm ci`, one `npm run build` (exit 0). The standalone server was
spawned hidden (`Start-Process -WindowStyle Hidden`, log redirect, exact PID
recorded, torn down by that PID, port 32198 confirmed free after), and
headless Chromium (`headless: true`) drove the built UI: pill by keyboard,
chromeless entry by pointer, block headers by Enter/ArrowRight/ArrowLeft and
pointer, filters/search/detail by pointer and keys. The first pill-1440 shot
was taken after the ArrowLeft collapse check with the block still collapsed;
the driver was corrected to re-expand before capture and re-driven against
the *same* build artifact. Free-RAM samples immediately before the build and
each browser stage: 4.43 GB before the build, 4.39 GB, 4.18 GB and 4.06 GB
before the browser drives (gate: ≥ 3.0 GB).

The first CI run then failed the file-size gate (`model.ts` 752 and
`AgentActivityDrawer.tsx` 808 lines over the 700 budget), so the grouping
code was split without behaviour change — `blockOf`/`segmentsOf` into
`shared/agent-activity/blocks.ts`, the tree rendering into
`ActivityTreeView.tsx` — and, as the stated reason for a repeat build, the
artifact was rebuilt once (4.45 GB free before it; 4.20 GB before the final
browser drive) and every shot here was retaken from that final artifact with
all driver checks passing again. API reads were intercepted with seed JSON
against the standalone artifact (no backend process), so streamed live-tail
grouping against a real task is not pictured; the empty SSE stream
exercises the pause/refresh path only. Not verified here: lesson-bar
chromeless entry (same drawer component, covered by PR 391's shots),
multi-turn session collapse in the browser (unit-tested), and live-append
into an expanded block (unit-tested through the row log in the drawer
specs).
