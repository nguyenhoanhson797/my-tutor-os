# Settings simplification — step-0 memo (reconstruction)

> **Reconstruction label.** This file is a reconstruction, landed in PR #514
> under the CTO decision in msg_934bb0d05e05. It is rebuilt only from two
> surviving records: (1) item 78 entry e865, relayed through the coordinator
> summary because the e865 text itself is not in-tree, and (2) the item-78
> rail record
> `context-rail/items/slice/settings-simplification-six-pages-three-layers-one-kit.md`
> ("Settings simplification: six pages, three layers, one kit", status
> planned, source item 78). The original measurement is not on main: this
> memo file did not exist at origin/main `1250877d`, and the rail record
> itself is present only in a checkpoint tree (`e0708d04`), also not on
> main. **Every number below is listed only where one of those two records
> supports it; any figure the two records cannot support is marked
> unsupported and omitted rather than reconstructed.** No new measurements
> were taken for this reconstruction.

## What the rail record says

- Objective: reduce the settings area to six pages with three layers built
  on one shared kit.
- Acceptance: a settings memo is approved; the screens are rebuilt on the
  kit.
- Source: item 78.

## Supported facts (item 78 entry e865, via coordinator summary)

### Navigation size

- 24 nav rows for an admin; 6 on platform (22 legacy). [supported counts
  only — the row-by-row enumeration is **unsupported**, see below]

### Clicks to a key

- Clicks-to-key: 5 (6 legacy), against a target of 3, which needs a
  one-click preset. [supported counts only — the counting method is
  **unsupported**]

### AI keys

- 4 of 12 AI keys are aliases; 8 are real pages.

### Platform-mode surface

- Usage & Status is empty on platform.
- Skills & Tools is legacy/admin-only there (on platform).
- `progress` is a learner page, not a settings page.
- A collapsed one-item AI group on platform is an IA bug.

### Agents / AI & Models split

- `/settings/agent` stays Agents; providers live in AI & Models, with a
  picker link.

### Coupling

- 52 of 96 settings files are legacy-store-coupled.

### Sizing

- Step 1: 5–7d. Step 2: 6–9d. Step 3: 8–12d. Step 4: 5–7d. Step 5: 5–7d.
  Total: 29–42d. (What each step contains beyond this sizing is
  **unsupported** by the two records.)

### Locales

- Nav is en/zh-only.
- There is a 7751-key locale conflict risk with the item 75 chat move.
  (Any per-locale key breakdown beyond the supported 7751 figure is
  **unsupported**.)

### Existing kit inventory (recorded as already present)

- StatusChip, Field, Callout, Select, Dialog, EmptyState,
  useStagedSettings. The kit is to be built on top of these, not
  duplicated.

## Unsupported — deliberately not reconstructed

The following are **unsupported** by the two surviving records and are
therefore absent from this reconstruction. If the original step-0 memo
stated them, they must be re-measured, not recalled:

- The row-by-row navigation table behind the 24 / 6 / 22 counts.
- The clicks-to-key counting method behind 5 (6 legacy) vs target 3.
- Per-locale key counts or a conflict list behind the 7751-key figure.
- The contents of steps 1–5 behind the 5–7d / 6–9d / 8–12d / 5–7d / 5–7d
  sizing (29–42d total).
- Any per-page field counts, layer assignments per field, or dates.

## Provenance note

Verified while landing this reconstruction: the rail file above was read
from checkpoint commit `e0708d04`; `git grep e865` over that tree finds no
e865 entry (only lockfile hash collisions), and neither the rail file nor
this memo exists on origin/main. That is why the e865 facts above are
attributed to the coordinator summary rather than quoted.
