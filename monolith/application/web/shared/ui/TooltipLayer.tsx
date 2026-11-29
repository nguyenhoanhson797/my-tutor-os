"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { shortcutKeys, type Shortcut } from "@/shared/ui/shortcuts";
import {
  placeTooltip,
  type TooltipPosition,
  type TooltipSide,
} from "./tooltip-position";

export default function TooltipLayer({
  anchorRef,
  id,
  label,
  description,
  content,
  shortcut,
  side,
  onMount,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  id: string;
  label: string;
  description?: string;
  content?: ReactNode;
  shortcut?: Shortcut;
  side: TooltipSide;
  onMount: () => void;
}) {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  useLayoutEffect(() => {
    onMount();
    const update = () => {
      if (!anchorRef.current || !tooltipRef.current) return;
      setPosition(
        placeTooltip(
          anchorRef.current.getBoundingClientRect(),
          tooltipRef.current.getBoundingClientRect(),
          side,
          window.innerWidth,
          window.innerHeight,
        ),
      );
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorRef, onMount, side]);

  return createPortal(
    <div
      ref={tooltipRef}
      id={id}
      role="tooltip"
      data-side={position?.side ?? side}
      style={
        position
          ? { left: position.left, top: position.top }
          : { left: 0, top: 0 }
      }
      className={`pointer-events-none fixed z-[1000] max-w-72 rounded-control bg-[var(--foreground)] px-2.5 py-1.5 text-left text-size-micro font-label leading-snug text-[var(--background)] shadow-lg [overflow-wrap:anywhere] ${position ? "opacity-100" : "opacity-0"}`}
    >
      {content !== undefined ? (
        <span className="block">{content}</span>
      ) : shortcut ? (
        <span className="flex items-center gap-2">
          <span>{label}</span>
          <kbd className="inline-flex items-center gap-0.5 font-sans text-size-micro font-normal tracking-wide opacity-60">
            {shortcutKeys(shortcut).map((key) => (
              <span key={key}>{key}</span>
            ))}
          </kbd>
        </span>
      ) : (
        <span className="block">{label}</span>
      )}
      {description ? (
        <span className="mt-0.5 block font-normal opacity-80">
          {description}
        </span>
      ) : null}
    </div>,
    document.body,
  );
}
