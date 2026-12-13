"use client";

/**
 * The agent activity drawer (memo §2–§4).
 *
 * Renders on the existing `OverlayPanel` with `size="wide"`: a right-hand panel
 * at `lg` and up (tree + detail, two panes), the whole screen as a bottom sheet
 * below it (the tree is the page, the detail a second screen with a back
 * button). The one addition to `OverlayPanel` this needs is `size="wide"`.
 *
 * The product shell mounts the provider with the HTTP adapter and one
 * entry point in the top bar; the lab page mounts it with the fixture
 * adapter. Both render this same shell.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ChevronDown, ChevronRight, Pause, Play, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "./Badge";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { IconButton } from "./IconButton";
import { OverlayPanel } from "./OverlayPanel";
import { SearchInput } from "./SearchInput";
import { Skeleton } from "./Skeleton";
import { cn, focusRing } from "./styles";

import type {
  ActivityEvent,
  ActivityInputKind,
  ActivityMode,
  ActivitySession,
  AgentActivityAdapter,
} from "@/shared/agent-activity/adapter";
import { ACTIVITY_INPUT_KINDS } from "@/shared/agent-activity/adapter";
import { ActivityDetail } from "@/shared/agent-activity/ActivityDetail";
import { FilterMenu } from "@/shared/agent-activity/FilterMenu";
import {
  buildTree,
  effectiveMode,
  formatTotal,
  headerCount,
  ROW_KINDS,
  type ActivityRow,
  type ActivityTree,
  type RowKind,
} from "@/shared/agent-activity/model";
import { ActivityRowLog } from "@/shared/agent-activity/rowLog";
import { RowFor } from "@/shared/agent-activity/rows";
import { useActivityCatalog } from "@/shared/agent-activity/useActivityCatalog";
import { nextWindowSize, WINDOW_SIZE, windowRows } from "@/shared/agent-activity/window";

export interface AgentActivityDrawerProps {
  adapter: AgentActivityAdapter;
  /** The scope the opener asked for; PR A starts from a session or the list. */
  scope?: "session" | "task" | "course" | "lesson";
  id?: string;
  mode?: ActivityMode;
  preset?: string;
  onClose: () => void;
}

/** The page size for one events call; the contract's `limit`. */
const PAGE_SIZE = 200;

const MODE_PILLS: readonly ActivityMode[] = ["chat", "build", "teach"];

const KIND_LABEL: Record<RowKind, string> = {
  run: "run",
  message: "message",
  input: "input",
  tool: "tool",
  proposal: "proposal",
  "build.lesson": "lesson",
  subagent: "sub-agent",
  model: "model",
};

const INPUT_LABEL: Record<ActivityInputKind, string> = {
  chat: "chat",
  context: "context",
  memory: "memory",
  attachment: "attachment",
};

export function AgentActivityDrawer({
  adapter,
  scope,
  id,
  mode,
  preset,
  onClose,
}: AgentActivityDrawerProps) {
  const { t, i18n } = useTranslation("activity");
  // The loading panel renders before the `activity` catalog exists, so its two
  // strings must come from the shell's own `app` namespace.
  const { t: tApp } = useTranslation();
  const locale = i18n.language || "en";
  // The `activity` catalog is a lazy import (PR A): render its strings
  // only once they are in, or every label would silently echo its key.
  const catalogReady = useActivityCatalog();

  // Data: sessions (the picker) and the chosen session's events.
  const [sessions, setSessions] = useState<ActivitySession[] | null>(null);
  const [session, setSession] = useState<ActivitySession | null>(null);
  // The page's own events (the live tail appends to `rowLog`, not here).
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  // The rows, kept beside an incremental span index (memo §8): a page load folds
  // once, and each live event appends in O(1) instead of re-folding 5,000 rows.
  const [rowLog, setRowLog] = useState<ActivityRowLog | null>(null);
  const rows = useMemo<readonly ActivityRow[]>(() => rowLog?.all ?? [], [rowLog]);
  const loadedCount = rows.length;

  const [total, setTotal] = useState<number | `${number}+`>(0);
  const [truncated, setTruncated] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  // The two failures are their own flags, and a retry is a token the effects
  // depend on: the states are only ever written from a request callback.
  const [listFailed, setListFailed] = useState(false);
  const [eventsFailed, setEventsFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  // Filters: the mode pill (a preset for the build opener), the kinds dropdown,
  // the inputs dropdown, and the server-side search.
  const [modeFilter, setModeFilter] = useState<ActivityMode | null>(
    mode ?? (preset === "build" ? "build" : null),
  );
  const [kindFilter, setKindFilter] = useState<readonly RowKind[]>([]);
  const [inputFilter, setInputFilter] = useState<readonly ActivityInputKind[]>([]);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  // Live tail, pause and the "jump to live" pill.
  const [following, setFollowing] = useState(true);
  const [paused, setPaused] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const queue = useRef<ActivityEvent[]>([]);

  // Selection, the render window and collapsed sub-agent groups.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [windowLimit, setWindowLimit] = useState(WINDOW_SIZE);
  const [detailOpen, setDetailOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  // Collapsed tree groups (memo §3: every level carries a collapse chevron):
  // session, turn and block segment keys, all expanded by default.
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());

  const treeRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Sessions: one call, filtered by the mode pill. An opener that names a
  // task, course or lesson the listing does not carry (today: every build
  // and teach run) still resolves to that run's own descriptor — identity
  // from the opener, never events invented from it.
  useEffect(() => {
    let active = true;
    adapter
      .listSessions({ mode: modeFilter ?? undefined, limit: 50 })
      .then(
        page => {
          if (!active) return;
          setSessions(page.items);
          const descriptor: ActivitySession | null =
            id && scope && scope !== "session"
              ? {
                  id,
                  mode: mode ?? (preset === "build" ? "build" : "chat"),
                  title: null,
                  startedAt: "",
                  ...(scope === "task" ? { taskId: id } : {}),
                  ...(scope === "course" ? { courseId: id } : {}),
                  ...(scope === "lesson" ? { lessonId: id } : {}),
                }
              : null;
          setSession(page.items.find(item => item.id === id) ?? descriptor ?? page.items[0] ?? null);
          setListFailed(false);
        },
        () => {
          if (!active) return;
          setSessions([]);
          setSession(null);
          setListFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [adapter, id, mode, preset, scope, modeFilter, retryToken]);

  // Search is server-side: typing becomes `q` after a short pause.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  // The events for the chosen session and the server-side filters. The previous
  // page stays on screen until the new one arrives, so a filter change does not
  // flash the skeleton.
  useEffect(() => {
    if (!session) return;
    let active = true;
    adapter
      .loadEvents({
        sessionId: session.id,
        // A build opener (the builder pill) names its task: pass it through so the
        // adapter reads that run directly instead of resolving the id as a course.
        ...(session.taskId ? { taskId: session.taskId } : {}),
        limit: PAGE_SIZE,
        kinds: kindFilter.length ? kindFilter : undefined,
        q: debounced || undefined,
      })
      .then(
        page => {
          if (!active) return;
          setEvents(page.items);
          setRowLog(new ActivityRowLog(page.items));
          setTotal(page.total);
          setTruncated(Boolean(page.truncated));
          setNextCursor(page.next);
          setEventsFailed(false);
        },
        () => {
          if (!active) return;
          setEvents([]);
          setEventsFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [adapter, session, kindFilter, debounced, retryToken]);

  // The live tail of the current task. A build session carries `taskId`; a chat
  // session's turn is the task its first event names, so the tail follows the
  // newest task the page actually loaded. It is rebuilt when the session, the
  // pause state or the loaded row count changes (a new row moves `after`).
  useEffect(() => {
    if (!session || paused) return;
    const taskId = session.taskId ?? events?.find(event => event.taskId)?.taskId;
    if (!taskId) return;
    const lastSeq = (events ?? []).reduce(
      (max, event) => (event.taskId === taskId ? Math.max(max, event.seq) : max),
      0,
    );
    return adapter.subscribe({ sessionId: session.id, taskId, after: { seq: lastSeq } }, event => {
      queue.current.push(event);
      setNewCount(count => count + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `loadedCount` is the rebuild signal, not the whole array
  }, [adapter, loadedCount, paused, session]);

  // While following, queued events append and the list stays at the tail.
  useEffect(() => {
    if (paused || !following || queue.current.length === 0) return;
    const pending = queue.current.splice(0, queue.current.length);
    setRowLog(current => {
      if (!current) return current;
      // `appendAll` mutates the span maps in place and returns a new wrapper over
      // the new row list; the fresh identity is what moves the `rows` memo.
      return current.appendAll(pending);
    });
    setNewCount(0);
    const node = treeRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [following, newCount, paused]);

  // The client-side input filter is a viewer over the loaded page only; the
  // counter in the header stays the server total, as the memo says.
  const filteredRows = useMemo(
    () => (inputFilter.length ? rows.filter(row => row.inputKind && inputFilter.includes(row.inputKind)) : rows),
    [inputFilter, rows],
  );

  const tree: ActivityTree = useMemo(
    () => buildTree({ session, rows: filteredRows, total, truncated }, locale),
    [filteredRows, locale, session, total, truncated],
  );

  // Rows to draw, in visual (group) order: a collapsed session hides its
  // turns, a collapsed turn hides its segments, a collapsed block hides its
  // rows, and a collapsed sub-agent group hides every event whose own
  // `spanId` is that span (its own start/finish included, except the group
  // row itself), with a nested delegation hiding with its parent. The group
  // headers themselves always stay, so a collapsed tree is still navigable.
  const visibleRows = useMemo(() => {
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
  }, [collapsed, collapsedGroups, tree]);

  // The window slices the rows in their stored order (not segment order), so
  // the first window still reaches every block's opening rows; segments then
  // render their windowed members. Collapsed groups leave the window entirely.
  const windowed = useMemo(() => {
    const visibleKeys = new Set(visibleRows.map(row => row.key));
    return windowRows(
      tree.rows.filter(row => visibleKeys.has(row.key)),
      windowLimit,
    );
  }, [tree.rows, visibleRows, windowLimit]);

  const selected = useMemo(
    () => visibleRows.find(row => row.key === selectedKey) ?? null,
    [selectedKey, visibleRows],
  );

  // The sentinel: reveal the next window as the end of the list comes into view.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setWindowLimit(current => nextWindowSize(current, visibleRows.length));
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleRows.length]);

  const handleScroll = () => {
    const node = treeRef.current;
    if (!node) return;
    const atTail = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
    // Scrolling up turns follow off; the pill brings it back (memo §4).
    setFollowing(atTail);
  };

  const jumpToLive = () => {
    setPaused(false);
    setFollowing(true);
    setNewCount(0);
    const node = treeRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  };

  const togglePause = () => setPaused(current => !current);

  const toggleCollapsed = (key: string) => {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectRow = (row: ActivityRow) => {
    setSelectedKey(row.key);
    if (row.kind === "subagent" && row.event.type === "agent.started") toggleCollapsed(row.key);
    setDetailOpen(true);
  };

  // Keyboard: up/down move, left/right collapse/expand or open/close the detail.
  // Escape is handled by the panel (`onEscape`), which closes the detail first
  // and the drawer second (memo §4).
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (visibleRows.length === 0) return;
      event.preventDefault();
      const index = selectedKey ? visibleRows.findIndex(row => row.key === selectedKey) : -1;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = index === -1 ? 0 : Math.min(visibleRows.length - 1, Math.max(0, index + delta));
      setSelectedKey(visibleRows[next]?.key ?? null);
      return;
    }
    if (event.key === "ArrowRight" && selected) {
      event.preventDefault();
      if (selected.kind === "subagent" && collapsed.has(selected.key)) toggleCollapsed(selected.key);
      else setDetailOpen(true);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (detailOpen) setDetailOpen(false);
      else if (selected?.kind === "subagent" && !collapsed.has(selected.key)) toggleCollapsed(selected.key);
    }
  };

  const mode_ = session ? effectiveMode(session) : null;
  const searching = Boolean(debounced) || kindFilter.length > 0;
  const headerTotal = headerCount(total, searching, session);
  const title = t("Agent activity");

  // Until the lazy `activity` catalog is in, render a plain loading panel: the
  // header below is built from `t()` in that namespace, and rendering it early
  // would echo raw keys instead of failing visibly. The two strings come from the
  // default `app` namespace, which the shell has already loaded for every locale.
  if (!catalogReady) {
    return (
      <OverlayPanel open placement="right" size="wide" title={tApp("Activity")} onClose={onClose}>
        <div className="space-y-2 p-2" aria-busy="true" aria-label={tApp("Loading")}>
          <Skeleton className="h-control" />
          <Skeleton className="h-control" />
          <Skeleton className="h-control" />
        </div>
      </OverlayPanel>
    );
  }

  const header = (
    <header className="shrink-0 border-b border-border">
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <h2 className="min-w-0 truncate text-base font-strong leading-6 text-foreground">{title}</h2>
        {mode_ ? <Badge tone="violet">{t(mode_)}</Badge> : null}
        <span className="flex-1" />
        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-size-micro",
            !paused ? "text-success" : "text-muted-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn("h-1.5 w-1.5 rounded-full", !paused ? "bg-success" : "bg-muted-foreground")}
          />
          {t("Live")}
        </span>
        <IconButton
          label={paused ? t("Resume") : t("Pause")}
          icon={paused ? <Play aria-hidden className="h-4 w-4" /> : <Pause aria-hidden className="h-4 w-4" />}
          size="sm"
          onClick={togglePause}
        />
        <IconButton label={t("Close")} icon={<X aria-hidden className="h-4 w-4" />} size="sm" onClick={onClose} />
      </div>
      <div className="flex items-center gap-2 px-4 pb-2">
        <p className="min-w-0 flex-1 truncate text-size-micro text-muted-foreground">
          {session ? `${t(mode_ ?? "chat")} › ${session.title ?? session.id}` : t("Sessions")}
        </p>
        <select
          aria-label={t("History")}
          value={session?.id ?? ""}
          disabled={!sessions || sessions.length === 0}
          onChange={event => {
            const next =
              [...(sessions ?? []), ...(session && !(sessions ?? []).some(item => item.id === session.id) ? [session] : [])].find(
                item => item.id === event.target.value,
              ) ?? null;
            if (next) setSession(next);
          }}
          className="max-w-44 shrink-0 truncate rounded-control border border-border bg-card px-2 py-1 text-size-micro text-foreground"
        >
          {session && !(sessions ?? []).some(item => item.id === session.id) ? (
            <option value={session.id}>{session.title ?? session.id}</option>
          ) : null}
          {(sessions ?? []).map(item => (
            <option key={item.id} value={item.id}>
              {item.title ?? item.id}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2">
        {MODE_PILLS.map(pill => (
          <button
            key={pill}
            type="button"
            aria-pressed={modeFilter === pill}
            onClick={() => setModeFilter(modeFilter === pill ? null : pill)}
            className={cn(
              "rounded-chip border px-2.5 py-0.5 text-size-micro",
              modeFilter === pill
                ? "border-control-filled bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            {t(pill)}
          </button>
        ))}
        <FilterMenu
          label={t("Kinds")}
          entries={ROW_KINDS.filter(kind => kind !== "subagent").map(kind => ({
            value: kind,
            label: t(KIND_LABEL[kind]),
          }))}
          selected={kindFilter}
          onChange={values => setKindFilter(values as readonly RowKind[])}
        />
        <FilterMenu
          label={t("Inputs")}
          entries={ACTIVITY_INPUT_KINDS.map(kind => ({ value: kind, label: t(INPUT_LABEL[kind]) }))}
          selected={inputFilter}
          onChange={values => setInputFilter(values as readonly ActivityInputKind[])}
        />
        <SearchInput
          value={query}
          onChange={setQuery}
          label={t("Search")}
          placeholder={t("Search event text, tool arguments and results")}
          className="min-w-0 flex-1"
        />
        <span className="shrink-0 tabular-nums text-size-micro text-muted-foreground">
          {formatTotal(headerTotal, locale)}
        </span>
      </div>
    </header>
  );

  // Retry: re-run whichever request failed. The spinner and the error are read
  // from `retryToken` and the two failure flags, never written synchronously.
  const onRetry = () => {
    if (!session) {
      setListFailed(false);
      setRetryToken(current => current + 1);
      return;
    }
    setEventsFailed(false);
    setRetryToken(current => current + 1);
  };

  // Turns under a collapsed session header, and the window's row keys: the
  // segments render only their windowed rows, grouped in the tree's order.
  const windowKeySet = new Set(windowed.visible.map(row => row.key));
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
          expanded={row.kind === "subagent" ? !collapsed.has(row.key) : undefined}
          onSelect={() => selectRow(row)}
        />
      ));

  // A tree group header (memo §3–§4): a real button with a count and a
  // collapse chevron — keyboard activation is native, focus takes the kit
  // ring, and ArrowRight/ArrowLeft expand/collapse it like the memo's
  // group keys. The accessible name carries the title first, then the
  // collapse action, so several headers never read identically.
  const renderGroupHeader = (opts: { groupKey: string; title: string; count: number; className?: string }) => {
    const expanded = !collapsedGroups.has(opts.groupKey);
    return (
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`${opts.title} · ${expanded ? t("Collapse group") : t("Expand group")}`}
        onClick={() => toggleGroup(opts.groupKey)}
        onKeyDown={event => {
          if (event.key === "ArrowRight" && !expanded) {
            event.preventDefault();
            event.stopPropagation();
            toggleGroup(opts.groupKey);
          } else if (event.key === "ArrowLeft" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            toggleGroup(opts.groupKey);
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
    <OverlayPanel
      open
      placement="right"
      size="wide"
      title={title}
      header={header}
      aria-label={title}
      onClose={onClose}
      onEscape={() => {
        // Escape closes the detail first and the drawer second (memo §4).
        if (detailOpen) setDetailOpen(false);
        else onClose();
      }}
    >
      <div
        className="flex min-h-0 flex-1 flex-col lg:flex-row"
        onKeyDown={onKeyDown}
        role="presentation"
      >
        {/* The tree: the page below lg while the detail is closed, one pane above it. */}
        <div
          ref={treeRef}
          onScroll={handleScroll}
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-2 py-2 lg:border-r lg:border-border",
            detailOpen && "hidden lg:block",
          )}
        >
          {listFailed || eventsFailed ? (
            <EmptyState
              compact
              title={t("Could not load the activity")}
              action={
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  {t("Try again")}
                </Button>
              }
            />
          ) : sessions === null || events === null ? (
            <div className="space-y-2 p-2" aria-busy="true" aria-label={t("Loading activity")}>
              <Skeleton className="h-control" />
              <Skeleton className="h-control" />
              <Skeleton className="h-control" />
            </div>
          ) : tree.rows.length === 0 ? (
            <EmptyState
              compact
              title={
                searching
                  ? t("No sessions recorded yet")
                  : t("Nothing recorded for this task yet")
              }
            />
          ) : (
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
              {windowed.hidden > 0 ? (
                <div ref={sentinelRef} className="px-2 py-2 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setWindowLimit(current => nextWindowSize(current, visibleRows.length))}
                  >
                    {t("Load more")}
                  </Button>
                </div>
              ) : null}
              {truncated ? (
                <div className="px-2 py-2 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={loadingMore}
                    onClick={() => {
                      setLoadingMore(true);
                      const cursor = nextCursor;
                      Promise.resolve()
                        .then(() =>
                          session
                            ? adapter.loadEvents({
                                sessionId: session.id,
                                ...(session.taskId ? { taskId: session.taskId } : {}),
                                cursor,
                                limit: PAGE_SIZE,
                                kinds: kindFilter.length ? kindFilter : undefined,
                                q: debounced || undefined,
                              })
                            : null,
                        )
                        .then(page => {
                          if (!page) return;
                          setEvents(current => [...(current ?? []), ...page.items]);
                          setRowLog(current => {
                            if (!current) return new ActivityRowLog(page.items);
                            for (const item of page.items) current.append(item);
                            return current;
                          });
                          setTotal(page.total);
                          setTruncated(Boolean(page.truncated));
                          setNextCursor(page.next);
                        })
                        .catch(() => setEventsFailed(true))
                        .finally(() => setLoadingMore(false));
                    }}
                  >
                    {t("Load more")}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
          {newCount > 0 ? (
            <div className="sticky bottom-2 mt-2 flex justify-center">
              <Button
                variant="primary"
                size="sm"
                icon={<ArrowDownToLine aria-hidden className="h-4 w-4" />}
                onClick={jumpToLive}
              >
                {t("Jump to live · {{count}} new", { count: newCount })}
              </Button>
            </div>
          ) : null}
          <p role="status" aria-live="polite" className="sr-only">
            {paused && newCount > 0 ? t("{{count}} new events", { count: newCount }) : ""}
          </p>
        </div>

        {/* The detail: a second screen below lg, the right pane above it. */}
        <div className={cn("min-h-0 flex-1 lg:w-activity-detail lg:flex-none", !detailOpen && "hidden lg:block")}>
          <ActivityDetail
            row={selected}
            locale={locale}
            onBack={() => setDetailOpen(false)}
            className="h-full"
          />
        </div>
      </div>
    </OverlayPanel>
  );
}
