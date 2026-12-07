"use client";

/**
 * The drafted quiz, drawn as the learner will see it.
 *
 * Each added block is rendered through the learner-faithful renderer itself — `BlockView`, the
 * same component the lesson player and the studio canvas use — not as JSON and not as a second
 * block markup. The content comes from the proposal's `add_block` op; the `blocks` preview only
 * says what changed and in what order, which is why this file pairs the two: op at `index` n is
 * the block the preview's `added` row at `index` n names.
 *
 * The actions are Keep and Discard, the two the landing page promises. An updated or removed
 * block is listed by name only: this slice drafts new blocks, and a summary is enough to say so.
 */

import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";

import { BlockView } from "@/shared/blocks/BlockView";
import type { LearnerBlock } from "@/shared/contracts/platform";
import { Button, StatusChip } from "@/shared/ui";

import type { AssistProposal } from "./assistTask";

export interface AssistPreviewProps {
  proposal: AssistProposal;
  /** The blocks the proposal adds, in op order. */
  blocks: Record<string, unknown>[];
  /** Keep disabled and busy until the accept answers. */
  keeping: boolean;
  busy: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}

export function AssistPreview({
  proposal,
  blocks,
  keeping,
  busy,
  onKeep,
  onDiscard,
}: AssistPreviewProps) {
  const { t } = useTranslation();
  const preview = proposal.preview;
  const count = blocks.length;

  return (
    <section
      role="region"
      aria-label={t("Drafted quiz")}
      className="min-w-0 space-y-2.5 rounded-card border border-border bg-card p-3 text-sm text-foreground"
    >
      <header className="flex flex-wrap items-center gap-1.5 text-xs font-label text-muted-foreground">
        <Sparkles size={13} aria-hidden className="text-brand-text" />
        <span>
          {count > 0
            ? t("Drafted {{count}} questions. Review them before you keep them.", { count })
            : t("Drafted a change. Review it before you keep it.")}
        </span>
      </header>

      {count > 0 ? (
        <ul className="flex min-w-0 flex-col gap-2.5" aria-label={t("Drafted questions")}>
          {blocks.map((block, index) => (
            <li
              key={typeof block.id === "string" ? block.id : `draft-${index}`}
              className="min-w-0 rounded-control border border-dashed border-border bg-muted px-3 py-2"
            >
              <div className="mb-1 flex items-center gap-1.5">
                <StatusChip tone="success">{t("New")}</StatusChip>
              </div>
              {/* The learner's own rendering of the block, from the op that will add it. */}
              <BlockView block={block as unknown as LearnerBlock} mode="preview" surface="pane" />
            </li>
          ))}
        </ul>
      ) : null}

      {preview && (preview.updated.length > 0 || preview.removed.length > 0) ? (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          {preview.updated.map(row => (
            <li key={`update:${row.blockId}`} className="break-words">
              {t("Update {{type}} block: {{title}}", {
                type: row.type || t("block"),
                title: row.after,
              })}
            </li>
          ))}
          {preview.removed.map(row => (
            <li key={`remove:${row.blockId}`} className="break-words">
              {t("Remove {{type}} block", { type: row.type || t("block") })}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" disabled={busy} loading={keeping} onClick={onKeep}>
          {t("Keep")}
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={onDiscard}>
          {t("Discard")}
        </Button>
      </div>
    </section>
  );
}
