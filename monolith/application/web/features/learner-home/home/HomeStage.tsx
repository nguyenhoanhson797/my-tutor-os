"use client";

import { useState, type ReactNode } from "react";
import { PanelRight, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, InlineAlert, OverlayPanel, QuestionCard } from "@/shared/ui";
import { A2UIChatBoundary, ChatMessageText } from "@/shared/a2ui/chat";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";
import { ProposalCard } from "@/shared/chat/ProposalCard";
import { QuizCard } from "@/shared/chat/QuizCard";
import type { QuizAnswer } from "@/shared/chat/quiz";
import { Bubble } from "@/shared/ui/x";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";

import { bubbleRoles } from "../bubbleRoles";
import { homeChipClass } from "../chip";
import type { HomeDashboard } from "../useHomeDashboard";
import type { ChatMessage } from "../useLearnerChat";
import { RevealText } from "./RevealText";
import { TodayContextRail } from "./TodayContextRail";

/**
 * The chat face (mockup S2). The conversation keeps the room: the thread is the
 * only scroller, the composer is pinned under it, and Today's data docks to a
 * full-height rail flush with the window's right edge. Nothing rides above the
 * thread — the pill, the History row and the action chips all moved out of the
 * chat column so they cannot eat its height.
 */
export function HomeStage({
  dashboard,
  messages,
  running,
  error,
  composer,
  header,
  a2ui = false,
  onAnswer,
  onSubmitQuiz,
  onOpenBriefing,
}: {
  dashboard: HomeDashboard;
  messages: ChatMessage[];
  /** True while a turn is in flight: its tool rows are still running. */
  running: boolean;
  error: string | null;
  composer: ReactNode;
  /** History / New chat, docked in the context rail rather than above the chat. */
  header?: ReactNode;
  /** Draws a2ui fences in agent replies (MYTUTOROS_A2UI, read on the server). */
  a2ui?: boolean;
  /** Sends a question card's option as the next turn. */
  onAnswer: (answer: string) => void;
  /** Sends a quiz card's answers as the next turn. */
  onSubmitQuiz: (quizId: string, answers: QuizAnswer[], summary: string) => void;
  onOpenBriefing: () => void;
}) {
  const { t } = useTranslation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const surfaceMessages = messages
    .filter(message => message.role === "ai" && message.content)
    .map(message => ({ id: message.key, content: message.content }));

  // The rail is also the home's only chrome: the briefing stays reachable
  // after the first turn, and History / New chat live beside it.
  const railActions = (
    <>
      <Button variant="ghost" size="sm" className="px-2" onClick={onOpenBriefing}>
        <Sparkles size={14} aria-hidden className="mr-1.5" />
        {t("Briefing")}
      </Button>
      {header}
    </>
  );

  return (
    <div className="flex h-full min-h-0 w-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <section aria-label={t("Conversation")} className="min-h-0 flex-1 px-4 md:px-page">
          <div className="mx-auto h-full w-full max-w-reading py-4 md:py-5">
            <A2UIChatBoundary enabled={a2ui} messages={surfaceMessages}>
              <Bubble.List
                className="h-full"
                role={bubbleRoles}
                items={messages.map(message => {
                  const role = bubbleRoleOf(message);
                  const content = messageContent(message, running, a2ui, onAnswer, onSubmitQuiz);
                  return {
                    key: message.key,
                    role,
                    // A card turn is borderless, so its text and cards get the inset a text bubble gives its text.
                    content: role === "cards" ? <div className="px-4 py-3">{content}</div> : content,
                  };
                })}
              />
            </A2UIChatBoundary>
          </div>
        </section>
        {error ? (
          <div className="shrink-0 px-4 md:px-page">
            <div className="mx-auto w-full max-w-reading pb-2">
              <InlineAlert appearance="plain" tone="danger" className="shrink-0">
                {error}
              </InlineAlert>
            </div>
          </div>
        ) : null}
        <div className="shrink-0 px-4 pb-3 md:px-page md:pb-5">
          <div className="mx-auto flex w-full max-w-reading flex-col gap-2">
            <div className="lg:hidden">
              <button
                type="button"
                onClick={() => setSheetOpen(true)}
                className={`${homeChipClass} w-full justify-center`}
              >
                <PanelRight size={15} aria-hidden className="mr-1.5" />
                {t("Today context")}
              </button>
            </div>
            {composer}
          </div>
        </div>
      </div>

      <aside
        aria-label={t("Today context")}
        className="hidden min-h-0 shrink-0 flex-col border-l border-border bg-card lg:flex lg:w-rail-width"
      >
        <TodayContextRail
          dashboard={dashboard}
          actions={railActions}
          className="min-h-0 flex-1 p-4"
        />
      </aside>

      <OverlayPanel
        open={sheetOpen}
        placement="bottom"
        title={t("Today context")}
        onClose={() => setSheetOpen(false)}
      >
        <TodayContextRail
          dashboard={dashboard}
          actions={railActions}
          // A rail action leaves the sheet: the thread, the briefing or History
          // is what the learner asked for, not the panel on top of it.
          onActionActivated={() => setSheetOpen(false)}
        />
      </OverlayPanel>
    </div>
  );
}

/**
 * The bubble role of one message. A learner turn keeps its role. An agent turn that
 * carries a card (a question, a proposal, a navigation or a remembered note) takes the
 * `cards` role, so its cards sit on the chat surface; a text-only turn keeps the fill.
 */
function bubbleRoleOf(message: ChatMessage): "user" | "ai" | "cards" {
  if (message.role === "user") return "user";
  const carriesCard =
    Boolean(message.question) ||
    Boolean(message.quiz) ||
    Boolean(message.proposal) ||
    Boolean(message.navigations?.length) ||
    Boolean(message.remembered?.length);
  return carriesCard ? "cards" : "ai";
}

/**
 * One message as a bubble body. A question is a card, not text; a live turn
 * reveals as it lands and stored turns render whole. A change the agent staged
 * is a card under the text, so it is seen before the turn is read as finished;
 * the buttons and memory the turn produced sit under it.
 */
function messageContent(
  message: ChatMessage,
  running: boolean,
  a2ui: boolean,
  onAnswer: (answer: string) => void,
  onSubmitQuiz: (quizId: string, answers: QuizAnswer[], summary: string) => void,
): ReactNode {
  const body = message.question ? (
    <QuestionCard question={message.question} onAnswer={onAnswer} disabled={message.answered} />
  ) : message.role === "ai" && message.timeline?.length ? (
    // The turn's work with its answer underneath, live while the turn streams
    // and rebuilt from the same events on a replay.
    <ChatTimeline
      items={message.timeline}
      running={running}
      answer={message.content}
      renderAnswer={
        a2ui
          ? answer => <ChatMessageText a2ui content={answer} messageId={message.key} />
          : undefined
      }
    />
  ) : message.role === "ai" && message.key.endsWith(":stream") && message.content ? (
    <RevealText text={message.content} />
  ) : a2ui && message.role === "ai" ? (
    <ChatMessageText a2ui content={message.content} messageId={message.key} />
  ) : (
    message.content
  );
  const extras: ReactNode[] = [];
  if (message.quiz) {
    extras.push(
      <QuizCard key="quiz" quiz={message.quiz} running={running} onSubmit={onSubmitQuiz} />,
    );
  }
  if (message.proposal) {
    extras.push(
      <ProposalCard
        key="proposal"
        proposal={message.proposal}
        ready={message.proposalReady !== false}
      />,
    );
  }
  if (message.navigations?.length) {
    extras.push(<NavigationButtons key="navigate" items={message.navigations} />);
  }
  if (message.remembered?.length) {
    extras.push(<RememberedNote key="remembered" facts={message.remembered} />);
  }
  if (!extras.length) return body;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {body}
      {extras}
    </div>
  );
}
