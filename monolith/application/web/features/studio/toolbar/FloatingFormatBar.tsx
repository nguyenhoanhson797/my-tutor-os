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
/** The bar's widest case: six 40px phone controls, their gaps and the padding. */
const ESTIMATED_WIDTH = 280;

/**
 * The builder's only formatting surface: a compact bar that floats over the
 * text block being edited and disappears with it. It is not anchored to a row,
 * so the builder has no permanent toolbar, and every shortcut (Ctrl/Cmd+B, …)
 * keeps working without it.
 */
export function FloatingFormatBar() {
  const { t } = useTranslation();
  const { target, anchor, register } = useRichTextFormat();
  const [link, setLink] = useState<{ target: RichTextFormatTarget; url: string } | null>(null);
  const [, setTick] = useState(0);

  // The caret moves and the page scrolls without a React render; re-measure on
  // those events while the bar is up.
  useEffect(() => {
    if (!target) return;
    const bump = () => setTick(tick => tick + 1);
    document.addEventListener("selectionchange", bump);
    window.addEventListener("scroll", bump, true);
    window.addEventListener("resize", bump);
    return () => {
      document.removeEventListener("selectionchange", bump);
      window.removeEventListener("scroll", bump, true);
      window.removeEventListener("resize", bump);
    };
  }, [target]);

  const close = useCallback(() => register(null), [register]);

  // The bar outlives the editor's blur so its menus and link dialog stay
  // usable; it dismisses on Escape, on a pointer down outside the text surface,
  // and when keyboard focus lands somewhere that is neither the bar nor text.
  useEffect(() => {
    if (!target) return;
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
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [target, close]);

  if (!target || typeof document === "undefined") return null;

  const rect = anchor();
  const position = place(rect, typeof window === "undefined" ? 1024 : window.innerWidth);

  const moreItems: MenuProps["items"] = [
    { key: "underline", label: t("Underline") },
    { key: "strike", label: t("Strikethrough") },
    { type: "divider" },
    { key: "numbered", label: t("Numbered list") },
  ];

  const press = (event: React.MouseEvent) => event.preventDefault();

  const bar = (
    <div
      data-format-bar=""
      role="toolbar"
      aria-label={t("Text formatting")}
      style={position}
      className="fixed z-40 flex items-center gap-0.5 rounded-control border border-border bg-card p-1 shadow-raised"
    >
      <Tooltip label={t("Bold")}>
        <Button
          type="text"
          size="small"
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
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
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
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
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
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
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
          aria-label={t("Bullet list")}
          icon={<List className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={press}
          onClick={() => target.bulletList()}
        />
      </Tooltip>
      <Tooltip label={t("Inline code")}>
        <Button
          type="text"
          size="small"
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
          aria-label={t("Inline code")}
          icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={press}
          onClick={() => target.code()}
        />
      </Tooltip>
      <Dropdown
        menu={{
          items: moreItems,
          onClick: ({ key }) => {
            if (key === "underline") target.underline();
            else if (key === "strike") target.strike();
            else if (key === "numbered") target.numberedList();
          },
        }}
        trigger={["click"]}
      >
        <Button
          type="text"
          size="small"
          className="min-h-10 min-w-10 sm:min-h-6 sm:min-w-6"
          aria-label={t("More formatting")}
          icon={<MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={press}
        />
      </Dropdown>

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

/** Places the bar over the selection, or under it when the top is tight. */
function place(rect: DOMRect | null, viewportWidth: number): CSSProperties {
  if (!rect) {
    return { left: "50%", top: HEADER + GAP, transform: "translateX(-50%)" };
  }
  const center = rect.left + rect.width / 2;
  const half = EDGE + ESTIMATED_WIDTH / 2;
  const left = Math.min(Math.max(center, half), Math.max(half, viewportWidth - half));
  if (rect.top - GAP - HEADER >= 0) {
    return { left, top: rect.top - GAP, transform: "translate(-50%, -100%)" };
  }
  return { left, top: rect.bottom + GAP, transform: "translateX(-50%)" };
}
