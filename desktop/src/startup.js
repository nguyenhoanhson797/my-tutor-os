/**
 * Startup timing for the desktop app.
 *
 * Every mark is monotonic from the moment the Electron main process was created, so the numbers
 * include what the user waits for (process start, runtime resolution, the local stack and the first
 * page paint) and cannot be flattered by timing one stage in isolation. One line per stage is
 * appended to <home>/logs/desktop.log as:
 *
 *   startup run=<id> stage=<name> ms=<integer>
 *
 * `scripts/startup-budget.ps1` reads those lines. Marks are idempotent: a stage is recorded once, so
 * a retry cannot make a slow first attempt look fast.
 */

const PROCESS_START = process.hrtime.bigint();

function elapsedMs() {
  return Number((process.hrtime.bigint() - PROCESS_START) / 1000000n);
}

/** A run id from the measurement script, or a per-process id that is unique enough for a log. */
function defaultRunId() {
  const configured = String(process.env.MYTUTOROS_STARTUP_RUN || "").trim();
  if (configured) {
    const safe = configured.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 48);
    if (safe) return safe;
  }
  return `${process.pid.toString(36)}-${PROCESS_START.toString(36).slice(-6)}`;
}

class StartupTrace {
  /**
   * @param {object} [options]
   * @param {function(string): void} [options.log] receives one complete line
   * @param {string} [options.run] the measurement run id
   * @param {function(): number} [options.clock] monotonic milliseconds for tests
   */
  constructor({ log = () => {}, run = defaultRunId(), clock = elapsedMs } = {}) {
    this.log = log;
    this.run = run;
    this.clock = clock;
    this.marks = new Map();
  }

  /** Record a stage once and return its elapsed milliseconds. */
  mark(stage, detail = "") {
    if (this.marks.has(stage)) return this.marks.get(stage);
    const ms = this.clock();
    this.marks.set(stage, ms);
    this.log(`startup run=${this.run} stage=${stage} ms=${ms}${detail ? ` ${detail}` : ""}`);
    return ms;
  }

  has(stage) {
    return this.marks.has(stage);
  }

  get(stage) {
    return this.marks.has(stage) ? this.marks.get(stage) : null;
  }

  /** Milliseconds from process start to the last mark, and the marks themselves. */
  snapshot() {
    const stages = Object.fromEntries(this.marks);
    return { run: this.run, stages, totalMs: elapsedMs() };
  }
}

/** Parse the stage lines the app writes; used by tests and by anything reading an old log. */
function parseStartupLines(text) {
  const runs = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = /startup run=([^\s]+) stage=([^\s]+) ms=(\d+)/.exec(line);
    if (!match) continue;
    const [, run, stage, ms] = match;
    if (!runs.has(run)) runs.set(run, {});
    runs.get(run)[stage] = Number(ms);
  }
  return runs;
}

module.exports = { PROCESS_START, StartupTrace, elapsedMs, parseStartupLines };
