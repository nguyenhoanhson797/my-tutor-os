"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button, Dropdown, Input, Modal, type MenuProps } from "@/shared/ui/antd";
import { Tooltip } from "@/shared/ui";
import {
  Bold,
  Code2,
  Italic,
  Link2,
  List,
  ListOrdered,
  MoreHorizontal,
  Strikethrough,
  Underline,
} from "lucide-react";
import { useRichTextFormat, type RichTextFormatTarget } from "./format-context";

/** Room kept between the bar and the viewport edges. */
const EDGE = 12;
/** Above this line there is not enough room for the bar over the selection. */
const HEADER = 56;
const GAP = 8;
/** The bar's widest case: seven 40px phone controls, their gaps and the padding. */
const ESTIMATED_WIDTH = 320;
/** One row of controls plus the padding: the height the bottom test reserves. */
const BAR_HEIGHT = 40;

/**
 * The builder's only formatting surface: a compact bar that floats over the
 * text block being edited and disappears with it. It is not anchored to a row,
 * so the builder has no permanent toolbar, and every shortcut (Ctrl/Cmd+B, …)
 * keeps working without it.
 *
 * It is block-aware through the registration: an editor may add controls for
 * its own block (heading levels, list types) beside the text actions, and each
 * control lives here instead of inside the block (issue 593).
 */
export function FloatingFormatBar() {
  const { t } = useTranslation();
  const { target, controls, anchor, register } = useRichTextFormat();
  const [link, setLink] = useState<{ target: RichTextFormatTarget; url: string } | null>(null);
  const [, setTick] = useState(0);

  // The caret moves and the page scrolls without a React render; re-measure on
  // those events while the bar is up.
  useEffect(() => {
    if (!target && controls.length === 0) return;
    const bump = () => setTick(tick => tick + 1);
    document.addEventListener("selectionchange", bump);
    window.addEventListener("scroll", bump, true);
    window.addEventListener("resize", bump);
    return () => {
      document.removeEventListener("selectionchange", bump);
      window.removeEventListener("scroll", bump, true);
      window.removeEventListener("resize", bump);
    };
  }, [target, controls.length]);

  const close = useCallback(() => register(null), [register]);

  // The bar outlives the editor's blur so its menus and link dialog stay
  // usable; it dismisses on Escape, on a pointer down outside the text surface,
  // and when keyboard focus lands somewhere that is neither the bar nor text.
  useEffect(() => {
    if (!target && controls.length === 0) return;
    const keep = "[data-format-bar], .ant-dropdown, .ant-modal, .ant-select-dropdown";
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Element | null;
      if (node?.closest(keep) || node?.closest("[contenteditable='true']")) return;
      close();
    };
    const onFocusIn = (event: FocusEvent) => {
      const node = event.target as Element | null;
      if (node?.closest(keep) || node?.closest("[contenteditable='true']")) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // An open menu or the link dialog gets the first Escape.
      if (document.querySelector(".ant-dropdown-content, .ant-modal")) return;
      close();
      // The canvas also listens for Escape; one press dismisses the bar only.
      event.preventDefault();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [target, controls.length, close]);

  if ((!target && controls.length === 0) || typeof document === "undefined") return null;

  const rect = anchor();
  const viewport =
    typeof window === "undefined"
      ? { width: 1024, height: 768 }
      : { width: window.innerWidth, height: window.innerHeight };
  // Block controls (no text target) open under the field: the card's action bar
  // owns the space above it and stays reachable while they are up (QA N2).
  const position = place(rect, viewport, target === null);

  const moreItems: MenuProps["items"] = [
    { key: "underline", label: t("Underline") },
    { key: "strike", label: t("Strikethrough") },
  ];

  const press = (event: React.MouseEvent) => event.preventDefault();
  const controlClass = "min-h-10 min-w-10 sm:min-h-6 sm:min-w-6";
  // A block control that picks one value (the heading level) shows its state.
  const toggleClass = `${controlClass} aria-pressed:bg-muted aria-pressed:text-foreground`;

  const bar = (
    <div
      data-format-bar=""
      role="toolbar"
      aria-label={t("Text formatting")}
      style={position}
      className="fixed z-40 flex items-center gap-0.5 rounded-control border border-border bg-card p-1 shadow-raised"
    >
      {target ? (
        <>
          <Tooltip label={t("Bold")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Bold")}
              icon={<Bold className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => target.bold()}
            />
          </Tooltip>
          <Tooltip label={t("Italic")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Italic")}
              icon={<Italic className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => target.italic()}
            />
          </Tooltip>
          <Tooltip label={t("Link")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Link")}
              icon={<Link2 className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => setLink({ target, url: "" })}
            />
          </Tooltip>
          <Tooltip label={t("Bullet list")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Bullet list")}
              icon={<List className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => target.bulletList()}
            />
          </Tooltip>
          <Tooltip label={t("Numbered list")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Numbered list")}
              icon={<ListOrdered className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => target.numberedList()}
            />
          </Tooltip>
          <Tooltip label={t("Inline code")}>
            <Button
              type="text"
              size="small"
              className={controlClass}
              aria-label={t("Inline code")}
              icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={press}
              onClick={() => target.code()}
            />
          </Tooltip>
        </>
      ) : null}

      {target && controls.length > 0 ? (
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
      ) : null}

      {controls.map(control => (
        <Tooltip key={control.id} label={control.label}>
          <Button
            type="text"
            size="small"
            className={toggleClass}
            aria-label={control.label}
            aria-pressed={control.active}
            onMouseDown={press}
            onClick={control.run}
          >
            {control.text ?? control.label}
          </Button>
        </Tooltip>
      ))}

      {target ? (
        <Dropdown
          menu={{
            items: moreItems,
            onClick: ({ key }) => {
              if (key === "underline") target.underline();
              else if (key === "strike") target.strike();
            },
          }}
          placement="bottomRight"
          trigger={["click"]}
        >
          <Button
            type="text"
            size="small"
            className={controlClass}
            aria-label={t("More formatting")}
            icon={<MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
            onMouseDown={press}
          />
        </Dropdown>
      ) : null}

      <Modal
        open={link !== null}
        title={t("Add a link")}
        onCancel={() => setLink(null)}
        okText={t("Apply link")}
        okButtonProps={{ disabled: !link?.url.trim() }}
        onOk={() => {
          if (!link) return;
          link.target.link(link.url.trim());
          setLink(null);
        }}
      >
        <Input
          aria-label={t("Link URL")}
          value={link?.url ?? ""}
          onChange={event =>
            setLink(current => (current ? { ...current, url: event.target.value } : current))
          }
          placeholder={t("https://")}
        />
      </Modal>
    </div>
  );

  return createPortal(bar, document.body);
}

/**
 * Places the bar over the selection, or under it when the top is tight. Block
 * controls ask for `below` so they never cover the card's action bar, and flip
 * back above when the bottom of the viewport is closer than the bar's height.
 */
export function place(
  rect: DOMRect | null,
  viewport: { width: number; height: number },
  below = false,
): CSSProperties {
  if (!rect) {
    return { left: "50%", top: HEADER + GAP, transform: "translateX(-50%)" };
  }
  const center = rect.left + rect.width / 2;
  const half = EDGE + ESTIMATED_WIDTH / 2;
  const left = Math.min(Math.max(center, half), Math.max(half, viewport.width - half));
  const fitsBelow = rect.bottom + GAP + BAR_HEIGHT <= viewport.height;
  if (below && fitsBelow) {
    return { left, top: rect.bottom + GAP, transform: "translateX(-50%)" };
  }
  if (rect.top - GAP - HEADER >= 0) {
    return { left, top: rect.top - GAP, transform: "translate(-50%, -100%)" };
  }
  return { left, top: rect.bottom + GAP, transform: "translateX(-50%)" };
}
