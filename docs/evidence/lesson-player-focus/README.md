# Lesson player focus layout — evidence

Before/after captures for the learner lesson player (item 49, second half).
The read face is opened with `?mode=lesson` in both sets, because the player
otherwise opens on the saved Guided face. Both sets render the same fixture
course and lesson, so the before/after comparison is like for like.

**Capture method.** Both runs are Chromium (system Chrome via Playwright) at a
1× device scale. Every `/api/v1/**` request the page makes is fulfilled in the
browser with a fixture session, enrollment, release and lesson, so no sign-in
was needed, no session or learner data was read from the API, and nothing was
written to the API or the owner's database. The page HTML itself is served by
the server named on each line. Only the Next.js dev overlay is hidden.

## After (branch `nguyenhoanhson797/lesson-focus`)

Served by this branch's `next dev` on `127.0.0.1:3302` (`--webpack`, isolated
`.next-evidence`), fixture API routing as above. The bar is one 48px row at
every width: back, course and lesson, the progress cluster, `Read`/`Guided`,
and — from 1024px — previous/next, the outline and tutor toggles and focus.
Below 1024px the lesson nav, the outline, the tutor and focus fold into the
overflow menu, so a phone keeps the same single row the builder has.

| File | One line |
| --- | --- |
| `after-lesson-1920.png` | 1920×1080, outline and tutor columns open, every control inline in the bar. |
| `after-lesson-1440.png` | 1440×900, outline and tutor columns open, same one-row bar. |
| `after-lesson-1024.png` | 1024×768, outline column open, tutor collapsed (drawer at this width); toggles still inline. |
| `after-lesson-390.png` | 390×844, both panels closed: one 48px row with back, lesson, `2/7`, `Read`/`Guided` and the overflow menu. |
| `after-lesson-focus-1440.png` | 1440×900 after `Ctrl+.` (focus mode): both panels gone, lesson full width, bar unchanged. |
| `after-guided-1440.png` | 1440×900 Guided face sanity check (route keeps its own back link; not part of the approval set). |

## Before (owner's running web)

Served by the owner's running web on `127.0.0.1:53000`, read-only GET requests
for the page only; the same fixture API routing answered every `/api/v1/**` call
in the browser. No sign-in, no restart, no write.

| File | One line |
| --- | --- |
| `before-lesson-1920.png` | 1920×1080, global top bar + icon rail + centred 1100px page, Ask Tutor closed. |
| `before-lesson-1440.png` | 1440×900, same chrome, sticky title/progress row inside the reading column. |
| `before-lesson-1024.png` | 1024×768, same chrome, no side panels. |
| `before-lesson-390.png` | 390×844, global top bar, section row and Ask Tutor button. |

There is no before focus-mode image: the lesson player had no focus mode
before this branch. `Ctrl+.` did nothing on the before page.
