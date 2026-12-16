"use client";

import {
  cloneElement,
  forwardRef,
  isValidElement,
  type CSSProperties,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";

import { cn } from "../styles";
import { Skeleton as KitSkeleton } from "../Skeleton";
import { Drawer as KitDrawer } from "../Drawer";
import { Tooltip as KitTooltip } from "../Tooltip";

type Rest = Record<string, unknown>;

function domProps(rest: Rest) {
  return rest as HTMLAttributes<HTMLElement>;
}

export interface SpaceProps extends HTMLAttributes<HTMLDivElement> {
  size?: "small" | "middle" | "large" | number | string;
  direction?: "horizontal" | "vertical";
  vertical?: boolean;
  align?: "start" | "end" | "center" | "baseline";
  wrap?: boolean;
  split?: ReactNode;
}

export function Space({
  size = "small",
  direction,
  vertical = false,
  align,
  wrap = false,
  split,
  className,
  style,
  children,
  ...rest
}: SpaceProps) {
  const gap =
    typeof size === "number"
      ? size
      : size === "large"
        ? 24
        : size === "middle"
          ? 16
          : size === "small"
            ? 8
            : size;
  const isVertical = vertical || direction === "vertical";
  const items = Array.isArray(children) ? children.flat() : [children];
  const childrenWithSplit: ReactNode[] = [];
  items.forEach((child, index) => {
    if (child === null || child === undefined || child === false) return;
    childrenWithSplit.push(<span key={`i-${index}`} className="contents">{child}</span>);
    if (split && index < items.length - 1) {
      childrenWithSplit.push(<span key={`s-${index}`} className="contents">{split}</span>);
    }
  });
  const merged: CSSProperties = {
    display: "inline-flex",
    flexDirection: isVertical ? "column" : "row",
    alignItems:
      align === "start"
        ? "flex-start"
        : align === "end"
          ? "flex-end"
          : align === "baseline"
            ? "baseline"
            : "center",
    flexWrap: wrap ? "wrap" : undefined,
    gap: typeof gap === "number" ? `${gap}px` : gap,
    ...style,
  };
  return (
    <div className={cn("ant-space", className)} style={merged} {...domProps(rest)}>
      {childrenWithSplit}
    </div>
  );
}

export interface EmptyProps extends HTMLAttributes<HTMLDivElement> {
  image?: ReactNode;
  imageStyle?: CSSProperties;
  description?: ReactNode;
}

function EmptyBase({
  image: _image,
  imageStyle: _imageStyle,
  description,
  className,
  children,
  ...rest
}: EmptyProps) {
  return (
    <div
      className={cn(
        "ant-empty flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground",
        className,
      )}
      {...domProps(rest)}
    >
      <div className="ant-empty-image" aria-hidden="true">
        <svg width="48" height="32" viewBox="0 0 48 32" fill="none">
          <rect x="1" y="1" width="46" height="30" rx="4" stroke="currentColor" strokeOpacity="0.25" />
          <path d="M12 22h24" stroke="currentColor" strokeOpacity="0.25" strokeLinecap="round" />
        </svg>
      </div>
      {description !== null && description !== undefined && description !== false ? (
        <div className="ant-empty-description">{description}</div>
      ) : null}
      {children}
    </div>
  );
}

export const Empty = Object.assign(EmptyBase, {
  PRESENTED_IMAGE_SIMPLE: "presented-image-simple",
  PRESENTED_IMAGE_DEFAULT: "presented-image-default",
});

export interface SkeletonProps extends Omit<HTMLAttributes<HTMLDivElement>, "title" | "children"> {
  active?: boolean;
  loading?: boolean;
  title?: boolean | { width?: number | string };
  paragraph?: boolean | { rows?: number; width?: number | string | (number | string)[] };
  avatar?: boolean | { size?: number | string; shape?: "circle" | "square" };
  round?: boolean;
  children?: ReactNode;
}

export function Skeleton({
  active,
  loading = true,
  title,
  paragraph,
  avatar,
  round,
  className,
  children,
  ...rest
}: SkeletonProps) {
  if (!loading) return <>{children}</>;
  const rows =
    typeof paragraph === "object" && paragraph !== null && typeof paragraph.rows === "number"
      ? paragraph.rows
      : paragraph === false
        ? 0
        : 3;
  const showTitle = title !== false && title !== undefined;
  const showAvatar = Boolean(avatar);
  return (
    <div
      aria-hidden="true"
      className={cn(
        "ant-skeleton flex w-full flex-col gap-2",
        active && "animate-pulse",
        className,
      )}
      {...domProps(rest)}
    >
      {showAvatar ? (
        <div className="h-10 w-10 rounded-full bg-muted" />
      ) : null}
      {showTitle ? <div className="h-5 w-2/5 rounded-control bg-muted" /> : null}
      {Array.from({ length: Math.max(0, Math.min(rows, 12)) }, (_, index) => (
        <div
          key={index}
          className={cn("h-3.5 bg-muted", round ? "rounded-full" : "rounded-control")}
          style={{ width: `${Math.max(45, 100 - (index % 3) * 14)}%` }}
        />
      ))}
    </div>
  );
}

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  title?: ReactNode;
  extra?: ReactNode;
  actions?: ReactNode[];
  bordered?: boolean;
  hoverable?: boolean;
  loading?: boolean;
  size?: "default" | "small";
  variant?: "outlined" | "borderless";
  styles?: { body?: CSSProperties; header?: CSSProperties; [key: string]: CSSProperties | undefined };
  bodyStyle?: CSSProperties;
  headStyle?: CSSProperties;
  cover?: ReactNode;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  {
    title,
    extra,
    actions,
    bordered: _bordered,
    hoverable,
    loading,
    size,
    variant: _variant,
    styles,
    bodyStyle,
    headStyle,
    cover,
    className,
    style,
    children,
    ...rest
  },
  ref,
) {
  const body = { ...bodyStyle, ...(styles?.body ?? {}) };
  const header = { ...headStyle, ...(styles?.header ?? {}) };
  return (
    <div
      ref={ref}
      className={cn(
        "ant-card rounded-card border border-border-panel bg-card shadow-card",
        hoverable && "transition-shadow hover:shadow-raised",
        className,
      )}
      style={style}
      {...domProps(rest)}
    >
      {cover}
      {title !== undefined || extra !== undefined ? (
        <div
          className={cn(
            "ant-card-head flex items-center justify-between gap-3 border-b border-border-panel px-4",
            size === "small" ? "py-2" : "py-3",
          )}
          style={header}
        >
          <div className="min-w-0 font-strong text-foreground">{title}</div>
          {extra ? <div className="shrink-0">{extra}</div> : null}
        </div>
      ) : null}
      <div
        className={cn("ant-card-body", size === "small" ? "p-3" : "p-4")}
        style={Object.keys(body).length ? body : undefined}
      >
        {loading ? <KitSkeleton className="h-16 w-full" /> : children}
      </div>
      {actions?.length ? (
        <div className="ant-card-actions flex items-center justify-end gap-2 border-t border-border-panel px-4 py-2">
          {actions.map((action, index) => (
            <span key={index} className="contents">{action}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
});

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  size?: number | "small" | "default" | "large" | { xs?: number; sm?: number; md?: number; lg?: number; xl?: number };
  shape?: "circle" | "square";
  src?: ReactNode;
  icon?: ReactNode;
  alt?: string;
  draggable?: boolean;
  crossOrigin?: "" | "anonymous" | "use-credentials";
}

export function Avatar({
  size = "default",
  shape = "circle",
  src,
  icon,
  alt,
  className,
  style,
  children,
  ...rest
}: AvatarProps) {
  const pixels =
    typeof size === "number"
      ? size
      : size === "small"
        ? 24
        : size === "large"
          ? 40
          : typeof size === "object"
            ? size.md ?? size.lg ?? 32
            : 32;
  return (
    <span
      className={cn(
        "ant-avatar inline-flex shrink-0 items-center justify-center overflow-hidden bg-muted align-middle text-sm text-muted-foreground",
        shape === "circle" ? "rounded-full" : "rounded-control",
        className,
      )}
      style={{ width: pixels, height: pixels, ...style }}
      {...domProps(rest)}
    >
      {src ? (
        alt ? <img src={String(src)} alt={alt} className="h-full w-full object-cover" /> : src
      ) : icon ? (
        icon
      ) : (
        children
      )}
    </span>
  );
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  count?: ReactNode;
  dot?: boolean;
  status?: "success" | "processing" | "default" | "error" | "warning";
  text?: ReactNode;
  overflowCount?: number;
  showZero?: boolean;
  color?: string;
  size?: "default" | "small";
  offset?: [number, number];
  title?: string;
}

const STATUS_COLOR: Record<string, string> = {
  success: "var(--color-success)",
  processing: "var(--color-brand)",
  error: "var(--color-danger)",
  warning: "var(--color-warning)",
  default: "var(--color-text-subtle)",
};

export function Badge({
  count,
  dot,
  status,
  text,
  overflowCount = 99,
  showZero = false,
  color,
  size: _size,
  offset: _offset,
  title,
  className,
  children,
  ...rest
}: BadgeProps) {
  const hasCount = count !== null && count !== undefined && count !== 0;
  const display =
    typeof count === "number" && count > overflowCount ? `${overflowCount}+` : count;
  const indicator = dot || hasCount ? (
    <sup
      className={cn(
        "ant-badge-count inline-flex items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-strong leading-none text-destructive-foreground",
        dot && "h-2 w-2 p-0",
      )}
      style={{
        backgroundColor: color ?? (status ? STATUS_COLOR[status] : undefined),
        display: count === 0 && !showZero && !dot ? "none" : undefined,
      }}
      title={title}
    >
      {dot ? null : display}
    </sup>
  ) : status ? (
    <span
      className="ant-badge-status-dot inline-block h-2 w-2 rounded-full"
      style={{ backgroundColor: color ?? STATUS_COLOR[status] }}
    />
  ) : null;
  if (!children && (text !== undefined || status || color)) {
    return (
      <span className={cn("ant-badge ant-badge-status inline-flex items-center gap-1.5", className)}>
        {indicator}
        {text !== undefined ? <span className="ant-badge-status-text">{text}</span> : null}
      </span>
    );
  }
  return (
    <span className={cn("ant-badge relative inline-flex", className)}>
      {children}
      {indicator ? (
        <span className="pointer-events-none absolute -right-1.5 -top-1.5 flex">{indicator}</span>
      ) : null}
    </span>
  );
}

export interface TooltipProps {
  title?: ReactNode;
  placement?: string;
  color?: string;
  children?: ReactElement<{ "aria-describedby"?: string }> | ReactNode;
  trigger?: string | string[];
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function Tooltip({
  title,
  placement = "top",
  color: _color,
  children,
  trigger: triggerProp,
  open: _open,
  defaultOpen: _defaultOpen,
  onOpenChange: _onOpenChange,
  className,
}: TooltipProps) {
  if (!isValidElement(children)) return <>{children}</>;
  // antd's Tooltip defaults to hover only; keyboard focus opens it only when
  // the caller explicitly asks for the "focus" trigger.
  const triggers = Array.isArray(triggerProp)
    ? triggerProp
    : triggerProp
      ? [triggerProp]
      : ["hover"];
  const focusTrigger = triggers.includes("focus");
  const text =
    typeof title === "string"
      ? title
      : title === null || title === undefined
        ? ""
        : String(title);
  if (!text) return children;
  const side =
    placement.startsWith("top")
      ? "top"
      : placement.startsWith("right")
        ? "right"
        : placement.startsWith("left")
          ? "left"
          : "bottom";
  return (
    <KitTooltip
      label={text}
      side={side}
      focusTrigger={focusTrigger}
      {...(className ? { className: String(className) } : {})}
    >
      {cloneElement(children as ReactElement<{ "aria-describedby"?: string }>)}
    </KitTooltip>
  );
}

export interface DrawerProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  open?: boolean;
  visible?: boolean;
  title?: ReactNode;
  onClose?: () => void;
  placement?: "start" | "end" | "top" | "bottom" | "left" | "right";
  size?: number | string;
  width?: number | string;
  height?: number | string;
  destroyOnHidden?: boolean;
  destroyOnClose?: boolean;
  mask?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  footer?: ReactNode;
  extra?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Drawer({
  open,
  visible,
  title,
  onClose,
  placement = "end",
  className,
  children,
  ..._rest
}: DrawerProps) {
  const isOpen = open ?? visible ?? false;
  const side = placement === "start" || placement === "left" ? "start" : "end";
  return (
    <KitDrawer
      open={isOpen}
      onClose={() => onClose?.()}
      title={title ?? ""}
      placement={side}
      className={className}
    >
      {children}
    </KitDrawer>
  );
}
