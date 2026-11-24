"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dropdown, Input, Modal, Tooltip, type MenuProps } from "@/shared/ui/antd";
import {
  Bold,
  Code2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  MoreHorizontal,
  Plus,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  Video,
} from "lucide-react";
import type { BlockType } from "@/shared/contracts/platform";
import { BLOCK_LABELS, createBlock, createVideoBlock } from "../model";
import { useStudio } from "../StudioContext";
import { useRichTextFormat } from "./format-context";
import { draftBlocked } from "../draftStatus";

const INSERT_ORDER: BlockType[] = [
  "rich_text",
  "image",
  "quiz.single_choice",
  "flashcards",
  "callout",
  "heading",
  "video",
  "code",
  "diagram",
  "file_embed",
  "reflection",
  "quiz.multiple_choice",
  "quiz.true_false",
  "quiz.fill_blank",
];

/**
 * The editor toolbar. In the builder it is one row that never wraps: the common
 * actions stay in view and the rest (undo, redo, strikethrough, inline code) sit in
 * the More menu. The rich-text inline variant (`formatOnly`) keeps its own layout.
 */
export function BlockToolbar({ formatOnly = false }: { formatOnly?: boolean }) {
  const { t } = useTranslation();
  const { draft, selectedLesson, selectedBlock } = useStudio();
  const { target } = useRichTextFormat();
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoIndex, setVideoIndex] = useState(0);
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const blocked = draftBlocked(draft.status) || !selectedLesson;

  const insertAt = selectedBlock
    ? selectedBlock.lesson.blocks.findIndex(item => item.id === selectedBlock.block.id) + 1
    : selectedLesson?.lesson.blocks.length ?? 0;

  function addBlock(type: BlockType) {
    if (!selectedLesson) return;
    if (type === "video") {
      setVideoIndex(insertAt);
      setVideoTitle("");
      setVideoUrl("");
      setVideoOpen(true);
      return;
    }
    draft.dispatch([
      {
        op: "add_block",
        lesson_id: selectedLesson.lesson.id,
        block: createBlock(type),
        index: insertAt,
      },
    ]);
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
      const element = event.target as HTMLElement | null;
      if (
        element?.tagName === "INPUT" ||
        element?.tagName === "TEXTAREA" ||
        element?.isContentEditable
      ) {
        return;
      }
      if (draftBlocked(draft.status)) return;
      event.preventDefault();
      if (event.shiftKey) {
        if (draft.canRedo) draft.redo();
      } else if (draft.canUndo) {
        draft.undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [draft]);

  const menuItems: MenuProps["items"] = INSERT_ORDER.map(type => ({
    key: type,
    label: t(BLOCK_LABELS[type]),
  }));

  const moreItems: MenuProps["items"] = [
    { key: "strike", label: t("Strikethrough"), disabled: !target },
    { key: "code", label: t("Inline code"), disabled: !target },
  ];

  function runMore(key: string) {
    if (key === "strike") target?.strike();
    else if (key === "code") target?.code();
  }

  return (
    <div
      role="toolbar"
      aria-label={t("Block toolbar")}
      className={
        formatOnly
          ? "flex flex-wrap items-center gap-0.5 rounded-control border border-border bg-surface-subtle p-0.5"
          : "flex flex-nowrap items-center gap-0.5 overflow-x-auto p-0.5"
      }
    >
      {formatOnly ? null : (
        <>
          <Dropdown
            menu={{ items: menuItems, onClick: ({ key }) => addBlock(key as BlockType) }}
            trigger={["click"]}
            disabled={blocked}
          >
            <Button type="text" disabled={blocked} icon={<Plus className="h-4 w-4" aria-hidden="true" />}>
              {t("Add block")}
            </Button>
          </Dropdown>
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
        </>
      )}
      {formatOnly ? null : (
        <>
          <Tooltip title={t("Undo")}>
            <Button
              type="text"
              aria-label={t("Undo")}
              disabled={blocked || !draft.canUndo}
              icon={<Undo2 className="h-4 w-4" aria-hidden="true" />}
              onClick={draft.undo}
            />
          </Tooltip>
          <Tooltip title={t("Redo")}>
            <Button
              type="text"
              aria-label={t("Redo")}
              disabled={blocked || !draft.canRedo}
              icon={<Redo2 className="h-4 w-4" aria-hidden="true" />}
              onClick={draft.redo}
            />
          </Tooltip>
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
        </>
      )}
      <Tooltip title={t("Bold")}>
        <Button
          type="text"
          aria-label={t("Bold")}
          disabled={!target}
          icon={<Bold className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => target?.bold()}
        />
      </Tooltip>
      <Tooltip title={t("Italic")}>
        <Button
          type="text"
          aria-label={t("Italic")}
          disabled={!target}
          icon={<Italic className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => target?.italic()}
        />
      </Tooltip>
      <Tooltip title={t("Underline")}>
        <Button
          type="text"
          aria-label={t("Underline")}
          disabled={!target}
          icon={<Underline className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => target?.underline()}
        />
      </Tooltip>
      {formatOnly ? (
        <>
          <Tooltip title={t("Strikethrough")}>
            <Button
              type="text"
              aria-label={t("Strikethrough")}
              disabled={!target}
              icon={<Strikethrough className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={event => event.preventDefault()}
              onClick={() => target?.strike()}
            />
          </Tooltip>
          <Tooltip title={t("Inline code")}>
            <Button
              type="text"
              aria-label={t("Inline code")}
              disabled={!target}
              icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
              onMouseDown={event => event.preventDefault()}
              onClick={() => target?.code()}
            />
          </Tooltip>
        </>
      ) : null}
      <Tooltip title={t("Bullet list")}>
        <Button
          type="text"
          aria-label={t("Bullet list")}
          disabled={!target}
          icon={<List className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => target?.bulletList()}
        />
      </Tooltip>
      <Tooltip title={t("Numbered list")}>
        <Button
          type="text"
          aria-label={t("Numbered list")}
          disabled={!target}
          icon={<ListOrdered className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => target?.numberedList()}
        />
      </Tooltip>
      <Tooltip title={t("Link")}>
        <Button
          type="text"
          aria-label={t("Link")}
          disabled={!target}
          icon={<Link2 className="h-4 w-4" aria-hidden="true" />}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            setLinkUrl("");
            setLinkOpen(true);
          }}
        />
      </Tooltip>
      {formatOnly ? null : (
        <>
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
          <Tooltip title={t("Insert image")}>
            <Button
              type="text"
              aria-label={t("Insert image")}
              disabled={blocked}
              icon={<ImageIcon className="h-4 w-4" aria-hidden="true" />}
              onClick={() => addBlock("image")}
            />
          </Tooltip>
          <Tooltip title={t("Insert video")}>
            <Button
              type="text"
              aria-label={t("Insert video")}
              disabled={blocked}
              icon={<Video className="h-4 w-4" aria-hidden="true" />}
              onClick={() => addBlock("video")}
            />
          </Tooltip>
          <Tooltip title={t("Insert code")}>
            <Button
              type="text"
              aria-label={t("Insert code")}
              disabled={blocked}
              icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() => addBlock("code")}
            />
          </Tooltip>
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
          <Dropdown
            menu={{ items: moreItems, onClick: ({ key }) => runMore(key) }}
            trigger={["click"]}
          >
            <Button
              type="text"
              aria-label={t("More formatting")}
              icon={<MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
            />
          </Dropdown>
        </>
      )}

      <Modal
        open={videoOpen}
        title={t("Add a video block")}
        onCancel={() => setVideoOpen(false)}
        okText={t("Add video")}
        okButtonProps={{ disabled: !videoTitle.trim() || !videoUrl.trim() }}
        onOk={() => {
          if (!selectedLesson) return;
          draft.dispatch([
            {
              op: "add_block",
              lesson_id: selectedLesson.lesson.id,
              block: createVideoBlock(videoUrl.trim(), videoTitle.trim()),
              index: videoIndex,
            },
          ]);
          setVideoOpen(false);
        }}
      >
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-label">{t("Video title")}</span>
            <Input value={videoTitle} onChange={event => setVideoTitle(event.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-label">{t("Embed URL")}</span>
            <Input value={videoUrl} onChange={event => setVideoUrl(event.target.value)} />
          </label>
        </div>
      </Modal>

      <Modal
        open={linkOpen}
        title={t("Add a link")}
        onCancel={() => setLinkOpen(false)}
        okText={t("Apply link")}
        okButtonProps={{ disabled: !linkUrl.trim() || !target }}
        onOk={() => {
          target?.link(linkUrl.trim());
          setLinkOpen(false);
        }}
      >
        <Input
          aria-label={t("Link URL")}
          value={linkUrl}
          onChange={event => setLinkUrl(event.target.value)}
          placeholder={t("https://")}
        />
      </Modal>
    </div>
  );
}
