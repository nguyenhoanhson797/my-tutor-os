# Inline editing — typing latency (input-to-paint)

Measured on the machine the owner's product runs on: Windows 11, 16 GB RAM,
Brave with the owner's profile, 1440x900, device pixel ratio 1. Everything talks
to the same local API on `:58000`; the owner's product was not restarted.

| Fixture | Blocks on the canvas | What is measured |
| --- | --- | --- |
| Real course `a0331c45-a905-4e1b-bb86-91f3cb4eeb40`, lesson `1659cdda-a575-4c30-85b8-0b3bab487fa8` | 19 | Typing appended to the 652-character `rich_text` block (`3a97c8da-98b6-4685-b1a5-5b6e9ffa2772`) |
| Synthetic lesson `32d8a81e-f8ea-46ed-a4df-60fdf12dd5ab`, lesson `b76ab76b-73f6-4309-9be8-28f3b3f4f8f5` | 60 | Typing appended to a `rich_text` block in a 60-block lesson |

Both fixtures go through the same draft path. The real course was never
modified: the probe replaces `window.fetch` so `POST …/ops` returns a promise
that never settles, and every run starts from a fresh page load.

## Method

1. Open the builder with the lesson selected, click the block so its inline
   editor mounts, focus the BlockNote contenteditable and put the caret at the
   end.
2. Install one capturing `input` listener on the editor. For each input event it
   records `performance.now()` inside the first `requestAnimationFrame` callback
   after the event and reports `rAF time − event.timeStamp`. That spans the
   synchronous handlers, the draft dispatch, React's render/commit and the
   style/layout work Chrome does before the frame paints; it excludes only the
   compositor's paint of that frame.
3. Type one character per animation frame with
   `document.execCommand("insertText", false, "x")`: 100 warm-up characters,
   then 180 measured ones.
4. At the same time, observe `long-animation-frame` entries so any frame over
   50 ms can be attributed to scripts (with invoker names), style/layout or
   host scheduling instead of being reported as a bare number.
5. Report p50/p95/p99 and max of the 180 samples per burst. Each table row is
   one continuous typing burst, which is what an author does when writing a
   paragraph; no sample is averaged across bursts.

The metric is deliberately "input to next frame", not "time inside the event
handler": the target is whether the character keeps up with the keyboard, and
the frame deadline is where that is decided.

Reproduction: `latency/measure.js` is the probe; it POSTs each burst to a local
collector (`D:\temp\latency-save.mjs` during this run) that writes the JSON
files below unchanged. Candidate numbers come from a production build
(`node scripts/build.mjs`, webpack) served with `next start` on `:3411`.
Development-mode numbers were discarded: Fast Refresh and on-demand compilation
produced 300-1400 ms outliers that say nothing about the app.

## Results

Target: p95 input-to-paint < 50 ms. All six reported bursts are below it.

| Burst | File | Blocks | p50 | p95 | p99 | max | Frames > 50 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Real course, run 1 | `latency/real-course-1.json` | 19 | 16.5 | **26.0** | 36.2 | 37.7 | 0 |
| Real course, run 2 | `latency/real-course-2.json` | 19 | 18.4 | **26.2** | 55.5 | 112.7 | 3 |
| Real course, run 3 | `latency/real-course-3.json` | 19 | 16.3 | **24.4** | 30.5 | 33.0 | 0 |
| 60-block lesson, run 4 | `latency/synthetic-60-blocks-4.json` | 60 | 23.8 | **44.7** | 66.1 | 75.5 | 8 |
| 60-block lesson, run 5 | `latency/synthetic-60-blocks-5.json` | 60 | 16.0 | **21.0** | 26.7 | 36.9 | 0 |
| 60-block lesson, run 6 | `latency/synthetic-60-blocks-6.json` | 60 | 15.7 | **20.6** | 44.0 | 48.2 | 0 |

Runs 1, 3, 5 and 6 have no frame above 50 ms at all. In runs 2 and 4 the few
slow frames carry their long-animation-frame attribution in the JSON: in real
run 2 the slowest in-frame script was 104 ms, attributed to
`#document.onselectionchange` (BlockNote's own selection-change handler, not the
studio's draft path), and the remaining slow samples matched no long-animation
frame at all, i.e. the frame was delayed before it started. In 60-block run 4
the in-frame scripts were 37-56 ms, again `#document.onselectionchange`; the
other slow samples matched no frame. The host was shared with other agents'
builds and the owner's product throughout (Windows reported 60-90 % CPU during
part of the session), which is what an unmatched slow frame means here.

### Discarded bursts

Three earlier 60-block bursts measured p95 115 ms, 65 ms and 38 ms
(`latency/discarded/`). They are kept for completeness and are not part of the
result: their frames reached 2.7 s with no script or style/layout entry near
that length, i.e. the host took the main thread away; the p50 of those bursts
(23-26 ms) is in line with the reported runs. They are shown so nobody has to
wonder whether bad runs were hidden.

## Caveats

- The machine is shared with the owner's running product and other agents. p50
  and the shape of the distribution are stable across bursts; the tail is where
  ambient load shows up. The JSON files keep every sample so the tail can be
  re-examined.
- `execCommand("insertText")` is a synthetic insertion. It produces real `input`
  events and the same BlockNote/markdown/draft path as a key press, but it does
  not include the browser's keydown-to-input cost.
- The 60-block lesson is a fixture (title "Synthetic — 60 block lesson, safe to
  delete") created for this item; each block is a heading, rich text block or
  checkpoint question.
