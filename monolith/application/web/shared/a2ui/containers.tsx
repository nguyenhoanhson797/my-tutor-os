"use client";

import {
  useEffect,
  useRef,
  useState,
  type AriaRole,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

import { Card, Dialog, Tooltip, cn } from "@/shared/ui";

import { fire, type EventHandler } from "./event";
import {
  CARD_PADDING,
  boxClass,
  boxStyle,
  radiusClass,
  type A2UIBoxProps,
} from "./props";
import { plainText } from "./text";
import type {
  CardProps as A2UICardProps,
  ModalProps as A2UIModalProps,
  TooltipProps as A2UITooltipProps,
} from "./types";

/** Fires a container's `onVisible` once, the first time it scrolls into view. */
function useOnVisible(ref: RefObject<HTMLDivElement | null>, onVisible: EventHandler): void {
  const fired = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || !onVisible || fired.current) return;
    if (typeof IntersectionObserver === "undefined") {
      fired.current = true;
      fire(onVisible);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (fired.current || !entries.some(entry => entry.isIntersecting)) return;
      fired.current = true;
      observer.disconnect();
      fire(onVisible);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [onVisible, ref]);
}

const CARD_VARIANT: Record<string, string | undefined> = {
  default: undefined,
  outline: "bg-transparent",
  section: "bg-muted shadow-none",
  soft: "bg-brand-soft shadow-none",
  elevated: "shadow-raised",
  transparent: "border-transparent bg-transparent shadow-none",
};

export function A2UICard(props: A2UICardProps) {
  const {
    children,
    child,
    variant = "default",
    onVisible,
    align,
    justify,
    wrap,
    gap,
    rowGap,
    columnGap,
    padding,
    background,
    border,
    borderColor,
    radius,
    width,
    height,
    minWidth,
    maxWidth,
    minHeight,
    maxHeight,
    flex,
    weight,
    aspectRatio,
    scrollable,
    clip,
    shadow, // design-allow-raw: the A2UI catalog names this prop, not a Tailwind class
    inline,
    role,
    flush,
    minSize,
    maxSize,
    disableAutoSpacing,
    shadowStyle,
    size = "md",
  } = props;
  const ref = useRef<HTMLDivElement>(null);
  useOnVisible(ref, onVisible as EventHandler);
  const box: A2UIBoxProps = {
    align,
    justify,
    wrap,
    gap,
    rowGap,
    columnGap,
    padding: flush ? 0 : (padding ?? CARD_PADDING[size]),
    width,
    height,
    minWidth,
    maxWidth,
    minHeight,
    maxHeight,
    flex,
    weight,
    aspectRatio,
    radius,
    background,
    border,
    borderColor,
    shadow, // design-allow-raw: the A2UI catalog names this prop, not a Tailwind class
    shadowStyle,
    scrollable,
    clip,
    inline,
    flush,
    minSize,
    maxSize,
    disableAutoSpacing,
  };
  return (
    <Card
      ref={ref}
      role={role as AriaRole | undefined}
      className={cn(CARD_VARIANT[variant], boxClass(box), radiusClass(radius), inline && "align-middle")}
      style={boxStyle(box)}
    >
      {child}
      {children}
    </Card>
  );
}

const MODAL_CONTROL = "button, a, input, select, textarea";

/**
 * The catalog's Modal has no trigger primitive: it renders one. If the surface
 * put a control there, that control keeps its own behaviour and merely opens
 * the dialog; otherwise the wrapper becomes the button.
 */
function ModalTrigger({
  trigger,
  open,
  onOpen,
  weight,
}: {
  trigger: ReactNode;
  open: boolean;
  onOpen: () => void;
  weight: number | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    setPlain(node.querySelector(MODAL_CONTROL) === null);
  }, []);
  return (
    <div
      ref={ref}
      role={plain ? "button" : undefined}
      tabIndex={plain ? 0 : undefined}
      aria-haspopup={plain ? "dialog" : undefined}
      aria-expanded={plain ? open : undefined}
      className={cn("inline-flex", plain && "cursor-pointer")}
      style={{ flexGrow: weight }}
      onClickCapture={event => {
        const control = (event.target as HTMLElement | null)?.closest(MODAL_CONTROL);
        if (control && (control as HTMLButtonElement).disabled) return;
        onOpen();
      }}
      onKeyDown={event => {
        if (!plain) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      {trigger}
    </div>
  );
}

const dialogSize = (maxWidth: number | string | undefined) => {
  const width = typeof maxWidth === "number" ? maxWidth : 480;
  if (width <= 384) return "sm" as const;
  if (width <= 512) return "md" as const;
  if (width <= 768) return "lg" as const;
  return "xl" as const;
};

export function A2UIModal(props: A2UIModalProps) {
  const {
    trigger,
    content,
    title,
    open: controlledOpen,
    maxWidth,
    weight,
    setOpen: setCatalogOpen,
  } = props;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    setCatalogOpen?.(next);
  };
  return (
    <>
      <ModalTrigger trigger={trigger} open={open} onOpen={() => setOpen(true)} weight={weight} />
      <Dialog open={open} title={title ?? ""} size={dialogSize(maxWidth)} onClose={() => setOpen(false)}>
        {content}
      </Dialog>
    </>
  );
}

/**
 * The kit tooltip labels its trigger with a string, so `content` is flattened
 * for the accessible name; the original node is drawn in the bubble.
 */
export function A2UITooltip(props: A2UITooltipProps) {
  const { trigger, content } = props;
  if (!trigger || typeof trigger !== "object") return <>{trigger}</>;
  return (
    <Tooltip label={plainText(content)} content={content}>
      {trigger as ReactElement<{ "aria-describedby"?: string }>}
    </Tooltip>
  );
}
