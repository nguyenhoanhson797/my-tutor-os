"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Check, Circle, CircleDashed, CircleDot, Folder, ListChecks } from "lucide-react";

import { useTranslation } from "react-i18next";

import { cn } from "./styles";

/**
 * One row of a course outline.
 *
 * The builder, the Preview column and the learner map all render the same
 * anatomy: an optional leading control (a drag handle, a collapse toggle), a
 * marker (folder, assessment icon, lesson number, progress tick), the title,
 * an optional second line, and trailing controls. Those parts used to be
 * copied into four files with slightly different gaps, paddings and selected
 * states; this is the one copy.
 *
 * What stays with the caller: drag and drop, inline rename, add/delete, the
 * collapse state, and whether the row links, selects or does neither. A row
 * with `href` is a link, with `onClick` a button, and otherwise a plain
 * container the caller makes interactive (the authoring rows do, on their
 * title and their controls).
 */

export type OutlineRowDensity = "module" | "lesson" | "block";

export interface OutlineRowProps {
  /** The title line. A string row truncates; authoring rows pass a button or an input. */
  children: ReactNode;
  /** Before the marker: a drag handle, a collapse toggle. */
  leading?: ReactNode;
  /** The marker column: `OutlineMarker`, `OutlineProgressMarker` or a module icon. */
  marker?: ReactNode;
  /** A second line under the title (module summary, "Assessment"). */
  detail?: ReactNode;
  /** Trailing controls, visible without hover. */
  actions?: ReactNode;
  /**
   * A state label the row cannot borrow from its own colour: the learner outline's
   * done/current/upcoming tag. It sits beside the interactive row rather than
   * inside it, so a lesson link is still named by its title alone and a screen
   * reader hears the state as its own text after the row.
   */
  status?: ReactNode;
  /** The selected or open row. */
  current?: boolean;
  density?: OutlineRowDensity;
  href?: string;
  onClick?: () => void;
  /**
   * Hover and keyboard focus on a row link, so a caller can warm what the link opens
   * (the lesson player prefetches its lesson bootstrap). Bound to the link only; a
   * button or plain row ignores it.
   */
  onMouseEnter?: () => void;
  onFocus?: () => void;
  ariaCurrent?: "page" | "step" | "location" | "true";
  ariaExpanded?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function OutlineRow({
  children,
  leading,
  marker,
  detail,
  actions,
  status,
  current = false,
  density = "lesson",
  href,
  onClick,
  onMouseEnter,
  onFocus,
  ariaCurrent,
  ariaExpanded,
  ariaLabel,
  className,
}: OutlineRowProps) {
  const interactive = Boolean(href || onClick);
  const classes = cn(
    "flex w-full items-center gap-1.5 rounded-control px-1 text-left",
    density === "module" ? "py-1 text-sm" : density === "block" ? "py-0.5 text-size-xs" : "py-1.5 text-sm",
    // A phone row is a real 40px touch target; the column keeps the tighter
    // outline rhythm from lg.
    interactive && "min-h-10 lg:min-h-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    density === "block" && "min-h-control lg:min-h-0",
    current ? "bg-accent font-label text-brand-soft-foreground" : "text-foreground",
    interactive && !current && "hover:bg-surface-subtle",
    className,
  );

  const body = (
    <>
      {leading}
      {marker}
      <div className="min-w-0 flex-1">
        {children}
        {detail ? (
          <div className="text-xs leading-snug text-muted-foreground">{detail}</div>
        ) : null}
      </div>
      {actions}
    </>
  );

  const row = href ? (
    <Link
      href={href}
      aria-current={ariaCurrent}
      aria-label={ariaLabel}
      className={classes}
      onMouseEnter={onMouseEnter}
      onFocus={onFocus}
    >
      {body}
    </Link>
  ) : onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-current={ariaCurrent}
      aria-expanded={ariaExpanded}
      aria-label={ariaLabel}
      className={classes}
    >
      {body}
    </button>
  ) : (
    <div
      aria-current={ariaCurrent}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      className={classes}
    >
      {body}
    </div>
  );

  if (!status) return row;

  // The status is a sibling of the interactive row, not a child: a lesson link
  // stays named by its title alone, and the state is announced as its own text
  // after the row instead of being read as part of the link. The row keeps the
  // width, so a long title truncates where it did before.
  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">{row}</div>
      {status}
    </div>
  );
}

/** The module marker: the same folder on both sides of the product. */
export function OutlineModuleMarker() {
  return <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

/**
 * A lesson's leading marker: an assessment icon or the lesson's position.
 * `index` is zero-based; the caller passes the array index.
 */
export function OutlineMarker({
  assessment = false,
  index,
  assessmentLabel,
}: {
  assessment?: boolean;
  index?: number;
  assessmentLabel?: string;
}) {
  if (assessment) {
    return (
      <span role="img" aria-label={assessmentLabel} className="text-teal">
        <ListChecks className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  if (index === undefined) return null;
  return (
    <span className="w-4 shrink-0 text-center text-xs text-muted-foreground" aria-hidden="true">
      {index + 1}
    </span>
  );
}

export type OutlineProgressState = "done" | "current" | "todo";

/** A learner block's completion state, on the same marker column. */
export function OutlineProgressMarker({ state }: { state: OutlineProgressState }) {
  if (state === "done") {
    return <Check size={12} aria-hidden className="shrink-0 text-success" />;
  }
  if (state === "current") {
    return <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />;
  }
  return <Circle size={10} aria-hidden className="shrink-0" />;
}

/**
 * A lesson's completion state in the learner outline. `upcoming` means the
 * lesson has not been started yet; it is open to the learner, never locked.
 */
export type OutlineLessonState = "completed" | "current" | "upcoming";

/**
 * The text tag a learner outline row carries: Completed, Current lesson, or
 * Upcoming. Each state has its own icon and its own word, so the state never
 * rests on colour alone, and the word is real text, so a screen reader reads it
 * after the row's title. The fills are the soft chip pairs, which clear 4.5:1 in
 * every theme and mode.
 */
export function OutlineLessonStateChip({ state }: { state: OutlineLessonState }) {
  const { t } = useTranslation();
  // One pill, three fills. The three branches used to repeat the whole span
  // (and its class list) once per state; only the glyph, the fill and the word
  // differ, so they are a lookup and the markup exists once.
  const look = {
    completed: {
      icon: <Check size={12} aria-hidden="true" />,
      fill: "bg-success-surface text-success-foreground",
      label: t("Completed"),
    },
    current: {
      icon: <CircleDot size={12} aria-hidden="true" />,
      fill: "bg-info-surface text-info-foreground",
      label: t("Current lesson"),
    },
    upcoming: {
      icon: <CircleDashed size={12} aria-hidden="true" />,
      fill: "bg-muted text-muted-foreground",
      label: t("Upcoming"),
    },
  }[state];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-label leading-none ${look.fill}`}
    >
      {look.icon}
      {look.label}
    </span>
  );
}
