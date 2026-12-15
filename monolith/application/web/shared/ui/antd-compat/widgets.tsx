"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import dayjs, { type Dayjs } from "dayjs";
import { useTranslation } from "react-i18next";
import { cn } from "../styles";

export interface TabItem {
  key: string;
  label?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  icon?: ReactNode;
  [key: string]: unknown;
}

export interface TabsProps {
  items?: TabItem[];
  defaultActiveKey?: string;
  activeKey?: string;
  onChange?: (key: string) => void;
  destroyOnHidden?: boolean;
  destroyInactiveTabPane?: boolean;
  className?: string;
  tabBarExtraContent?: ReactNode;
  size?: "small" | "middle" | "large";
  type?: "line" | "card" | "editable-card";
  [key: string]: unknown;
}

export function Tabs({
  items = [],
  defaultActiveKey,
  activeKey,
  onChange,
  destroyOnHidden = false,
  destroyInactiveTabPane = false,
  className,
  tabBarExtraContent,
  ..._rest
}: TabsProps) {
  const prefix = useId();
  const [uncontrolled, setUncontrolled] = useState(defaultActiveKey ?? items[0]?.key ?? "");
  const fallbackKey = (items.find((item) => !item.disabled) ?? items[0])?.key ?? "";
  const uncontrolledCurrent = items.some((item) => item.key === uncontrolled)
    ? uncontrolled
    : fallbackKey;
  const current = activeKey ?? uncontrolledCurrent;
  const destroy = destroyOnHidden || destroyInactiveTabPane;

  function select(item: TabItem) {
    if (item.disabled) return;
    if (activeKey === undefined) setUncontrolled(item.key);
    onChange?.(item.key);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length === 0) return;
    const currentIndex = Math.max(
      0,
      enabled.findIndex((item) => item.key === current),
    );
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % enabled.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + enabled.length) % enabled.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = enabled.length - 1;
    event.preventDefault();
    const next = enabled[nextIndex];
    select(next);
    document.getElementById(`${prefix}-tab-${next.key}`)?.focus();
  }

  return (
    <div className={cn("ant-tabs", className)}>
      <div
        role="tablist"
        className="ant-tabs-nav flex items-center gap-1 border-b border-border"
        onKeyDown={handleTabKeyDown}
      >
        {items.map((item) => {
          const selected = item.key === current;
          const tabId = `${prefix}-tab-${item.key}`;
          const panelId = `${prefix}-panel-${item.key}`;
          return (
            <button
              key={item.key}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              aria-disabled={item.disabled || undefined}
              disabled={item.disabled}
              tabIndex={selected ? 0 : -1}
              className={cn(
                "ant-tabs-tab inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm",
                selected
                  ? "border-brand-text font-strong text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
                item.disabled && "cursor-not-allowed opacity-50",
              )}
              onClick={() => select(item)}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
        {tabBarExtraContent ? <div className="ml-auto">{tabBarExtraContent}</div> : null}
      </div>
      {items.map((item) => {
        const selected = item.key === current;
        if (!selected && destroy) return null;
        const tabId = `${prefix}-tab-${item.key}`;
        const panelId = `${prefix}-panel-${item.key}`;
        return (
          <div
            key={item.key}
            role="tabpanel"
            id={panelId}
            aria-labelledby={tabId}
            hidden={!selected}
            className="ant-tabs-tabpane pt-3"
          >
            {item.children}
          </div>
        );
      })}
    </div>
  );
}

export interface RateProps {
  value?: number;
  count?: number;
  allowHalf?: boolean;
  allowClear?: boolean;
  disabled?: boolean;
  onChange?: (value: number) => void;
  className?: string;
  style?: CSSProperties;
  id?: string;
  "aria-label"?: string;
  "aria-hidden"?: boolean | "true" | "false";
  tabIndex?: number;
  autoFocus?: boolean;
  [key: string]: unknown;
}

export function Rate({
  value = 0,
  count = 5,
  allowHalf = false,
  allowClear = true,
  disabled = false,
  onChange,
  className,
  style,
  "aria-label": ariaLabel,
  "aria-hidden": ariaHidden,
}: RateProps) {
  const { t } = useTranslation();
  const max = Math.max(1, count);
  const half = allowHalf ? Math.round(value * 2) / 2 : Math.floor(value);
  const activeStar = Math.max(1, Math.min(max, Math.ceil(half) || 1));

  function pick(star: number) {
    if (disabled) return;
    onChange?.(allowClear && value === star ? 0 : star);
  }

  return (
    <div
      className={cn("ant-rate inline-flex items-center gap-0.5", className)}
      style={{ color: "var(--color-star)", ...style }}
      role={disabled ? undefined : "radiogroup"}
      aria-label={disabled ? undefined : ariaLabel}
      aria-hidden={ariaHidden}
      onKeyDown={(event) => {
        if (disabled || event.key === "Tab") return;
        if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) {
          return;
        }
        event.preventDefault();
        let next = value || 1;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          next = value >= max ? max : Math.floor(value) + 1;
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          next = value <= 1 ? (allowClear ? 0 : 1) : Math.ceil(value) - 1;
        } else if (event.key === "Home") next = 1;
        else if (event.key === "End") next = max;
        onChange?.(next);
      }}
    >
      {Array.from({ length: max }, (_, index) => {
        const star = index + 1;
        const filled = half >= star;
        const halfFilled = !filled && allowHalf && half >= star - 0.5;
        return disabled ? (
          <span
            key={star}
            className={cn(
              "ant-rate-star",
              filled ? "ant-rate-star-full" : halfFilled ? "ant-rate-star-half" : "ant-rate-star-zero",
            )}
            aria-hidden="true"
          >
            {filled || halfFilled ? "★" : "☆"}
          </span>
        ) : (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={filled}
            aria-label={t("{{rating}} out of 5", { rating: star })}
            tabIndex={star === activeStar ? 0 : -1}
            className={cn(
              "ant-rate-star",
              filled ? "ant-rate-star-full" : halfFilled ? "ant-rate-star-half" : "ant-rate-star-zero",
            )}
            onClick={() => pick(star)}
          >
            {filled || halfFilled ? "★" : "☆"}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentedOption {
  value: string | number;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  title?: string;
}

export interface SegmentedProps {
  options?: (SegmentedOption | string | number)[];
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (value: string) => void;
  name?: string;
  block?: boolean;
  className?: string;
  style?: CSSProperties;
  "aria-label"?: string;
  size?: "small" | "middle" | "large";
  [key: string]: unknown;
}

export function Segmented({
  options = [],
  value,
  defaultValue,
  onChange,
  name: _name,
  block = false,
  className,
  style,
  "aria-label": ariaLabel,
}: SegmentedProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [uncontrolled, setUncontrolled] = useState(defaultValue);
  const current = value !== undefined ? value : uncontrolled;
  const normalized = options.map((entry) =>
    typeof entry === "object" && entry !== null ? entry : { value: entry, label: entry },
  );
  const enabled = normalized
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => !option.disabled);

  function choose(option: SegmentedOption) {
    if (option.disabled) return;
    if (value === undefined) setUncontrolled(option.value);
    onChange?.(String(option.value));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) {
      return;
    }
    if (enabled.length === 0) return;
    let currentIndex = enabled.findIndex(({ option }) => option.value === current);
    if (currentIndex < 0) currentIndex = 0;
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % enabled.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + enabled.length) % enabled.length;
    } else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = enabled.length - 1;
    event.preventDefault();
    const entry = enabled[nextIndex];
    choose(entry.option);
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-segmented-index="${entry.index}"]`)
      ?.focus();
  }

  return (
    <div
      ref={rootRef}
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "ant-segmented inline-flex rounded-control bg-muted p-0.5",
        block && "flex w-full",
        className,
      )}
      style={style}
      onKeyDown={handleKeyDown}
    >
      <div className={cn("ant-segmented-group inline-flex items-center", block && "flex w-full")}>
        {normalized.map((option, index) => {
          const selected = option.value === current;
          return (
            <button
              key={String(option.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={typeof option.label === "string" ? undefined : option.title}
              disabled={option.disabled}
              tabIndex={selected || (!normalized.some((o) => o.value === current) && index === 0) ? 0 : -1}
              title={option.title}
              data-segmented-index={index}
              className={cn(
                "ant-segmented-item inline-flex items-center justify-center gap-1 rounded-control px-2 py-1 text-sm",
                selected
                  ? "ant-segmented-item-selected bg-card font-strong text-foreground shadow-control"
                  : "text-muted-foreground hover:text-foreground",
                block && "flex-1",
                option.disabled && "cursor-not-allowed opacity-50",
                option.className,
              )}
              onClick={() => choose(option)}
            >
              {option.icon}
              <span className="ant-segmented-item-label">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface CalendarCellInfo {
  type: "date" | "month" | "year";
  originNode: ReactNode;
}

export interface CalendarProps {
  value?: Dayjs;
  defaultValue?: Dayjs;
  defaultValueDate?: Dayjs;
  fullscreen?: boolean;
  cellRender?: (date: Dayjs, info: CalendarCellInfo) => ReactNode;
  onSelect?: (date: Dayjs, info: { source: string }) => void;
  onPanelChange?: (date: Dayjs) => void;
  mode?: string;
  className?: string;
  style?: CSSProperties;
  headerRender?: (config: { value: Dayjs; onChange: (date: Dayjs) => void }) => ReactNode;
  [key: string]: unknown;
}

export function Calendar({
  value,
  defaultValue,
  fullscreen: _fullscreen,
  cellRender,
  onSelect,
  onPanelChange,
  className,
  style,
  headerRender,
}: CalendarProps) {
  const { t } = useTranslation();
  const initial = (value ?? defaultValue ?? dayjs()).startOf("month");
  const [viewMonth, setViewMonth] = useState(initial);

  useEffect(() => {
    if (value) setViewMonth(value.startOf("month"));
  }, [value]);

  const shown = viewMonth.startOf("month");
  function change(next: Dayjs) {
    setViewMonth(next.startOf("month"));
    onPanelChange?.(next);
  }
  const start = shown.startOf("month").startOf("week");
  const days = Array.from({ length: 42 }, (_, index) => start.add(index, "day"));
  const weekdays = Array.from({ length: 7 }, (_, index) => start.add(index, "day"));
  const header = headerRender ? (
    headerRender({ value: shown, onChange: change })
  ) : (
    <div className="ant-picker-calendar-header flex items-center justify-between px-2 py-1.5">
      <button
        type="button"
        aria-label={t("Previous month")}
        className="rounded-control px-2 py-1 text-sm text-muted-foreground hover:bg-muted"
        onClick={() => change(shown.subtract(1, "month"))}
      >
        ‹
      </button>
      <span className="text-sm font-strong text-foreground">{shown.format("MMMM YYYY")}</span>
      <button
        type="button"
        aria-label={t("Next month")}
        className="rounded-control px-2 py-1 text-sm text-muted-foreground hover:bg-muted"
        onClick={() => change(shown.add(1, "month"))}
      >
        ›
      </button>
    </div>
  );
  return (
    <div className={cn("ant-picker-calendar", className)} style={style}>
      {header}
      <table className="ant-picker-content w-full border-collapse text-center text-xs">
        <thead>
          <tr>
            {weekdays.map((date) => (
              <th
                key={date.format("ddd")}
                scope="col"
                className="py-1 text-size-micro font-label text-muted-foreground"
              >
                {date.format("dd")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, week) => (
            <tr key={week}>
              {days.slice(week * 7, week * 7 + 7).map((date) => {
                const originNode = (
                  <div className="ant-picker-cell-inner px-1 py-0.5">
                    <span className="block text-size-micro text-muted-foreground">
                      {date.date() === 1 || date.day() === 0 || week === 0 ? date.format("D") : date.date()}
                    </span>
                  </div>
                );
                const rendered = cellRender
                  ? cellRender(date, { type: "date", originNode })
                  : originNode;
                const outside = date.month() !== shown.month();
                return (
                  <td
                    key={date.format("YYYY-MM-DD")}
                    className={cn(
                      "ant-picker-cell h-10 align-top",
                      outside && "ant-picker-cell-outside opacity-40",
                    )}
                    onClick={() => onSelect?.(date, { source: "date" })}
                  >
                    {rendered}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
