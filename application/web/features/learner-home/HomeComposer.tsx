"use client";

import type { ComponentRef, RefObject } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/shared/ui";
import { Sender } from "@/shared/ui/x";

import { OfflineSearch } from "./OfflineSearch";
import type { EnrollmentSummaryView } from "./types";

/** The imperative handle of the message box, used to move focus into it. */
export type HomeSenderRef = ComponentRef<typeof Sender>;

/**
 * The learner's message box. While the agent status is unknown it holds the
 * place with a skeleton; when the agent is offline it becomes the course search.
 */
export function HomeComposer({
  available,
  busy,
  disabled,
  draft,
  onDraftChange,
  onSend,
  enrollments,
  senderRef,
}: {
  /** null while the agent status is loading. */
  available: boolean | null;
  busy: boolean;
  /** Held while a stored thread loads, so a message cannot post under the thread being replaced. */
  disabled: boolean;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (message: string) => void;
  /** null while the enrollments are unknown. */
  enrollments: EnrollmentSummaryView[] | null;
  senderRef?: RefObject<HomeSenderRef | null>;
}) {
  const { t } = useTranslation();

  if (available === null) {
    // 5.5rem is the measured height of the composer card, so the status resolving does not jump.
    return (
      <div role="status" aria-label={t("Loading…")}>
        <Skeleton className="h-composer-skeleton w-full rounded-card" />
      </div>
    );
  }

  if (available === false) return <OfflineSearch enrollments={enrollments} />;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="dt-composer rounded-panel border border-border-strong bg-card px-4 py-2.5 shadow-card">
        <Sender
          ref={senderRef}
          value={draft}
          onChange={onDraftChange}
          onSubmit={onSend}
          loading={busy}
          disabled={disabled}
          placeholder={t("Ask your learning agent…")}
          aria-label={t("Ask your learning agent…")}
        />
      </div>
      <p className="px-1 text-micro text-muted-foreground">{t("Enter to send")}</p>
    </div>
  );
}
