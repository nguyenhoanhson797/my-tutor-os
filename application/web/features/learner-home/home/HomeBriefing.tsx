"use client";

import type { ComponentProps, ReactNode, RefObject } from "react";
import { Bot, CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Bubble } from "@/shared/ui/x";

import { bubbleRoles } from "../bubbleRoles";
import type { ContinueModel } from "../dashboard-model";
import { HomeCards } from "../HomeCards";
import { homeChipClass } from "../QuickActions";
import { formatLongDate, greetingKey, hourInZone } from "../time";
import type { HomeDashboard } from "../useHomeDashboard";
import { MasteryPulse } from "./MasteryPulse";
import { NextMoveCard } from "./NextMoveCard";
import { StreakCompact } from "./StreakCompact";
import { TodayPlanCompact } from "./TodayPlanCompact";

type BubbleItems = NonNullable<ComponentProps<typeof Bubble.List>["items"]>;

// The stage fills the room below the shell chrome at every breakpoint. This is a
// direct calc rather than the --dimension-agent-home-viewport token: that token's
// var(--layout-chrome-height) resolves against :root, where the chrome height is
// unset, so it computes to invalid and the section would fall back to its content
// height and push the composer out of view. A direct height resolves the vars on
// the element itself, keeping the chat bar pinned on mobile and desktop alike.
const STAGE_HEIGHT =
  "h-[calc(100dvh-var(--layout-chrome-height)-var(--pad-page)*2)] min-h-0";

/**
 * The cold-open briefing (mockup S1) as an agent conversation, not a dashboard:
 * the agent greets the learner, then walks the day — the single next move, the
 * plan and streak, the mastery pulse, the starter prompts — as a chat timeline of
 * agent bubbles above a composer pinned to the bottom of the viewport. Sending
 * the first message morphs the timeline into the thread; nothing is deleted,
 * only docked.
 */
export function HomeBriefing({
  dashboard,
  name,
  continueModel,
  prompts,
  switching,
  onSendPrompt,
  composer,
  greetingRef,
  starter,
  backToChat,
  header,
}: {
  dashboard: HomeDashboard;
  name?: string;
  continueModel: ContinueModel | null;
  prompts: string[];
  switching: boolean;
  onSendPrompt: (prompt: string) => void;
  composer: ReactNode;
  greetingRef: RefObject<HTMLDivElement | null>;
  /** The onboarding starter card, when the learner may still onboard. */
  starter?: ReactNode;
  /** Shown when a thread exists behind the briefing: a way back without sending. */
  backToChat?: ReactNode;
  /** The History / New chat row, kept above the timeline inside the scroll area. */
  header?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const now = new Date();
  const greeting = t(greetingKey(hourInZone(now, dashboard.zone)));
  const heading = name ? `${greeting}, ${name}` : greeting;
  const currentDays =
    dashboard.streak.status === "ready" ? dashboard.streak.data.current_days : undefined;

  const chips =
    dashboard.agentAvailable === true && prompts.length > 0 ? (
      <div className="flex flex-wrap gap-2">
        {prompts.map(prompt => (
          <button
            key={prompt}
            type="button"
            disabled={switching}
            onClick={() => onSendPrompt(prompt)}
            className={homeChipClass}
          >
            {prompt}
          </button>
        ))}
      </div>
    ) : null;

  // The agent presents itself once, then each summary / suggested action reads as
  // one of its turns. Cards ride in borderless bubbles so they keep their own
  // surface while staying inside the conversation.
  const agentAvatar = (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground">
      <Bot size={16} aria-hidden />
    </span>
  );
  const roles = {
    ...bubbleRoles,
    ai: { ...bubbleRoles.ai, avatar: agentAvatar },
  };

  const items: BubbleItems = [
    {
      key: "greeting",
      role: "ai",
      content: (
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-heading text-foreground">{heading}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Here's your briefing — everything lives in this box until you start chatting.")}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarDays size={14} aria-hidden className="shrink-0" />
            <time dateTime={now.toISOString()}>{formatLongDate(now, dashboard.zone, i18n.language)}</time>
            {typeof currentDays === "number" && currentDays > 0 ? (
              <span className="font-strong text-brand-soft-foreground">
                · {t(currentDays === 1 ? "{{count}} day" : "{{count}} days", { count: currentDays })}
              </span>
            ) : null}
          </p>
        </div>
      ),
    },
  ];

  if (!dashboard.firstRun) {
    if (continueModel) {
      items.push({ key: "next", role: "ai", variant: "borderless", content: <NextMoveCard model={continueModel} /> });
    }
    items.push({
      key: "plan",
      role: "ai",
      variant: "borderless",
      content: (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <TodayPlanCompact
            state={dashboard.plan}
            lessonIndex={dashboard.lessonIndex}
            suggestedRows={dashboard.suggestedRows}
          />
          <StreakCompact state={dashboard.streak} />
        </div>
      ),
    });
    if (dashboard.mastery.status === "ready" && dashboard.mastery.data.length > 0) {
      items.push({ key: "mastery", role: "ai", variant: "borderless", content: <MasteryPulse state={dashboard.mastery} /> });
    }
  }
  if (chips) {
    items.push({ key: "chips", role: "ai", variant: "borderless", content: chips });
  }

  return (
    <section aria-label={t("Briefing")} className={`flex w-full flex-col ${STAGE_HEIGHT}`}>
      {/* The composer stays ahead of the start card in the DOM (the first-run
          contract) but order-last pins it to the bottom of the viewport, mockup
          style, so the chat bar never scrolls out of reach. */}
      <div className="order-last shrink-0 pt-4">
        <div className="mx-auto w-full max-w-reading">{composer}</div>
      </div>
      <div className="order-first min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-reading flex-col justify-center gap-3 py-1">
          {header}
          <div ref={greetingRef} tabIndex={-1} className="focus:outline-none">
            <Bubble.List role={roles} items={items} />
          </div>
          {dashboard.firstRun ? <HomeCards dashboard={dashboard} /> : null}
          {starter}
          {backToChat}
        </div>
      </div>
    </section>
  );
}