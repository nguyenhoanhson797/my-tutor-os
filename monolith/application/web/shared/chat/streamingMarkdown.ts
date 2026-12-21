/**
 * Streaming-safe Markdown for assistant answers.
 *
 * A reply arrives in pieces, so the text handed to the renderer is often a
 * half-typed construct: `**wor`, `` `co ``. React Markdown never throws on that
 * input, but a half-open inline marker renders as raw characters until its
 * closing marker lands, which reads as a flash of markup.
 *
 * `streamingMarkdown` closes the open inline constructs of the prose before it
 * is rendered. This is display only: the stored answer is never changed, and
 * once the real closing marker arrives the text is passed through as written.
 *
 * - emphasis (`**`, `*`, `__`, `_`, `~~`) gets its closing run,
 * - a code span gets its closing backtick run,
 * - a marker with nothing after it yet is dropped instead of closed,
 * - a fenced code block is passed through verbatim: Markdown closes a fence at
 *   end of input, so it renders as a code block, never as raw backticks, and
 *   its contents are code, not markup,
 * - prose before a fence is completed before the fence starts, so an open
 *   marker does not wait for the block to close,
 * - list bullets (`* item`), intraword underscores (`file_name`) and markers
 *   followed by whitespace (`2 * 3`) are literal, not open emphasis.
 *
 * A half-typed link (`[label](https://exa`) stays literal text until its
 * destination closes: Markdown does not turn it into a link, so no partial URL
 * can reach the `safeUrl` policy as a link.
 */

interface OpenRun {
  char: string;
  index: number;
  length: number;
}

interface Runs {
  /** Marker runs that opened and did not close, in opening order. */
  open: OpenRun[];
  /** A marker run at the end of the text that neither closed nor opened. */
  dangling: number | null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const MARKERS = new Set(["*", "_", "~", "`"]);

/** True when a `*` run at this index is an unordered-list bullet, not emphasis. */
function isBullet(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  const lineEnd = text.indexOf("\n", index);
  const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  return line.slice(0, index - lineStart).trim() === "" && /^\s{0,3}[*+-]\s/.test(line);
}

/**
 * The marker runs in one prose segment. Runs pair by character (backtick runs
 * also by length). A run closes when the text before it is a word and opens
 * when the text after it is one, so `2 * 3` and `* item` stay literal; `_`
 * inside a word is literal on both sides.
 */
function scanRuns(text: string): Runs {
  const stack: OpenRun[] = [];
  let dangling: number | null = null;
  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (!MARKERS.has(char)) {
      index += 1;
      continue;
    }
    let length = 1;
    while (text[index + length] === char) length += 1;
    const before = text[index - 1] ?? "";
    const after = text[index + length] ?? "";
    const intraword = char === "_" && /\w/.test(before) && /\w/.test(after);
    const top = stack[stack.length - 1];
    const canClose = !intraword && before !== "" && !/\s/.test(before);
    const canOpen =
      !intraword &&
      !(char === "*" && isBullet(text, index)) &&
      after !== "" &&
      !/\s/.test(after) &&
      (char !== "~" || length >= 2);
    if (canClose && top && top.char === char && (char !== "`" || top.length === length)) {
      stack.pop();
      dangling = null;
    } else if (canOpen) {
      stack.push({ char, index, length });
      dangling = null;
    } else if (index + length === text.length) {
      dangling = index;
    }
    index += length;
  }
  return { open: stack, dangling };
}

/**
 * One prose segment, with its open inline constructs closed (or a bare marker
 * dropped). A closer goes at the end of the line its opener is on, not at the
 * end of the segment: emphasis cannot close across a blank line, so appending
 * after a following list would print the marker instead of closing the run.
 */
function completeSegment(segment: string): string {
  const { open, dangling } = scanRuns(segment);
  let text = dangling === null ? segment : segment.slice(0, dangling);
  if (!open.length) return text;
  const insertions = new Map<number, string>();
  for (let position = open.length - 1; position >= 0; position -= 1) {
    const run = open[position];
    const lineEnd = text.indexOf("\n", run.index);
    let at = lineEnd === -1 ? text.length : lineEnd;
    while (at > run.index + run.length && /\s/.test(text[at - 1])) at -= 1;
    insertions.set(at, (insertions.get(at) ?? "") + run.char.repeat(run.length));
  }
  for (const at of [...insertions.keys()].sort((a, b) => b - a)) {
    text = text.slice(0, at) + insertions.get(at) + text.slice(at);
  }
  return text;
}

/** The text as it should be rendered right now, while an answer may still stream. */
export function streamingMarkdown(text: string): string {
  if (!text) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let prose: string[] = [];
  let fence: { char: string; length: number } | null = null;
  const flushProse = () => {
    if (prose.length) out.push(completeSegment(prose.join("\n")));
    prose = [];
  };
  for (const line of lines) {
    const match = FENCE.exec(line);
    if (fence) {
      out.push(line);
      if (match && match[1][0] === fence.char && match[1].length >= fence.length) {
        fence = null;
        prose = [];
      }
      continue;
    }
    if (match) {
      flushProse();
      out.push(line);
      fence = { char: match[1][0], length: match[1].length };
      continue;
    }
    prose.push(line);
  }
  if (!fence) flushProse();
  return out.join("\n");
}
