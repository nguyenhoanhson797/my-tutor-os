"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select, Tooltip } from "@/shared/ui/antd";
import { Sparkles, Settings2 } from "lucide-react";
import { IconChip } from "@/shared/ui";
import { useStudio } from "../StudioContext";
import { BlockEditor } from "../editors/BlockEditor";
import { BlockToolbar } from "../toolbar/BlockToolbar";
import { BlockSettings } from "../properties/BlockSettings";
import { LessonSettings } from "../properties/LessonSettings";
import { BLOCK_SUMMARIES, BLOCK_TILE_ICONS, BLOCK_TILE_LABELS } from "./blockVisuals";

const TONES = ["neutral", "muted", "accent"] as const;
type Tone = (typeof TONES)[number];
type SectionTab = "settings" | "style" | "advanced";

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
      className={`-mb-px flex-auto whitespace-nowrap border-b-2 px-2 pb-2 pt-3 text-xs font-semibold transition ${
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
 * The AI tip card closing the inspector. The in-builder assistant does not
 * exist yet, so its button is disabled and says why.
 */
function AiTipCard() {
  const { t } = useTranslation();
  return (
    <div className="mt-5 rounded-card border border-brand-soft-border bg-brand-soft p-3">
      <div className="flex items-center gap-2">
        <IconChip tone="violet" size="sm" filled>
          <Sparkles size={13} />
        </IconChip>
        <h3 className="text-sm font-semibold text-foreground">{t("AI Assist")}</h3>
      </div>
      <p className="mt-2 text-micro leading-5 text-muted-foreground">
        {t("Generate content, improve explanations, create quizzes and more.")}
      </p>
      <Tooltip title={t("Not available yet")}>
        <span className="mt-2 block">
          <Button block size="small" disabled icon={<Sparkles size={13} aria-hidden="true" />}>
            {t("Open AI Assistant")}
          </Button>
        </span>
      </Tooltip>
      <p className="mt-2 text-micro leading-5 text-muted-foreground">
        {t("The in-builder assistant is not available yet. You can still ask the AI Companion from a lesson.")}
      </p>
    </div>
  );
}

/**
 * The right-hand inspector. A selected block gets Block Settings (its editor),
 * Style and Advanced tabs; with nothing selected it shows the lesson settings.
 * The AI tip card closes both views.
 */
export function InspectorPanel() {
  const { t } = useTranslation();
  const { draft, selectedLesson, selectedBlock } = useStudio();
  const [section, setSection] = useState<SectionTab>("settings");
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

  const blockContent =
    block && section === "settings" ? (
      block.type === "rich_text" ? (
        <div className="space-y-2">
          <BlockToolbar formatOnly />
          <BlockEditor block={block} />
        </div>
      ) : (
        <BlockEditor block={block} />
      )
    ) : null;

  const style =
    block && section === "style" ? (
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-foreground">{t("Tone")}</span>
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

  const advanced = block && section === "advanced" ? <BlockSettings block={block} /> : null;

  return (
    <section aria-label={t("Block settings")} className="flex h-full min-h-0 flex-col">
      {block ? (
        <div
          role="tablist"
          aria-label={t("Inspector sections")}
          className="flex shrink-0 gap-1 border-b border-border px-4"
        >
          <TabButton active={section === "settings"} onClick={() => setSection("settings")}>
            {t("Block Settings")}
          </TabButton>
          <TabButton active={section === "style"} onClick={() => setSection("style")}>
            {t("Style")}
          </TabButton>
          <TabButton active={section === "advanced"} onClick={() => setSection("advanced")}>
            {t("Advanced")}
          </TabButton>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-4">
        {block && type ? (
          <>
            <div className="mb-3 flex items-start gap-2.5">
              <IconChip tone="violet" size="sm">
                {BLOCK_TILE_ICONS[type]}
              </IconChip>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-foreground">
                  {t(BLOCK_TILE_LABELS[type])}
                </h2>
                <p className="mt-0.5 text-micro leading-4 text-muted-foreground">
                  {t(BLOCK_SUMMARIES[type])}
                </p>
              </div>
            </div>
            {blockContent}
            {style}
            {advanced}
          </>
        ) : selectedLesson ? (
          draft.content ? (
            <>
              <div className="mb-3 flex items-center gap-1.5">
                <Settings2 size={13} className="text-muted-foreground" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-foreground">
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

        <AiTipCard />
      </div>
    </section>
  );
}
