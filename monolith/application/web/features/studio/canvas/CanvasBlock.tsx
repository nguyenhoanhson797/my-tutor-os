"use client";

import { memo, useMemo, useState } from "react";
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
import styles from "@/shared/blocks/blocks.module.css";
import { BlockView } from "@/shared/blocks/BlockView";
import type { AuthorBlock, BlockType, LearnerBlock } from "@/shared/contracts/platform";
import { BLOCK_LABELS, BLOCK_TYPES, duplicateBlock } from "../model";
import { useStudioActions } from "../StudioContext";
import { BLOCK_TILE_ICONS } from "../builder/blockVisuals";
import { BlockEditor } from "../editors/BlockEditor";
import { useRichTextFormat } from "../toolbar/format-context";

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
  insertAt?: (index: number, type: BlockType) => void;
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
    // dnd-kit's `listeners` already claim Space (pick up) and the arrow keys
    // (move) once the sensor is active; this handler adds the same keys for the
    // keyboard without a pointer, so Space, ArrowDown, Space reorders a block.
    <button
      type="button"
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={t("Drag block")}
      aria-pressed={grabbed}
      disabled={disabled}
      onKeyDown={event => {
        listeners?.onKeyDown?.(event);
        if (event.defaultPrevented) return;
        onKeyDown(event);
      }}
      onClick={event => event.stopPropagation()}
      className="flex size-avatar-sm cursor-grab items-center justify-center rounded-control text-ink-foreground/70 hover:bg-ink-foreground/10 hover:text-ink-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink-foreground active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

/**
 * A focused text editor raises its floating format bar over the card's top
 * edge, where the structural bar sits; this slot steps the bar aside until the
 * editor lets go. Block controls (a heading level) are different: their bar is
 * placed under the field, away from this slot, so the generic block actions
 * stay reachable while they are up (QA N2). Only the slot subscribes to the
 * format context, so focus and caret changes never re-render the block list.
 */
function BlockBarSlot({
  visible,
  children,
}: {
  visible: boolean;
  children: React.ReactNode;
}) {
  const { target } = useRichTextFormat();
  if (!visible || target !== null) return null;
  return <>{children}</>;
}

/**
 * The selected block's content, edited in place. It receives the block as a
 * prop and commits through the stable actions context, so the editing surface
 * never subscribes to the draft content: one keystroke replaces one block's
 * data and nothing else re-renders.
 */
function CanvasBlockEditor({ block }: { block: AuthorBlock }) {
  return (
    // Typing here must not re-run selection or start a drag: the editor owns its events.
    <div onClick={event => event.stopPropagation()} onFocus={event => event.stopPropagation()}>
      <BlockEditor block={block} />
    </div>
  );
}

function CanvasBlockView({
  block,
  lessonId,
  index,
  total,
  selected,
  insertAt,
}: CanvasBlockProps) {
  const { t } = useTranslation();
  const { dispatch, selectBlock, blocked } = useStudioActions();
  const [grabbed, setGrabbed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const showBar = selected || hovered;

  const move = (offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= total) return;
    dispatch([{ op: "move_block", id: block.id, lesson_id: lessonId, index: target }]);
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
      dispatch([{ op: "update_block", id: block.id, block: rest as typeof block }]);
      return;
    }
    dispatch([
      {
        op: "update_block",
        id: block.id,
        block: { ...block, presentation: { ...block.presentation, tone } },
      },
    ]);
  }

  return (
    <li
      data-canvas-block-card=""
      className={`group relative mx-auto w-full max-w-content-feature rounded-card border transition ${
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
      <BlockBarSlot visible={showBar && !blocked}>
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
          {insertAt ? (
            <Dropdown
              menu={{
                items: insertItems,
                onClick: ({ key }) => insertAt(index + 1, key as BlockType),
              }}
              placement="bottomRight"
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
            placement="bottomRight"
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
                dispatch([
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
                dispatch([{ op: "remove_block", id: block.id }]);
              }}
              className="flex size-avatar-sm items-center justify-center rounded-control text-ink-foreground/70 hover:bg-destructive hover:text-destructive-foreground disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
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
      </BlockBarSlot>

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

      {/* The action bar floats over the card's top edge; the content keeps its
          own padding so no empty band opens above an edited block (issue 585). */}
      <div className={`${styles.blocks} ${styles.canvas} px-1 py-1`} data-canvas-block="">
        {selected && !blocked ? (
          <CanvasBlockEditor block={block} />
        ) : (
          <CanvasLearnerView block={block} />
        )}
      </div>
    </li>
  );
}

/**
 * The read-only learner look, kept as its own component so a test can count how
 * many blocks repaint when one block changes.
 */
function CanvasLearnerView({ block }: { block: AuthorBlock }) {
  return <BlockView block={block as LearnerBlock} mode="canvas" />;
}

function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function blockEqual(a: AuthorBlock, b: AuthorBlock): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a) as (keyof AuthorBlock)[];
  const bKeys = Object.keys(b) as (keyof AuthorBlock)[];
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(key => key in b && sameJson(a[key], b[key]));
}

/**
 * The draft hands over a new block object for the edited block and keeps the
 * others by reference (the single-block fast path in `applyOps`). Reference
 * equality therefore settles a sibling in one comparison; the JSON fallback
 * covers the generic path, where the whole course is cloned. Either way the
 * check is far cheaper than one learner render, and it keeps every sibling out
 * of the keystroke path.
 */
export function canvasBlockPropsEqual(prev: CanvasBlockProps, next: CanvasBlockProps): boolean {
  return (
    prev.index === next.index &&
    prev.total === next.total &&
    prev.selected === next.selected &&
    prev.lessonId === next.lessonId &&
    prev.insertAt === next.insertAt &&
    blockEqual(prev.block, next.block)
  );
}

export const CanvasBlock = memo(CanvasBlockView, canvasBlockPropsEqual);
