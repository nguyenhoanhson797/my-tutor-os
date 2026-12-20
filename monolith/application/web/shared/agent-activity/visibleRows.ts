/**
 * The drawer's visible-row fold, kept out of `AgentActivityDrawer` so that file
 * stays inside the file-size budget. It is pure: the tree and the two
 * collapsed-key sets decide the rows, in visual (group) order.
 */

import type { ActivityRow, ActivityTree } from "./model";

/**
 * Rows to draw, in visual (group) order: a collapsed session hides its
 * turns, a collapsed turn hides its segments, a collapsed block hides its
 * rows, and a collapsed sub-agent group hides every event whose own
 * `spanId` is that span (its own start/finish included, except the group
 * row itself), with a nested delegation hiding with its parent. The group
 * headers themselves always stay, so a collapsed tree is still navigable.
 */
export function visibleRowsOf(
  tree: ActivityTree,
  collapsed: ReadonlySet<string>,
  collapsedGroups: ReadonlySet<string>,
): ActivityRow[] {
  const hiddenSpans = new Set<string>();
  for (const row of tree.rows) {
    if (row.kind !== "subagent" || row.event.type !== "agent.started" || !collapsed.has(row.key)) continue;
    if (row.event.spanId) hiddenSpans.add(row.event.spanId);
  }
  const rowVisible = (row: ActivityRow) => {
    // The sub-agent group row that carries the collapse control always stays.
    if (row.kind === "subagent" && row.event.type === "agent.started" && collapsed.has(row.key)) return true;
    if (hiddenSpans.has(row.event.spanId)) return false;
    // A nested span whose parent span is hidden hides too.
    return !(row.event.parentSpanId && hiddenSpans.has(row.event.parentSpanId));
  };
  const visible: ActivityRow[] = [];
  let sessionCollapsed = false;
  for (const group of tree.groups) {
    if (group.level === "session") {
      sessionCollapsed = collapsedGroups.has(group.key);
      continue;
    }
    if (group.level !== "turn") {
      sessionCollapsed = false;
      continue;
    }
    if (sessionCollapsed || collapsedGroups.has(group.key)) continue;
    for (const segment of group.segments ?? [{ key: null, title: null, rows: group.rows }]) {
      if (segment.key !== null && collapsedGroups.has(`${group.key}>${segment.key}`)) continue;
      for (const row of segment.rows) {
        if (rowVisible(row)) visible.push(row);
      }
    }
  }
  return visible;
}
