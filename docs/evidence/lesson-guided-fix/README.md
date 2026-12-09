# Guided lesson face — header, lesson map, three columns

Before/after captures for the Guided face of the learner lesson player
(`/learn/courses/<enrollment>/lessons/<lesson>?mode=tutor`). Both sets render
the same fixture course and lesson, so the comparison is like for like.

**Base / before:** PR #121 head `a4f1f8c`. #121 merged while this work ran
(`af38cd4`), so the branch was rebased onto `origin/main` `eb87f3a` before the
after set was captured. The before set is the pre-fix tree at `a4f1f8c`, where
the owner's screenshot came from; it was captured by putting this branch's
tracked changes aside on the same server, then restoring them. **After:** this
branch head `87fd780`.

**Capture method.** Chromium (system Chrome via Playwright) at a 1× device
scale, driven by [`capture.mjs`](./capture.mjs). The page HTML is served by this
branch's `next dev --webpack` on `127.0.0.1:3318` with an isolated
`.next-evidence` dist directory. Every `/api/v1/**` request the page makes is
fulfilled in the browser from a fixture session, enrollment, release, lesson,
notes, agent status, lesson settings and thread. The fixture is a 24-block
lesson at `0/24` (the owner's screenshot state), including the "Probe heading"
text and one image with no alt text. There was no sign-in, no session or learner
data was read from the API, and nothing was written to the API, the owner's
running product or the owner's database. Only the Next.js dev overlay is hidden.
`tsconfig.json` and `next-env.d.ts` were restored to their committed bytes.

Run it again with:

```bash
node docs/evidence/lesson-guided-fix/capture.mjs after http://127.0.0.1:3317
```

## After

| File | One line |
| --- | --- |
| `after-guided-1440.png` | 1440×900: lesson map, transcript and notes rail; the header is one row (back, avatar, title/meta, tutor style, map toggle, Read/Guided) and the primary Start button is a normal 40px control. |
| `after-guided-1024.png` | 1024×768: map + transcript; the secondary actions (tutor style, `Lesson context · 0/24`) take their own header line and never overlap. |
| `after-guided-390.png` | 390×844: one column, the same two header rows, no horizontal scroll; the map and context are behind the drawer trigger. |
| `after-header-1440.png` | Close-up of the header where the collision was: title, tutor style, map toggle and Read/Guided in one row. |
| `after-header-1024.png` | Close-up: primary row plus the secondary line. |
| `after-header-390.png` | Close-up: phone header, two rows, 40px targets. |
| `after-outline-open-1440.png` | The left lesson map with every group expanded: real heading groups and per-block labels (callout title, code first line, image alt, file/video title, diagram alt, quiz prompt, `Divider`), with pending dots. |
| `after-outline-open-1024.png` | The same map and grouping in the two-column layout. |
| `after-outline-open-390.png` | The same map inside the "Lesson context" drawer (one component, not a second navigation). |
| `after-outline-closed-1440.png` | The map collapsed to its 48px rail through the header toggle; the transcript widens and the notes rail stays. |
| `after-outline-closed-1024.png` | The map collapsed at 1024; the transcript keeps the window. |
| `after-outline-closed-390.png` | The drawer closed; the header trigger reopens it. |

## Before (head `a4f1f8c`)

| File | One line |
| --- | --- |
| `before-guided-1440.png` | 1440×900: the "Lesson context · 0/24" chip collides with the "Tutor style" select; the outline rail is a flat list labelled `Callout`, `Text`, `Content`, `Code`, `Image`, … |
| `before-guided-1024.png` | 1024×768: the same collision; the centred 760px header is pushed left by the rail. |
| `before-guided-390.png` | 390×844: the context chip overlaps the tutor-style select. |
| `before-header-1440.png` | Close-up of the collision: title, select and chip stacked into each other. |
| `before-header-1024.png` | Close-up at 1024. |
| `before-header-390.png` | Close-up at 390. |
| `before-outline-open-1440.png` | The only outline the face had at this width: the context rail, always open, identical to the guided shot. |
| `before-outline-open-1024.png` | The same rail at 1024 (identical to the guided shot). |
| `before-outline-open-390.png` | The context sheet with the type-labelled block list. |
| `before-outline-closed-1440.png` | There was no collapse at 1440; the rail was permanent, so this is the same frame. |
| `before-outline-closed-1024.png` | Same: no collapse at 1024. |
| `before-outline-closed-390.png` | The sheet closed, from the header trigger. |

No owner data was touched. None of this reaches the owner's running product
until the engineering lead gates and deploys the branch.

## Notes rail — the in-view block's note

The Guided face's right rail used to ask the reader to choose a lesson block in
a dropdown. It now shows the note of the block that is in view, titled by that
block's first words (with its type as the small tag), and follows the lesson
session as the learner steps. With no block in view it says "Open a block to
add a note" instead of offering a picker.

| File | One line |
| --- | --- |
| `after-notes-block-1440.png` | 1440×900: the rail shows `Heading · Probe heading` and that block's private note; there is no block picker. |
| `after-notes-next-block-1440.png` | The same window after **Start**: the rail has followed to `Callout · Kick-off` and its own note; the previous title and note are gone. |
| `after-notes-block-390.png` | 390×844: the same rail opened as the "Lesson context" sheet on its Notes tab, showing the in-view block's note. |

Captured with [`capture-notes-rail.mjs`](./capture-notes-rail.mjs), which imports
the fixture and route mocks from `capture.mjs` and differs only in giving the
first two blocks a note and holding the tutor lead at `only_when_asked` so
stepping starts no model turn:

```bash
node docs/evidence/lesson-guided-fix/capture-notes-rail.mjs http://127.0.0.1:3341
```

The dev server was `next dev --webpack` on `127.0.0.1:3341` with
`MYTUTOROS_NEXT_DIST_DIR=.next-evidence`, then stopped; `tsconfig.json` and
`next-env.d.ts` were restored to their committed bytes.
