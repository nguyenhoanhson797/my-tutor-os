"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select } from "@/shared/ui/antd";
import { PanelRightClose, Settings2 } from "lucide-react";
import { IconChip } from "@/shared/ui";
import { useStudio } from "../StudioContext";
import { BlockSettings } from "../properties/BlockSettings";
import { LessonSettings } from "../properties/LessonSettings";
import { useBuilderLayout } from "../layout/BuilderLayout";
import { AIAssistPanel } from "../agent/AIAssistPanel";
import { BLOCK_SUMMARIES, BLOCK_TILE_ICONS, BLOCK_TILE_LABELS } from "./blockVisuals";

const TONES = ["neutral", "muted", "accent"] as const;
type Tone = (typeof TONES)[number];
type SectionTab = "settings" | "style" | "assist";

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`-mb-px flex-auto whitespace-nowrap border-b-2 px-2 pb-2 pt-3 text-xs font-strong transition ${
        active
          ? "border-brand-text text-brand-text"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * The right-hand inspector: settings, never content. Every block edits its
 * content on the canvas, so a selected block gets its visibility and completion
 * settings and its presentation (tone) here; with nothing selected it shows the
 * lesson settings. The header row carries the collapse control in both states.
 */
export function InspectorPanel({
  initialSection = "settings",
}: {
  /** The tab to open on. `?agent=1` opens the AI Assist tab; the author can switch away. */
  initialSection?: SectionTab;
}) {
  const { t } = useTranslation();
  const { draft, selectedLesson, selectedBlock, courseId, sync } = useStudio();
  const { settingsOpen, toggleSettings } = useBuilderLayout();
  const [section, setSection] = useState<SectionTab>(initialSection);
  const block = selectedBlock?.block ?? null;
  const type = block?.type;
  const tone = (block?.presentation?.tone ?? null) as Tone | null;

  function setTone(next: Tone | null) {
    if (!block) return;
    if (next === null) {
      // Remove the key entirely: the draft parser treats a present-but-undefined
      // `presentation` as malformed.
      const { presentation: _dropped, ...rest } = block;
      draft.dispatch([{ op: "update_block", id: block.id, block: rest as typeof block }]);
      return;
    }
    draft.dispatch([
      {
        op: "update_block",
        id: block.id,
        block: { ...block, presentation: { ...block.presentation, tone: next } },
      },
    ]);
  }

  const settings =
    block && section === "settings" ? (
      <div className="space-y-3">
        <BlockSettings block={block} />
        <p className="rounded-control border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">
          {t("Block content is edited on the canvas. Select the block and type.")}
        </p>
      </div>
    ) : null;

  const style =
    block && section === "style" ? (
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block font-label text-foreground">{t("Tone")}</span>
          <Select<Tone | "default">
            aria-label={t("Block tone")}
            className="w-full"
            value={tone ?? "default"}
            onChange={value => setTone(value === "default" ? null : value)}
            options={[
              { value: "default", label: t("Default") },
              { value: "neutral", label: t("Neutral") },
              { value: "muted", label: t("Muted") },
              { value: "accent", label: t("Accent") },
            ]}
          />
        </label>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("Tone changes the block background in the learner view. Content-specific styles live in their own fields.")}
        </p>
      </div>
    ) : null;

  return (
    <section aria-label={t("Block settings")} className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border pl-3 pr-2">
        <div role="tablist" aria-label={t("Inspector sections")} className="flex min-w-0 flex-1 gap-1">
          {block ? (
            <>
              <TabButton active={section === "settings"} onClick={() => setSection("settings")}>
                {t("Settings")}
              </TabButton>
              <TabButton active={section === "style"} onClick={() => setSection("style")}>
                {t("Style")}
              </TabButton>
            </>
          ) : null}
          <TabButton active={section === "assist"} onClick={() => setSection("assist")}>
            {t("AI Assist")}
          </TabButton>
        </div>
        <Button
          type="text"
          size="small"
          aria-label={t("Hide inspector")}
          aria-expanded={settingsOpen}
          aria-controls="builder-inspector"
          icon={<PanelRightClose className="h-4 w-4" aria-hidden="true" />}
          onClick={toggleSettings}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-4">
        {section === "assist" ? (
          <AIAssistPanel
            courseId={courseId}
            lessonId={selectedLesson?.lesson.id ?? null}
            lessonTitle={selectedLesson?.lesson.title ?? null}
            onLessonCommitted={sync}
          />
        ) : block && type ? (
          <>
            <div className="mb-3 flex items-start gap-2.5">
              <IconChip tone="violet" size="sm">
                {BLOCK_TILE_ICONS[type]}
              </IconChip>
              <div className="min-w-0">
                <h2 className="text-sm font-strong text-foreground">
                  {t(BLOCK_TILE_LABELS[type])}
                </h2>
                <p className="mt-0.5 text-micro leading-4 text-muted-foreground">
                  {t(BLOCK_SUMMARIES[type])}
                </p>
              </div>
            </div>
            {settings}
            {style}
          </>
        ) : selectedLesson ? (
          draft.content ? (
            <>
              <div className="mb-3 flex items-center gap-1.5">
                <Settings2 size={13} className="text-muted-foreground" aria-hidden="true" />
                <h2 className="text-sm font-strong text-foreground">
                  {t("Lesson settings")}
                </h2>
              </div>
              <LessonSettings lesson={selectedLesson.lesson} content={draft.content} />
            </>
          ) : null
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("Select a lesson or block to edit its settings.")}
          </p>
        )}
      </div>
    </section>
  );
}
