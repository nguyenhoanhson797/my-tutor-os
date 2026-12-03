import { describe, expect, it } from "vitest";

import { generatedEvents } from "@/shared/agent-activity/fixture";
import { buildTree, rowsFor } from "@/shared/agent-activity/model";
import { ActivityRowLog } from "@/shared/agent-activity/rowLog";
import { nextWindowSize, WINDOW_SIZE, windowRows } from "@/shared/agent-activity/window";

/**
 * The 5,000-event budget (memo §8).
 *
 * The memo pins two numbers: a 150-row render window (no virtualization library
 * in PR A) and a live-append budget of ≤ 16 ms per append over a 5,000-event log
 * with a 1,000-event burst. Both are measured here, in the pure model, so a
 * regression shows up without a browser.
 *
 * Timings are wall clock on the machine running the suite; the assertion is the
 * memo's 16 ms, not a tighter local number, so a loaded shared machine does not
 * make the suite flaky. The spec reports the measured worst case in its failure
 * message.
 */

const BUDGET_MS = 16;
const EVENT_COUNT = 5_000;
const BURST = 1_000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

describe("5,000 events", () => {
  it("builds every row once and folds the tree within a page load", () => {
    const events = generatedEvents(EVENT_COUNT);
    // The generator adds the master run's own start/finish around the log.
    expect(events.length).toBe(EVENT_COUNT + 2);

    const started = performance.now();
    const rows = rowsFor(events);
    const tree = buildTree(
      {
        session: {
          id: "task-long-1",
          mode: "background",
          title: "Evaluation run",
          startedAt: events[0].at,
          status: "running",
        },
        rows,
        total: events.length,
      },
      "en",
    );
    const elapsed = performance.now() - started;

    expect(rows).toHaveLength(events.length);
    expect(tree.groups).toHaveLength(1);
    expect(tree.groups[0].rows).toHaveLength(events.length);
    expect(tree.rows).toHaveLength(events.length);
    // The log opens delegations, so the tree is not a flat list of masters.
    expect(rows.some(row => row.kind === "subagent")).toBe(true);
    expect(rows.some(row => row.depth > 0)).toBe(true);

    // One page load has to stay inside a frame's worth of work, generously: the
    // memo's render budget is 16 ms per append, and the first fold is well under
    // a second even on a loaded machine.
    expect(elapsed).toBeLessThan(500);
  });

  it("mounts only the 150-row window and grows it by a step at a time", () => {
    const rows = new Array(EVENT_COUNT).fill(0).map((_, index) => index);
    const window = windowRows(rows);
    expect(window.visible).toHaveLength(WINDOW_SIZE);
    expect(window.hidden).toBe(EVENT_COUNT - WINDOW_SIZE);

    let limit = WINDOW_SIZE;
    const steps: number[] = [];
    while (limit < EVENT_COUNT) {
      limit = nextWindowSize(limit, EVENT_COUNT);
      steps.push(limit);
    }
    expect(steps[0]).toBe(WINDOW_SIZE * 2);
    // The window never asks for more rows than exist.
    expect(limit).toBe(EVENT_COUNT);
    expect(nextWindowSize(EVENT_COUNT, EVENT_COUNT)).toBe(EVENT_COUNT);
  });

  it(`appends one live event in ≤ ${BUDGET_MS} ms at p99 over the 5,000-row list`, () => {
    const events = generatedEvents(EVENT_COUNT);
    const log = new ActivityRowLog(events);
    const timings: number[] = [];

    // The burst: 1,000 appends through the drawer's own append path, which keeps
    // the span maps and does O(1) work per event — a whole-log re-fold is O(n)
    // per append and cannot meet the memo's budget.
    for (let index = 0; index < BURST; index += 1) {
      const next = {
        taskId: "task-long-1",
        seq: EVENT_COUNT + 2 + index,
        at: new Date(Date.UTC(2026, 10, 21, 7, 2, 11) + (EVENT_COUNT + index) * 37).toISOString(),
        type: "thinking" as const,
        spanId: "task-long-1",
        payload: { text: `live chunk ${index}` },
      };
      const started = performance.now();
      log.append(next);
      timings.push(performance.now() - started);
    }

    const sorted = [...timings].sort((a, b) => a - b);
    const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
    const p50 = median(timings);
    // The per-event percentile is the algorithmic signal. A single append can be
    // caught by a GC pause (a few ms is normal on a shared machine); an O(n)
    // re-fold moves the median to tens of milliseconds, which p99 catches.
    expect(
      p99,
      `live append p99 ${p99.toFixed(3)} ms, median ${p50.toFixed(3)} ms, max ${sorted[sorted.length - 1].toFixed(2)} ms over ${BURST} appends on ${EVENT_COUNT} events`,
    ).toBeLessThanOrEqual(BUDGET_MS);
    expect(p50).toBeLessThan(1);
    expect(log.length).toBe(EVENT_COUNT + 2 + BURST);
  });

  it("the incremental append builds the same rows as a fresh fold", () => {
    const events = generatedEvents(400);
    const fresh = rowsFor(events);

    // Append the same events in the same order through the incremental path.
    const log = new ActivityRowLog();
    for (const event of events) log.append(event);

    expect(log.all).toHaveLength(fresh.length);
    for (let index = 0; index < fresh.length; index += 1) {
      expect(log.all[index].key).toBe(fresh[index].key);
      expect(log.all[index].kind).toBe(fresh[index].kind);
      expect(log.all[index].depth).toBe(fresh[index].depth);
      expect(log.all[index].subagent?.eventCount ?? 0).toBe(fresh[index].subagent?.eventCount ?? 0);
    }
  });
});
