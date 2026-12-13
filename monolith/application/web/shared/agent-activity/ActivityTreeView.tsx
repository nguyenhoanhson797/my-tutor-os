"use client";

/**
 * The drawer's tree pane content (memo §3–§4, item 298): the session, turn
 * and block group headers over their rows. Extracted from
 * `AgentActivityDrawer` so both files stay inside the size budget; the
 * drawer owns data, selection and collapse state, this view only draws the
 * tree the model folded and reports toggles and row selections back.
 *
 * A group header is a real button with a count and a collapse chevron:
 * native Enter/Space activation, ArrowRight/ArrowLeft expand/collapse,
 * the kit focus ring, and an accessible name of “`<title>` · Collapse
 * group” / “… · Expand group” so several headers never read identically.
 * The ungrouped remainder segment (`key === null`) renders its rows
 * headerless under the turn, exactly as before blocks existed.
 */

import type { RefObject } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui";
import { cn, focusRing } from "@/shared/ui/styles";

import { formatTotal, type ActivityRow, type ActivityTree } from "./model";
import { RowFor } from "./rows";

export interface ActivityTreeViewProps {
  tree: ActivityTree;
  locale: string;
  /** Collapsed session/turn/block group keys (all expanded by default). */
  collapsedGroups: ReadonlySet<string>;
  /** Collapsed sub-agent group row keys. */
  collapsedSubagents: ReadonlySet<string>;
  selectedKey: string | null;
  /** The current render window's rows, in stored order. */
  windowedVisible: readonly ActivityRow[];
  windowHidden: number;
  sentinelRef: RefObject<HTMLDivElement | null>;
  truncated: boolean;
  loadingMore: boolean;
  onToggleGroup: (key: string) => void;
  onSelect: (row: ActivityRow) => void;
  onLoadMoreWindow: () => void;
  onLoadMorePage: () => void;
}

export function ActivityTreeView(props: ActivityTreeViewProps) {
  const { t } = useTranslation("activity");
  const {
    tree, locale, collapsedGroups, collapsedSubagents, selectedKey,
    windowHidden, sentinelRef, truncated, loadingMore,
    onToggleGroup, onSelect, onLoadMoreWindow, onLoadMorePage,
  } = props;

  const windowKeySet = new Set(props.windowedVisible.map(row => row.key));
  const hiddenTurnKeys = new Set<string>();
  let inCollapsedSession = false;
  for (const group of tree.groups) {
    if (group.level === "session") inCollapsedSession = collapsedGroups.has(group.key);
    else if (group.level === "turn" && inCollapsedSession) hiddenTurnKeys.add(group.key);
    else if (group.level === "pruned") inCollapsedSession = false;
  }

  const renderRows = (segmentRows: readonly ActivityRow[]) =>
    segmentRows
      .filter(row => windowKeySet.has(row.key))
      .map(row => (
        <RowFor
          key={row.key}
          row={row}
          selected={row.key === selectedKey}
          locale={locale}
          expanded={row.kind === "subagent" ? !collapsedSubagents.has(row.key) : undefined}
          onSelect={() => onSelect(row)}
        />
      ));

  const renderGroupHeader = (opts: { groupKey: string; title: string; count: number; className?: string }) => {
    const expanded = !collapsedGroups.has(opts.groupKey);
    return (
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`${opts.title} · ${expanded ? t("Collapse group") : t("Expand group")}`}
        onClick={() => onToggleGroup(opts.groupKey)}
        onKeyDown={event => {
          if (event.key === "ArrowRight" && !expanded) {
            event.preventDefault();
            event.stopPropagation();
            onToggleGroup(opts.groupKey);
          } else if (event.key === "ArrowLeft" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            onToggleGroup(opts.groupKey);
          }
        }}
        className={cn(
          "sticky top-0 z-10 flex w-full items-center gap-1.5 rounded-control bg-card text-left text-foreground hover:bg-muted",
          focusRing,
          opts.className,
        )}
      >
        {expanded ? (
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{opts.title}</span>
        <span className="shrink-0 tabular-nums text-size-micro font-normal text-muted-foreground">
          {formatTotal(opts.count, locale)}
        </span>
      </button>
    );
  };

  return (
    <div role="tree" aria-label={t("Events")} aria-multiselectable={false}>
      {tree.groups.map(group =>
        group.level === "pruned" ? (
          <p key={group.key} className="px-2 py-1 text-size-micro text-muted-foreground">
            {t("Older events were pruned; the newest are kept.")}
          </p>
        ) : group.level === "session" ? (
          // The session header: a conversation's turns are the groups under it.
          <div key={group.key}>
            {renderGroupHeader({
              groupKey: group.key,
              title: group.title,
              count: group.count,
              className: "px-2 pb-1 pt-2 text-size-sm font-strong",
            })}
          </div>
        ) : hiddenTurnKeys.has(group.key) ? null : (
          <section key={group.key} aria-label={group.title}>
            {renderGroupHeader({
              groupKey: group.key,
              title: group.title,
              count: group.count,
              className: "px-2 py-1 text-size-micro font-strong",
            })}
            {!collapsedGroups.has(group.key) ? (
              <div className="border-l border-border pl-1">
                {(group.segments ?? [{ key: null, title: null, rows: group.rows }]).map(segment =>
                  segment.key === null ? (
                    // The ungrouped remainder: its rows stay under the turn, no header.
                    <div key={`${group.key}>ungrouped`}>{renderRows(segment.rows)}</div>
                  ) : (
                    <div key={segment.key}>
                      {renderGroupHeader({
                        groupKey: `${group.key}>${segment.key}`,
                        title: segment.title ?? segment.key,
                        count: segment.rows.length,
                        className: "px-2 py-1 text-size-micro font-strong text-muted-foreground",
                      })}
                      {!collapsedGroups.has(`${group.key}>${segment.key}`) ? (
                        <div className="border-l border-border pl-1">{renderRows(segment.rows)}</div>
                      ) : null}
                    </div>
                  ),
                )}
              </div>
            ) : null}
          </section>
        ),
      )}
      {windowHidden > 0 ? (
        <div ref={sentinelRef} className="px-2 py-2 text-center">
          <Button variant="ghost" size="sm" onClick={onLoadMoreWindow}>
            {t("Load more")}
          </Button>
        </div>
      ) : null}
      {truncated ? (
        <div className="px-2 py-2 text-center">
          <Button variant="ghost" size="sm" loading={loadingMore} onClick={onLoadMorePage}>
            {t("Load more")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
