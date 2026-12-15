"use client";

import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useTranslation } from "react-i18next";

import { cn } from "./styles";

/**
 * Antd-free agent-chat primitives. These replace `@ant-design/x` so the
 * everyday routes (Today, lesson player) do not pull antd into their initial
 * graph. The DOM classes keep the existing `antd-overrides.css` selectors and
 * the agent-home tests' bubble contract alive without antd's runtime.
 */

export interface SenderRef {
  focus: () => void;
  blur: () => void;
  insert: (value: string) => void;
  clear: () => void;
  getValue: () => string;
  nativeElement: HTMLTextAreaElement | null;
  inputElement: HTMLTextAreaElement | null;
}

export interface SenderProps {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string, event?: ChangeEvent<HTMLTextAreaElement>) => void;
  onSubmit?: (value: string) => void;
  loading?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  maxLength?: number;
  autoSize?: boolean | { minRows?: number; maxRows?: number };
  suffix?: ReactNode | false;
  prefix?: ReactNode;
  header?: ReactNode | (() => ReactNode);
  footer?: ReactNode | ((oriNode: ReactNode) => ReactNode);
  actions?: ReactNode | ((oriNode: ReactNode) => ReactNode);
  className?: string;
  style?: CSSProperties;
  id?: string;
  "aria-label"?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onKeyDownCapture?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  [key: string]: unknown;
}

export const Sender = forwardRef<SenderRef, SenderProps>(function Sender(
  {
    value,
    defaultValue = "",
    onChange,
    onSubmit,
    loading = false,
    disabled = false,
    readOnly = false,
    placeholder,
    maxLength,
    autoSize,
    suffix,
    prefix,
    header,
    footer,
    actions,
    className,
    style,
    id,
    "aria-label": ariaLabel,
    onFocus,
    onBlur,
    onKeyDown,
    onKeyDownCapture,
  },
  ref,
) {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [uncontrolled, setUncontrolled] = useState(defaultValue);
  const current = value !== undefined ? value : uncontrolled;

  function update(next: string, event?: ChangeEvent<HTMLTextAreaElement>) {
    if (value === undefined) setUncontrolled(next);
    onChange?.(next, event);
  }

  function submit() {
    if (disabled || loading) return;
    if (!current.trim()) return;
    onSubmit?.(current);
  }

  useImperativeHandle(ref, () => ({
    focus: () => textareaRef.current?.focus(),
    blur: () => textareaRef.current?.blur(),
    insert: (text: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart ?? current.length;
      const end = el.selectionEnd ?? current.length;
      update(`${current.slice(0, start)}${text}${current.slice(end)}`);
    },
    clear: () => update(""),
    getValue: () => current,
    nativeElement: textareaRef.current,
    inputElement: textareaRef.current,
  }));

  const sendButton = (
    <button
      type="button"
      aria-label={t("Send")}
      title={t("Send")}
      disabled={disabled || loading || !current.trim()}
      className="ant-sender-actions-btn inline-flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
      onClick={submit}
    >
      <span aria-hidden="true">↑</span>
    </button>
  );
  const actionNode = typeof actions === "function" ? actions(sendButton) : (actions ?? sendButton);
  const headerNode = typeof header === "function" ? header() : header;
  const footerNode =
    typeof footer === "function" ? footer(actionNode) : footer !== undefined ? footer : actionNode;
  const minRows =
    typeof autoSize === "object" ? autoSize.minRows ?? 1 : 1;
  const maxRows = typeof autoSize === "object" ? autoSize.maxRows : undefined;

  return (
    <div className={cn("ant-sender flex w-full flex-col", className)} style={style}>
      {headerNode}
      <div className="ant-sender-content flex items-end gap-2">
        {prefix}
        <textarea
          ref={textareaRef}
          id={id}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={current}
          rows={minRows}
          maxLength={maxLength}
          disabled={disabled}
          readOnly={readOnly}
          className="ant-sender-input ant-input-borderless min-h-control w-full flex-1 resize-none border-0 bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-muted-foreground"
          style={{ maxHeight: maxRows ? `${maxRows * 24}px` : undefined }}
          onChange={(event) => update(event.target.value, event)}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.key === "Enter" && !event.shiftKey) {
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            }
          }}
          onKeyDownCapture={onKeyDownCapture}
        />
        {suffix !== false && suffix !== undefined ? suffix : null}
      </div>
      {footerNode !== null && footerNode !== undefined ? (
        <div className="ant-sender-footer">{footerNode}</div>
      ) : null}
    </div>
  );
});

export interface BubbleRoleConfig {
  placement?: "start" | "end";
  variant?: "filled" | "outlined" | "borderless";
  classNames?: { content?: string; [key: string]: string | undefined };
  className?: string;
  avatar?: ReactNode;
  [key: string]: unknown;
}

export interface BubbleItem {
  key?: string | number;
  role?: string;
  content?: ReactNode;
  placement?: "start" | "end";
  variant?: "filled" | "outlined" | "borderless";
  className?: string;
  classNames?: { content?: string; [key: string]: string | undefined };
  [key: string]: unknown;
}

export interface BubbleListProps {
  items?: BubbleItem[];
  role?: Record<string, BubbleRoleConfig>;
  className?: string;
  style?: CSSProperties;
  [key: string]: unknown;
}

function BubbleList({ items = [], role = {}, className, style }: BubbleListProps) {
  return (
    <div className={cn("ant-bubble-list flex flex-col gap-3", className)} style={style}>
      {items.map((item, index) => {
        const config = role[item.role ?? "ai"] ?? {};
        const placement = item.placement ?? config.placement ?? "start";
        const variant = item.variant ?? config.variant ?? "filled";
        return (
          <div
            key={item.key ?? index}
            className={cn(
              "ant-bubble flex",
              placement === "end" ? "ant-bubble-end justify-end" : "ant-bubble-start justify-start",
              config.className,
              item.className,
            )}
          >
            {config.avatar ? <div className="ant-bubble-avatar mr-2 shrink-0">{config.avatar}</div> : null}
            <div
              className={cn(
                "ant-bubble-content",
                variant === "filled"
                  ? "ant-bubble-content-filled rounded-card px-4 py-3"
                  : variant === "borderless"
                    ? "ant-bubble-content-borderless"
                    : "ant-bubble-content-outlined rounded-card border border-border px-4 py-3",
                config.classNames?.content,
                item.classNames?.content,
              )}
            >
              {item.content}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const Bubble = { List: BubbleList };
