"use client";

/**
 * `subagent` (memo §3): the span boundary row. Its children are the same
 * components, indented one level; this row collapses and expands them in place
 * and shows the span's own event count. Only the span's `agent.started` row is
 * the expandable group; its `agent.finished` row is an ordinary leaf line.
 */

import { useTranslation } from "react-i18next";

import { RowLine, type RowKindProps } from "./RowLine";

export function SubagentRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  const count = props.row.subagent?.eventCount ?? 0;
  const name = props.row.subagent?.agentKey ?? "sub-agent";
  const isGroup = props.row.event.type === "agent.started";
  return (
    <RowLine
      {...props}
      label={t("sub-agent")}
      title={isGroup ? t("{{name}} · {{count}} events", { name, count }) : `${t("finished")} · ${name}`}
      expandable={isGroup}
      meta={isGroup ? undefined : spanDuration(props.row)}
    />
  );
}

/** The span pair's duration, when both ends are on this page. */
function spanDuration(row: RowKindProps["row"]): string | undefined {
  const started = row.event.payload?.started_at;
  if (typeof started !== "string") return undefined;
  const start = new Date(started).getTime();
  const end = new Date(row.at).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  return `${((end - start) / 1000).toFixed(1)} s`;
}
