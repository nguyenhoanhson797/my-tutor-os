"use client";

import { useState, type ReactNode } from "react";
import { PanelRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { InlineAlert, OverlayPanel } from "@/shared/ui";
import { Bubble } from "@/shared/ui/x";

import { bubbleRoles } from "../bubbleRoles";
import type { ContinueModel } from "../dashboard-model";
import { homeChipClass, QuickActions } from "../QuickActions";
import type { HomeDashboard } from "../useHomeDashboard";
import type { ChatMessage } from "../useLearnerChat";
import { ContextPill } from "./ContextPill";
import { TodayContextRail } from "./TodayContextRail";

/**
 * With a thread open, the stage fills the viewport below the shell chrome (the
 * AppShell sets --layout-chrome-height) and only the thread flexes. The 2rem /
 * 2 * --pad-page is the AppShell content padding (p-4 / md:p-page, top and bottom).
 */
const FILL_PAGE =
  "h-agent-home-viewport md:h-[calc(100dvh-var(--layout-chrome-height)-var(--pad-page)*2)] min-h-0";

/**
 * The chat face (mockup S2): the briefing has morphed into the sticky context
 * pill, Today's data docks to the rail at lg+ (a bottom sheet below that), and
 * the thread keeps the room. Nothing from the briefing was deleted.
 */
export function HomeStage({
  dashboard,
  continueModel,
  messages,
  error,
  continueHref,
  composer,
  header,
  onOpenBriefing,
  fillsViewport,
}: {
  dashboard: HomeDashboard;
  continueModel: ContinueModel | null;
  messages: ChatMessage[];
  error: string | null;
  continueHref?: string;
  composer: ReactNode;
  /** The History / New chat row, kept beside each other above the pill. */
  header?: ReactNode;
  onOpenBriefing: () => void;
  fillsViewport: boolean;
}) {
  const { t } = useTranslation();
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-narrow)] lg:grid lg:grid-cols-with-rail lg:gap-6">
      <div className={`flex w-full flex-col gap-5${fillsViewport ? ` ${FILL_PAGE}` : ""}`}>
        {header}
        <ContextPill
          dashboard={dashboard}
          continueModel={continueModel}
          onOpenBriefing={onOpenBriefing}
        />
        <section
          aria-label={t("Conversation")}
          // min-h-48 is the floor: below it the page overflows and the shell's main scrolls.
          className={fillsViewport ? "min-h-48 flex-1" : undefined}
        >
          <Bubble.List
            className="h-full"
            role={bubbleRoles}
            items={messages.map(message => ({
              key: message.key,
              role: message.role,
              content: message.content,
            }))}
          />
        </section>
        {error ? (
          <InlineAlert appearance="plain" tone="danger" className="shrink-0">
            {error}
          </InlineAlert>
        ) : null}
        <QuickActions continueHref={continueHref} />
        <div className="shrink-0 lg:hidden">
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={`${homeChipClass} w-full justify-center`}
          >
            <PanelRight size={15} aria-hidden className="mr-1.5" />
            {t("Today context")}
          </button>
        </div>
        <div className="shrink-0">{composer}</div>
      </div>

      <aside aria-label={t("Today context")} className="hidden min-h-0 lg:block">
        <TodayContextRail dashboard={dashboard} className="h-full" />
      </aside>

      <OverlayPanel
        open={sheetOpen}
        placement="bottom"
        title={t("Today context")}
        onClose={() => setSheetOpen(false)}
      >
        <TodayContextRail dashboard={dashboard} />
      </OverlayPanel>
    </div>
  );
}