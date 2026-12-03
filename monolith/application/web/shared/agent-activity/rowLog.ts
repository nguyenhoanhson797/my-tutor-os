"use client";

/**
 * The append path for the live tail (memo §8: ≤ 16 ms per append).
 *
 * Re-folding the whole log on every live event is O(n) per event, which is
 * 40–215 ms on 5,000 rows and cannot be hidden by any render window. The drawer
 * only ever appends, so this keeps the page's span maps and the rows beside them
 * and does O(1) work per event: the new row is built, its span's count is bumped,
 * and the one group row that carries that count is replaced in place.
 */

import type { ActivityEvent } from "./adapter";
import { depthOf, rowFor, type ActivityRow } from "./model";

const AGENT_STARTED = "agent.started";

export class ActivityRowLog {
  private readonly parentBySpan = new Map<string, string | null>();
  private readonly startedSpans = new Set<string>();
  private readonly perSpan = new Map<string, number>();
  /** span id -> index in `rows` of its `agent.started` group row. */
  private readonly groupIndex = new Map<string, number>();
  private rows: ActivityRow[] = [];

  constructor(events: readonly ActivityEvent[] = []) {
    // Index first, so depth sees the whole page; the rows are built once.
    for (const event of events) this.index(event);
    this.rows = events.map(event => rowFor(event, this.depthFor(event)));
    // The group row of a span is its `agent.started`; record it and fill the count.
    this.rows.forEach((row, index) => {
      if (row.kind === "subagent" && row.event.type === AGENT_STARTED && row.subagent) {
        this.groupIndex.set(row.event.spanId, index);
        row.subagent.eventCount = this.perSpan.get(row.event.spanId) ?? 0;
      }
    });
  }

  private index(event: ActivityEvent): void {
    if (event.type === AGENT_STARTED) this.startedSpans.add(event.spanId);
    this.parentBySpan.set(event.spanId, event.parentSpanId ?? null);
    this.perSpan.set(event.spanId, (this.perSpan.get(event.spanId) ?? 0) + 1);
  }

  private depthFor(event: ActivityEvent): number {
    return depthOf(event, this.startedSpans, this.parentBySpan);
  }

  get all(): readonly ActivityRow[] {
    return this.rows;
  }

  get length(): number {
    return this.rows.length;
  }

  /**
   * Appends every event in `events`, then returns a new wrapper over the same
   * span maps and the new row list. A caller stores the result in state: the
   * fresh identity is what makes React (and a `useMemo` on it) see the change,
   * while the O(1) bookkeeping is not rebuilt.
   */
  appendAll(events: readonly ActivityEvent[]): ActivityRowLog {
    for (const event of events) this.append(event);
    return this.fork();
  }

  private fork(): ActivityRowLog {
    const next = Object.create(ActivityRowLog.prototype) as ActivityRowLog;
    Object.assign(next, this);
    return next;
  }

  /** Appends one live event. O(1) plus the replaced group row; returns the new list. */
  append(event: ActivityEvent): ActivityRow[] {
    // The depth must be read before the event joins the span maps, so a child's
    // own start does not count as its parent.
    const depth = this.depthFor(event);
    const row = rowFor(event, depth);
    this.index(event);

    if (row.kind === "subagent" && event.type === AGENT_STARTED && row.subagent) {
      row.subagent.eventCount = this.perSpan.get(event.spanId) ?? 0;
      this.groupIndex.set(event.spanId, this.rows.length);
      this.rows = [...this.rows, row];
      return this.rows;
    }

    // A new event counts toward the span it belongs to (`spanId`, which for a
    // nested span is the innermost one, exactly as `rowsFor` counts it). Replace
    // that span's group row when it is open on this log.
    const owner = event.spanId;
    const groupAt = this.groupIndex.get(owner);
    if (groupAt !== undefined) {
      const group = this.rows[groupAt];
      if (group?.subagent) {
        const nextGroup: ActivityRow = {
          ...group,
          subagent: { ...group.subagent, eventCount: this.perSpan.get(owner) ?? 0 },
        };
        const next = [...this.rows, row];
        next[groupAt] = nextGroup;
        this.rows = next;
        return this.rows;
      }
    }

    this.rows = [...this.rows, row];
    return this.rows;
  }
}
