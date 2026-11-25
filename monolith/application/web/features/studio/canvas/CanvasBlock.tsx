"use client";

import { useMemo, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { Dropdown, Tooltip, type MenuProps } from "@/shared/ui/antd";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  MoreHorizontal,
  Palette,
  Plus,
  Trash2,
} from "lucide-react";
import { BlockView } from "@/shared/blocks/BlockView";
import styles from "@/shared/blocks/blocks.module.css";
import type { AuthorBlock, BlockType, LearnerBlock } from "@/shared/contracts/platform";
import { BLOCK_LABELS, BLOCK_TYPES, duplicateBlock } from "../model";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";
import { BLOCK_TILE_ICONS } from "../builder/blockVisuals";
import { RichTextBlockEditor } from "../editors/BlockEditor";
import { useRichTextFormat } from "../toolbar/format-context";
import { blockWidthClass } from "./blockWidth";

const TONES = [
  { key: "default", label: "Default" },
  { key: "neutral", label: "Neutral" },
  { key: "muted", label: "Muted" },
  { key: "accent", label: "Accent" },
] as const;

export interface CanvasBlockProps {
  block: AuthorBlock;
  lessonId: string;
  index: number;
  total: number;
  selected: boolean;
  /** Insert a block right after this one, from the in-card action bar. */
  onInsertAfter?: (type: BlockType) => void;
}

function BlockDragHandle({
  blockId,
  lessonId,
  index,
  grabbed,
  onKeyDown,
  disabled,
}: {
  blockId: string;
  lessonId: string;
  index: number;
  grabbed: boolean;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: blockId,
    data: { kind: "block", lessonId, index },
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={t("Drag block")}
      aria-pressed={grabbed}
      disabled={disabled}
      onKeyDown={onKeyDown}
      onClick={event => event.stopPropagation()}
      className="flex size-avatar-sm cursor-grab items-center justify-center rounded-control text-ink-foreground/70 hover:bg-ink-foreground/10 hover:text-ink-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink-foreground active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

/**
 * One block on the builder canvas. The card renders the learner view; a dark
 * floating bar carries move / add / style / duplicate / delete. The selected
 * rich_text block edits inline — one editing surface per block — while every
 * other block keeps the cheap read-only view, so a 150-block lesson stays fast.
 */
export function CanvasBlock({
  block,
  lessonId,
  index,
  total,
  selected,
  onInsertAfter,
}: CanvasBlockProps) {
  const { t } = useTranslation();
  const { draft, selectBlock } = useStudio();
  const { target: formatTarget } = useRichTextFormat();
  const blocked = draftBlocked(draft.status);
  const [grabbed, setGrabbed] = useState(false);
  const [hovered, setHovered] = useState(false);
  // A focused text editor raises its floating format bar over the card's top
  // edge, where this bar sits; the structural actions step aside until the
  // editor lets go, so the two bars never overlap (and the text stays visible).
  const showBar = (selected || hovered) && !blocked && formatTarget === null;

  const move = (offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= total) return;
    draft.dispatch([{ op: "move_block", id: block.id, lesson_id: lessonId, index: target }]);
  };

  function onHandleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setGrabbed(value => !value);
      return;
    }
    if (!grabbed) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "Escape") {
      setGrabbed(false);
    }
  }

  // Menu contents are only built when the action bar is visible: a large lesson
  // renders hundreds of cards, and mapping the block list per card is the
  // difference between a fast mount and a slow one.
  const insertItems = useMemo<MenuProps["items"]>(
    () =>
      showBar
        ? BLOCK_TYPES.map(type => ({
            key: type,
            label: t(BLOCK_LABELS[type]),
            icon: <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">{BLOCK_TILE_ICONS[type]}</span>,
          }))
        : [],
    [showBar, t],
  );

  const styleItems = useMemo<MenuProps["items"]>(
    () =>
      showBar
        ? TONES.map(item => ({
            key: item.key,
            label: t(item.label),
          }))
        : [],
    [showBar, t],
  );

  function setTone(tone: string) {
    if (tone === "default") {
      // Drop the key rather than writing `presentation: undefined`; the draft
      // parser rejects a present-but-empty presentation envelope.
      const { presentation: _dropped, ...rest } = block;
      draft.dispatch([{ op: "update_block", id: block.id, block: rest as typeof block }]);
      return;
    }
    draft.dispatch([
      {
        op: "update_block",
        id: block.id,
        block: { ...block, presentation: { ...block.presentation, tone } },
      },
    ]);
  }

  return (
    <li
      className={`group relative mx-auto w-full ${blockWidthClass(block.type)} rounded-card border transition ${
        selected
          ? "border-brand-text/75 bg-card ring-1 ring-primary/10"
          : "border-transparent hover:border-border hover:bg-card/60"
      }`}
      tabIndex={0}
      onClick={() => selectBlock(block.id)}
      onFocus={() => selectBlock(block.id)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-label={t("Canvas block {{index}}", { index: index + 1 })}
    >
      {showBar ? (
        <div
          className="absolute -top-4 right-3 z-20 flex items-center gap-0.5 rounded-control bg-ink px-1 py-1 text-ink-foreground shadow-raised"
          onClick={event => event.stopPropagation()}
        >
          <Tooltip title={t("Drag to reorder")} color="var(--color-ink)">
            <span>
              <BlockDragHandle
                blockId={block.id}
                lessonId={lessonId}
                index={index}
                grabbed={grabbed}
                onKeyDown={onHandleKeyDown}
                disabled={blocked}
              />
            </span>
          </Tooltip>
          {onInsertAfter ? (
            <Dropdown
              menu={{
                items: insertItems,
                onClick: ({ key }) => onInsertAfter(key as BlockType),
              }}
              trigger={["click"]}
            >
              <button
                type="button"
                aria-label={t("Add block after")}
                className="flex h-7 items-center gap-1 rounded-control px-2 text-xs font-strong text-ink-foreground/90 hover:bg-ink-foreground/10"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t("Add block")}
              </button>
            </Dropdown>
          ) : null}
          <Dropdown
            menu={{ items: styleItems, onClick: ({ key }) => setTone(key) }}
            trigger={["click"]}
          >
            <button
              type="button"
              aria-label={t("Block style")}
              className="flex h-7 items-center gap-1 rounded-control px-2 text-xs font-strong text-ink-foreground/90 hover:bg-ink-foreground/10"
            >
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
              {t("Style")}
            </button>
          </Dropdown>
          <span className="mx-0.5 h-5 w-px bg-ink-foreground/15" aria-hidden="true" />
          <Tooltip title={t("Duplicate")} color="var(--color-ink)">
            <button
              type="button"
              aria-label={t("Duplicate block")}
              disabled={blocked}
              onClick={event => {
                event.stopPropagation();
                draft.dispatch([
                  {
                    op: "add_block",
                    lesson_id: lessonId,
                    block: duplicateBlock(block),
                    index: index + 1,
                  },
                ]);
              }}
              className="flex size-avatar-sm items-center justify-center rounded-control text-ink-foreground/70 hover:bg-ink-foreground/10 hover:text-ink-foreground disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip title={t("Delete")} color="var(--color-ink)">
            <button
              type="button"
              aria-label={t("Delete block")}
              disabled={blocked}
              onClick={event => {
                event.stopPropagation();
                draft.dispatch([{ op: "remove_block", id: block.id }]);
              }}
              className="flex size-avatar-sm items-center justify-center rounded-control text-ink-foreground/70 hover:bg-destructive hover:text-destructive-foreground disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                {
                  key: "up",
                  label: t("Move up"),
                  icon: <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />,
                  disabled: index === 0,
                },
                {
                  key: "down",
                  label: t("Move down"),
                  icon: <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />,
                  disabled: index === total - 1,
                },
              ],
              onClick: ({ key }) => move(key === "up" ? -1 : 1),
            }}
          >
            <button
              type="button"
              aria-label={t("More block actions")}
              className="flex size-avatar-sm items-center justify-center rounded-control text-ink-foreground/70 hover:bg-ink-foreground/10 hover:text-ink-foreground"
            >
              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Dropdown>
        </div>
      ) : null}

      {selected ? (
        <>
          <span
            aria-hidden="true"
            className="absolute -left-handle top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 border-surface bg-primary"
          />
          <span
            aria-hidden="true"
            className="absolute -right-handle top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 border-surface bg-primary"
          />
        </>
      ) : null}

      <div className={`${styles.blocks} ${styles.canvas} px-1 py-1`} data-canvas-block="">
        {selected && block.type === "rich_text" && !blocked ? (
          // Typing here must not re-run selection or start a drag: the editor owns its events.
          <div
            onClick={event => event.stopPropagation()}
            onFocus={event => event.stopPropagation()}
          >
            <RichTextBlockEditor block={block} />
          </div>
        ) : (
          <BlockView block={block as LearnerBlock} mode="canvas" />
        )}
      </div>
    </li>
  );
}
