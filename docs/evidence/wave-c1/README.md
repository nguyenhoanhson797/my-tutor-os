# Review wave C1 - assistant Markdown renders in every chat surface

One PR for the owner-review batch: issue **595** on assistant Markdown in chat.

- Branch: `nguyenhoanhson797/wave-c1-chat-markdown` (created off `origin/main` at `2cd73c2ef8f41a8816a6f021dcfa3259892f61cf`)
- `origin/main` moved after the branch was cut to `9fa8260a0cbab533ea04585af0c4169db19ff430` (wave-B4's nav icon and its evidence; `features/app-shell/navIcons.ts` and `tests/product-shell/top-nav.spec.tsx`, no overlap with this branch). Fetched and confirmed before the push; the branch was not rebased, as in wave B3.
- Code commits: `58cd3c9faf65c9af86ec373e517289a2e53e4f7c` (the Markdown work) and `d4efb8844c052f062a6cda406e802dad53775a1f` (link colour token found by CI's design lint); this evidence folder is the commit on top
- Worktree: `D:/orca/workspaces/my-tutor-os/wave-c1`

## The issue, and where the spec came from

`gh issue view 595 -R nguyenhoanhson797/my-tutor-os` answers "Could not resolve to an
issue or pull request with the number of 595" - the public mirror's counter ends
before this review batch - so the work follows the CTO brief:

> 595: assistant markdown renders safely in every chat surface (bold/code/lists/links),
> streaming-safe with a plain fallback.

## Surfaces found and changed

Every place that draws assistant prose was found by following the chat message
content and the shared answer row:

| Surface | File | Assistant text before | Now |
|---|---|---|---|
| Home chat | `monolith/application/web/features/learner-home/home/HomeStage.tsx` | plain string | `AssistantMarkdown` for stored agent bubbles; the `:stream` reveal too |
| Home streaming reveal | `monolith/application/web/features/learner-home/home/RevealText.tsx` | plain slice | `AssistantMarkdown` of the revealed slice, streaming while it reveals |
| Guided lesson thread | `monolith/application/web/features/tutor/LessonThread.tsx` | plain string | `AssistantMarkdown` for stored turn replies and unsaved agent turns |
| Read-face tutor dock | `monolith/application/web/features/player/TutorDock.tsx` | plain string | `AssistantMarkdown` for agent bubbles |
| Shared answer row | `monolith/application/web/shared/chat/ChatTimeline.tsx` | plain text in a `whitespace-pre-wrap` div | `AssistantMarkdown`, streaming while the turn runs |

`ChatTimeline` is the answer row under an agent turn's activity and is used by all
three chat surfaces, so fixing it covers the timeline path everywhere. Learner
(user) text is deliberately unchanged. The home briefing and the onboarding flow
are card conversations, not assistant prose, and the A2UI lab is a developer
surface, so none of them is a chat surface for this issue.

## Policy reused, not re-implemented

- `shared/blocks/LearnerMarkdown.tsx` is the one renderer, unchanged in policy:
  `skipHtml`, an allow-list (`p strong em del ul ol li blockquote code pre br hr a`),
  `unwrapDisallowed`, and `urlTransform={url => safeUrl(url) || ''}`.
- `shared/blocks/DeferredMarkdown.tsx` keeps the renderer in its lazy chunk. The
  only change there: `LazyMarkdown` takes an optional `plainText` for the Suspense
  fallback, so a held chunk shows the answer as written while the renderer loads.
- `shared/chat/AssistantMarkdown.tsx` (new) is the thin chat wrapper: it reuses
  `LazyMarkdown`, and adds only chat spacing and code surfaces from existing tokens.
- `shared/chat/streamingMarkdown.ts` (new) is the streaming guard below.

## Streaming

`streamingMarkdown(text)` closes a half-open inline construct on the prose lines
before the text reaches the renderer (display only - stored answers are never
changed):

- emphasis (`**`, `*`, `__`, `_`, `~~`) gets its closing run, inserted at the end
  of the opener's own line so it closes across no blank line;
- a code span gets its closing backtick run;
- a marker with nothing after it yet is dropped instead of closed;
- a fenced code block is passed through verbatim: Markdown closes a fence at end
  of input, so it renders as a code block, never as raw backticks;
- list bullets (`* item`), intraword underscores (`file_name`) and markers before
  whitespace (`2 * 3`) are literal, not emphasis.

A half-typed link (`[label](https://exa`) stays literal text until its destination
closes, so no partial URL can reach `safeUrl` as a link. While the lazy renderer
chunk is held, the Suspense fallback is the answer's plain words.

## Tests

From `monolith/application/web`, vitest 4.1.11, `--maxWorkers=1`.

| Run | Result |
|---|---|
| `typecheck` (first) | 1 error: a missing `});` in my tutor-dock spec edit; fixed |
| targeted vitest (first) | 2 of my new assertions failed (they counted unrelated `li` on the page); scoped them to the answer bubble |
| targeted vitest (rerun) | 7 files / 137 tests passed |
| targeted vitest (after the streaming fix) | 7 files / 138 tests passed |
| targeted vitest (after CI's design finding) | 3 files / 148 tests passed (`no-raw-design-classes`, assistant-markdown, chat-timeline) |
| `test:node` | 343 passed, including `lesson-chunks.test.ts` (the lazy-chunk guard on `DeferredMarkdown`) |

New cases: `tests/learner-home/assistant-markdown.spec.tsx` covers the helper
(complete text untouched, half bold, half code span, bare marker, unclosed fence,
bullets/arithmetic/intraword, closer on the opener's line) and the component
(bold, inline code, fence, both lists, safe link, raw HTML refused, unsafe link
refused, streaming half marker with no raw flash, mid-list partial, unclosed fence
partial, empty answer). Existing specs extended in place: `chat-timeline` (answer
Markdown + streaming marker), `agent-home` (assistant thread answer), `tutor-dock`
(assistant answer), `thread-view` (stored turn reply). No existing assertion was
weakened: the tutor-dock `aria-live` case now reads the live region through
`answer.closest('[aria-live="polite"]')` because the answer is a paragraph inside
it, which is the same claim about the same element.

## Checks

| Command | Result |
|---|---|
| `npm run typecheck` | pass (after the spec syntax fix) |
| `npm run lint` | pass: 0 errors, 112 warnings (all pre-existing) |
| `npm run build` | pass three times (see deviation 3) |
| `npm run perf:check` | pass 9/9 on all three builds, constants unchanged |
| `npm run test:node` | 343 passed |

### Route budgets

Final production build, raw production JS (framework and root app shell excluded):

| Route | Measured | Budget |
|---|---:|---:|
| `/learn/today` | 136KB | 214KB |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 120KB | 321KB |
| `/settings/[section]` | 111KB | 117KB |
| `/discover` | 45KB | 45KB (not grown) |
| `/create/courses/[courseId]/[tab]` (builder) | 153KB | 1230KB |
| `/learn/courses` | 35KB | 37KB |
| `/learn/progress` | 15KB | 15KB (not grown) |
| `/learn/planner` | 63KB | 65KB |
| root-app-shell | 405KB | 1369KB |

`scripts/route_budgets.mjs` was not edited. The home and lesson rows grew by 3KB and
2KB against the wave-B3 measurement (133/118KB) - the chat wrapper, the streaming
helper and the shared-answer change - and are far under their budgets.

## Browser evidence

`browser-evidence.mjs` starts the production artifact (`next start`, hidden,
`windowsHide`, random free port) and drives headless Chromium. Every `/api/**`
request is fulfilled by Playwright from seeds; no backend, database, Docker stack
or owner data is contacted. `browser-evidence.json` is the record;
`screenshots/` holds the captures; `logs/next-server.log` is the server output.
Viewports 1440x900 and 390x844, device pixel ratio 1. The recorded run is run 9,
on the final build.

The same answer is seeded in every surface: bold, inline code, a fenced `ts` block,
an ordered and an unordered list, a safe `https` link, raw `<img onerror>`, and a
`javascript:` link.

| Check | 1440x900 | 390x844 |
|---|---|---|
| Home chat: all constructs, safe link, no raw HTML/unsafe link/raw fence/raw bold | pass | pass |
| Guided thread: same | pass | pass |
| Tutor dock: same | pass | surface absent (below) |
| Streaming partial (mid-list + unclosed fence + half bold): words shown, bold drawn, no raw `**`, no crash | pass (dock) | pass (home chat) |
| Lazy renderer held: plain fallback with the same words, then renderer arrives | pass | pass |
| Keyboard path: Tab reaches the composer, `:focus-visible` true, ring visible | pass | pass |
| Horizontal overflow | none (`scrollWidth === innerWidth`) | none |
| Console / page errors | 0 / 0 | 0 / 0 |
| Unseeded API calls | 0 | 0 |

- **Tutor dock at 390:** the Read face has no tutor entry on a phone - the chrome
  toggle is `lg:flex`, the rail is `2xl:flex`, and the drawer starts closed - so
  the dock is not a surface there. The guided thread is the lesson chat on a
  phone and is captured at both widths; the 390 streaming partial runs on the
  home chat, which uses the same `AssistantMarkdown` renderer.
- **Streaming partial:** the first events poll returns the partial and the next
  is held by the seed for 5s, so the capture is the real partial render. Held
  text: `Streaming: **half a bold` + a list + an unclosed fence; on screen the
  bold is drawn as bold, the list as a list and the fence as a code block, with
  no `**` or backtick in the text.
- **Held renderer:** the JS chunk carrying the lazy renderer
  (`/_next/static/chunks/8214.799b8ca6cf558e8e.js`, identified by its own source
  strings) is delayed 4s. The fallback text is the answer source verbatim
  (markers and all - it is plain text), and after the chunk lands the same
  surface measures 1 bold, 2 code, 1 fenced block, 2 ordered and 2 unordered
  items, the safe link as the only link, no image, no raw fence or bold.
- **Keyboard:** the composer is a `TEXTAREA` with `:focus-visible` true; its
  computed `outline` is `none` by design and the visible focus is the composer's
  ring, shown in `home-1440-keyboard.png` / `home-390-keyboard.png`.

Screenshots: `home-1440.png`, `home-390.png`, `home-1440-keyboard.png`,
`home-390-keyboard.png`, `guided-1440.png`, `guided-390.png`, `dock-1440.png`,
`streaming-1440.png`, `streaming-390.png`, `fallback-1440.png`,
`fallback-390.png`.

### Self-judge

The issue is covered for every chat surface that draws assistant prose: the same
allow-listed, HTML-skipping, `safeUrl` renderer now draws home chat, guided
thread and tutor dock answers, and the shared answer row, with the plain fallback
and the streaming guard on top. What the evidence cannot show is a real model
streaming token by token (the partial is a seeded event sequence held in
flight), a real touch device (390 is headless Chromium at phone width), or the
dock on a phone because the product does not expose it there.

## RAM samples

Free physical memory immediately before each stage (gate 3072 MB):

| Stage | Free MB | Result |
|---|---:|---|
| typecheck (first attempt) | 2646 | **below the gate: parked**, no stage started |
| (parked, coordinator samples) | 2816, 2880 | still below; GO not yet given |
| GO from coordinator | 3506 | resume |
| `npm ci` | 3099 | pass, 1205 packages in 10m |
| typecheck (first) | 3510 | my spec syntax error, fixed |
| typecheck (retry) | 3620 | pass |
| targeted vitest (first) | 3719 | 2 new assertions failed, fixed |
| targeted vitest (rerun) | 3787 | 7 files / 137 passed |
| targeted vitest (after the streaming fix) | 4205 | 7 files / 138 passed |
| lint | 3784 | 0 errors, 112 pre-existing warnings |
| production build 1 | 3854 | pass |
| perf:check 1 | 4106 | 9/9 |
| browser evidence, harness iterations | 4181, 4150, 4256, 4201, 4206 | harness/seeds fixed (see deviations) |
| production build 2 (after the streaming fix) | 4202 | pass |
| perf:check 2 | 4233 | 9/9 |
| browser evidence run 8 | 4221 | ok on build 2 |
| design-spec + markdown vitest (after the CI finding) | 4520 | 148 passed |
| production build 3 (final, after the link-token fix) | 4531 | pass |
| perf:check 3 (final) | 3990 | 9/9 |
| browser evidence run 9 (recorded) | 3985 | ok |
| node tests | 4509 | 343 passed |
| after teardown | 4090 | idle |

## Deviations

1. **Issue not readable.** The public mirror does not carry issue 595; the
   implementation follows the CTO brief, quoted above.
2. **Parked below the RAM gate.** The first typecheck sample read 2646 MB (gate
   3072) and nothing was started; the coordinator kept the batch parked at
   2816/2880 MB and sent a GO at 3506 MB. Every stage after that was sampled
   again and passed the gate.
3. **Three production builds.** Build 1 was green, but the streaming helper was
   corrected afterwards (a closer appended at the end of a prose segment landed
   after a list and printed literally - caught by the streaming screenshot).
   Evidence run 7 on build 1 failed exactly the two bold checks, proving the
   artifact was stale; build 2 is the streaming fix. CI then found one more
   product-code issue - `text-primary` on the Markdown links is brand-as-text,
   which the design lint refuses - so the link colour became `text-brand-text`,
   and build 3 is the final code state. The recorded run 9 is on build 3. Every
   build and every budget run was green with the same budget numbers.
4. **Seven evidence-harness iterations before the recorded run.** Runs 1-7
   failed for reasons in the harness or seeds, not the product: a missing
   `/me/today` aggregate seed, an enrollment seed without `counts`, a
   future-dated thread item, the tutor being unreachable at 390, the dock
   composer checked too early, and the stale build in run 7. The recorded
   `browser-evidence.json` is run 9; earlier captures were overwritten by later
   runs of the same names. No failure is claimed as green.
5. **CI found the design-lint failure first.** Web vitest shard 3 failed on
   `no-raw-design-classes.spec.ts` for `[&_a]:text-primary`; the token was
   changed to `text-brand-text` and the design spec plus the Markdown specs pass
   (148 tests). The failing job and the aggregate Web checks are green on the
   later head only if the PR says so.
6. **Tutor dock evidence is 1440 only.** The Read face does not expose the
   tutor at 390 (see above); the guided thread covers the renderer there.
7. **Focus is a ring, not an outline.** The composer's computed outline is
   `none`; `:focus-visible` is true and the ring is visible in the keyboard
   screenshots.
8. **Full `test:unit` was not run locally** - targeted specs only; CI's vitest
   shards cover the rest. `test:node` was run in full (343 passed).

## Teardown

The evidence script owns the Next server it starts (PID 16360 on this run) and
kills that exact child after closing Chromium (SIGTERM, SIGKILL only after a 5s
wait). After the recorded run: no listener on the evidence port (52262), no
`next`/node/Chromium process of this batch, and the only node processes left are
the two unrelated ones started at 20:12 by other agents (PIDs 4200 and 22464).
The working tree holds the code commits `58cd3c9faf` and `d4efb8844c` plus this
evidence folder. Final sample: **4090 MB free**.

## PR

- https://github.com/nguyenhoanhson797/my-tutor-os/pull/591
- Code head: `d4efb8844c052f062a6cda406e802dad53775a1f` (40-char); the evidence
  commit on top is the PR's final head, listed on the PR page.
- Changed files: 13 in the first code commit (2 new shared chat modules, 1 new
  spec, 10 edited), 1 in the link-token follow-up, plus this evidence folder.
- CI: Web vitest shard 3 failed on the first head (`no-raw-design-classes`:
  `text-primary`), fixed by `d4efb8844c`; the PR's checks tab is authoritative
  for the final head.
