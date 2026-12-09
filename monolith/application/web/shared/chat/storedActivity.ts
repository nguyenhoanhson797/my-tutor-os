import { reduceActivityEvents, type ChatActivityItem, type ToolActivity, type ToolKind } from "./activity";

/**
 * A stored turn's timeline, as the thread payload carries it.
 *
 * The server reduces a turn's event log into timeline rows and sends them with the turn, so a
 * reload draws them from the thread read and never reads the log again. `activityRows` maps those
 * wire rows back to the browser's row shape and skips anything malformed, so a bad row costs that
 * row and nothing else.
 *
 * `activityFrom` reduces a raw event payload on a home view; the home view sends no rows today.
 */

const TOOL_KINDS: readonly ToolKind[] = ["read", "search", "skill", "memory", "propose", "mode", "ask", "other"];
const TOOL_STATUSES: readonly ToolActivity["status"][] = ["running", "ok", "failed"];

/** A persisted event payload on a home view, when one is present. */
export function activityFrom(payload: unknown): ChatActivityItem[] | undefined {
  if (!Array.isArray(payload)) return undefined;
  const items = reduceActivityEvents(payload);
  return items.length ? items : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function durationOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function toolRow(wire: Record<string, unknown>, key: string): ChatActivityItem | undefined {
  const label = text(wire.label);
  if (!label) return undefined;
  const kind = TOOL_KINDS.find(candidate => candidate === wire.kind) ?? "other";
  const status = TOOL_STATUSES.find(candidate => candidate === wire.status) ?? "ok";
  return {
    type: "tool",
    key,
    callId: text(wire.call_id) || key,
    name: text(wire.name),
    label,
    kind,
    args: text(wire.args),
    status,
    summary: text(wire.summary),
    durationMs: durationOf(wire.duration_ms),
  };
}

function activityRow(row: unknown): ChatActivityItem | undefined {
  if (!row || typeof row !== "object") return undefined;
  const wire = row as Record<string, unknown>;
  const key = text(wire.key);
  if (!key) return undefined;
  if (wire.type === "tool") return toolRow(wire, key);
  if (wire.type === "thinking") {
    const body = text(wire.text);
    return body.trim() ? { type: "thinking", key, text: body } : undefined;
  }
  if (wire.type === "status") {
    const code = text(wire.code);
    const body = text(wire.text);
    return code || body ? { type: "status", key, code, text: body } : undefined;
  }
  return undefined;
}

/** The timeline rows a stored turn carries, in order. Anything malformed is left out. */
export function activityRows(payload: unknown): ChatActivityItem[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(row => {
    const item = activityRow(row);
    return item ? [item] : [];
  });
}
