/**
 * In-page typing-latency probe. Run it from the browser console (or the
 * browse extension's eval) on the builder page for one lesson.
 *
 *   startTypingLatencyBurst({ course, lesson, blockIndex, file })
 *
 * It is kept here so the numbers in LATENCY.md can be reproduced without
 * reading the harness conversation. Method (also described in LATENCY.md):
 *
 * 1. POSTs to /ops are stubbed to a promise that never settles, so the burst
 *    never writes to the real course.
 * 2. The block at `blockIndex` is selected so its inline editor mounts; the
 *    caret goes to the end of the editor.
 * 3. 60 characters are typed as warm-up, then 180 one-character
 *    `execCommand("insertText")` calls, one per animation frame.
 * 4. For each `input` event, the time to the first requestAnimationFrame after
 *    it is recorded: event handlers + draft dispatch + React commit + the
 *    style/layout pass Chrome does before that frame paints.
 * 5. The raw samples, percentiles and environment are POSTed to the local
 *    collector (docs/evidence/inline-block-editing/latency/).
 */
async function startTypingLatencyBurst({ course, lesson, blockIndex, file, collector = "http://127.0.0.1:3412/save" }) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const originalFetch = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    if (url.includes("/ops") && method === "POST") return new Promise(() => {});
    return originalFetch(input, init);
  };

  const cards = [...document.querySelectorAll("[data-canvas-block]")];
  cards[blockIndex].closest("li").click();
  await sleep(900);
  const editor = document.querySelector('[data-canvas-block] [contenteditable="true"]');
  if (!editor) throw new Error("no inline editor mounted");

  editor.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);

  for (let i = 0; i < 60; i += 1) {
    document.execCommand("insertText", false, "w");
    await frame();
  }

  const samples = [];
  const onInput = event => {
    const at = event.timeStamp;
    requestAnimationFrame(() => samples.push(performance.now() - at));
  };
  editor.addEventListener("input", onInput, true);
  for (let i = 0; i < 180; i += 1) {
    document.execCommand("insertText", false, "x");
    await frame();
  }
  editor.removeEventListener("input", onInput, true);
  window.fetch = originalFetch;

  const sorted = [...samples].sort((a, b) => a - b);
  const at = p => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
  const result = {
    file,
    course,
    lesson,
    blockIndex,
    blocksOnCanvas: cards.length,
    samples,
    count: samples.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: sorted[sorted.length - 1],
    mean: samples.reduce((total, value) => total + value, 0) / samples.length,
    userAgent: navigator.userAgent,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
  await fetch(collector, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file, data: result }),
  });
  return result;
}
