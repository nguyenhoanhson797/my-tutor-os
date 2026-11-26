# Course grid token track - before/after

The Discover course grid after moving #137's 18 rem minimum card track from a
raw arbitrary class to a design token:

- `features/market/CourseGrid.tsx` uses `grid-cols-course-cards`.
- The utility is generated from a new `gridTemplateColumns` entry,
  `repeat(auto-fill, minmax(min(100%, var(--dimension-course-card)), 1fr))`.
- `--dimension-course-card` is `18rem` in the shared `dimensions` scale.

**Capture method.** Chromium (system Chrome via Playwright) at a 1x device
scale, driven by [`capture.mjs`](./capture.mjs). The page HTML was served by
this branch's `next dev --webpack` on `127.0.0.1:3317` with an isolated
`.next-evidence` dist directory. Every `/api/v1/**` request is fulfilled in the
browser from a six-course fixture, so there was no sign-in and no API or
database read or write. Nothing was written to the owner's running product or
database. Only the Next.js dev overlay is hidden.

The **before** set is the same tree and fixture with `COURSE_GRID_COLUMNS`
temporarily set back to the raw class
`grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]`; the **after** set
is the committed token class. Both sets were captured minutes apart from the
same fixture and theme.

| File | One line |
| --- | --- |
| `before-1440.png` | Raw arbitrary class at 1440x900: two 408 px cards beside the filters and the rail. |
| `after-1440.png` | Token class at 1440x900: two 408 px cards; byte-identical to the before frame. |
| `before-390.png` | Raw arbitrary class at 390x844: one 358 px full-width card. |
| `after-390.png` | Token class at 390x844: one 358 px full-width card; byte-identical to the before frame. |

Computed track from the live page: `408px 408px` at 1440 and `358px` at 390 in
both sets.

## Hashes

```
E018705D04493EDE97901579830DD53FAF14328D09B27375F8FEAB6190D4CEA0  before-1440.png
E018705D04493EDE97901579830DD53FAF14328D09B27375F8FEAB6190D4CEA0  after-1440.png
AA75B31353E156ED7105D0C1E00D98AD154A8AB550532C801858724DB5ACC757  before-390.png
AA75B31353E156ED7105D0C1E00D98AD154A8AB550532C801858724DB5ACC757  after-390.png
```

The pairs are identical, so the card look #137 shipped is unchanged.

Run it again with:

```bash
node docs/evidence/coursegrid-tokens/capture.mjs http://127.0.0.1:3317
```
