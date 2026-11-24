"use client";

import { useEffect, useRef, useState } from "react";
import { Sender } from "@/shared/ui/x";
import { Alert, Button } from "@/shared/ui/antd";
import { MessageCircle, Save, StickyNote, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "@/shared/ui/Tooltip";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";
import { ProposalCard } from "@/shared/chat/ProposalCard";

import { useLesson } from "./useLessonSession";
import { NotesPanel } from "./NotesPanel";

import { InlineAlert, QuestionCard } from "@/shared/ui";
type Tab = "tutor" | "notes";

/**
 * The wide-screen tutor: a 340px panel beside the lesson. It reads the shared
 * lesson session, so a question asked here is the same thread the narrow-screen
 * drawer shows, and "Save to notes" lands on the block the learner is reading.
 */
export function TutorDock({
  embedded = false,
  framed = true,
  onClose,
}: {
  embedded?: boolean;
  /** A player panel already owns the edge, so the dock drops its own card frame. */
  framed?: boolean;
  /** Renders a close control in the header when the dock is a drawer body. */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const { chat, blocks, visibleBlockId, agentAvailable, blockTypeLabel, saveTutorNote, notice } =
    session;
  const [tab, setTab] = useState<Tab>("tutor");
  const [value, setValue] = useState("");
  const offline = agentAvailable === false;
  const log = useRef<HTMLDivElement | null>(null);

  // Follow the turn: rows land and the answer streams without changing the
  // message count, so the log would otherwise stay where it was.
  const tail = chat.messages[chat.messages.length - 1];
  const growth = tail ? tail.content.length + (tail.timeline?.length ?? 0) : 0;
  useEffect(() => {
    const node = log.current;
    if (!node || typeof node.scrollTo !== "function") return;
    node.scrollTo({ top: node.scrollHeight, behavior: chat.busy ? "auto" : "smooth" });
  }, [chat.messages.length, growth, chat.busy]);

  const anchorIndex = blocks.findIndex(block => block.id === visibleBlockId);
  const anchor = anchorIndex >= 0 ? blocks[anchorIndex] : null;
  const anchorLabel = anchor
    ? anchor.type === "heading" && typeof anchor.data.text === "string" && anchor.data.text.trim()
      ? anchor.data.text.trim()
      : blockTypeLabel(anchor.type)
    : "";

  return (
    <div
      className={
        framed
          ? "flex h-full min-h-0 flex-col rounded-card border border-border bg-card shadow-card"
          : "flex h-full min-h-0 flex-col"
      }
    >
      {embedded ? null : (
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-strong text-foreground">
            <MessageCircle size={16} aria-hidden="true" className="text-brand-text" />
            {t("AI Tutor")}
          </h2>
          {onClose ? (
            <Button
              type="text"
              size="small"
              aria-label={t("Hide tutor")}
              aria-expanded
              aria-controls="lesson-chat"
              icon={<X size={16} aria-hidden="true" />}
              onClick={onClose}
            />
          ) : null}
        </header>
      )}

      <div role="tablist" aria-label={t("Lesson panel")} className="flex gap-1 px-3 pt-2">
        <DockTab
          id="tutor"
          active={tab === "tutor"}
          onSelect={setTab}
          icon={<MessageCircle size={14} aria-hidden="true" />}
          label={t("Tutor")}
        />
        <DockTab
          id="notes"
          active={tab === "notes"}
          onSelect={setTab}
          icon={<StickyNote size={14} aria-hidden="true" />}
          label={t("Notes")}
        />
      </div>

      {tab === "notes" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <NotesPanel />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {anchor ? (
            <Tooltip label={t("Show this block")} className="mx-3 mt-2 self-start">
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById(`block-${anchor.id}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
                className="flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-xs text-foreground hover:bg-accent hover:text-accent-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="font-strong text-brand-soft-foreground">{`§${anchorIndex + 1}`}</span>
                <span className="max-w-tutor-anchor truncate">{anchorLabel}</span>
              </button>
            </Tooltip>
          ) : null}

          {offline ? (
            <div className="mx-3 mt-2">
              <Alert
                type="info"
                showIcon
                title={t("AI Companion is unavailable")}
                description={t("Reading and practice still work without the AI Companion.")}
              />
            </div>
          ) : null}

          <div ref={log} role="log" aria-label={t("Tutor conversation")} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {chat.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("Start a conversation with your AI Companion.")}
              </p>
            ) : (
              <ul className="space-y-2">
                {chat.messages.map(message => (
                  <li key={message.key} className="space-y-1">
                    <div
                      className={
                        message.role === "user"
                          ? "ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-card bg-primary px-3 py-2 text-sm text-primary-foreground"
                          : "w-fit max-w-[92%] whitespace-pre-wrap rounded-card border border-border bg-muted px-3 py-2 text-sm text-foreground"
                      }
                    >
                      {message.question ? (
                        <QuestionCard
                          question={message.question}
                          onAnswer={answer => void chat.send(answer)}
                          disabled={message.answered}
                        />
                      ) : message.role === "ai" && message.timeline?.length ? (
                        <ChatTimeline
                          items={message.timeline}
                          running={chat.busy}
                          answer={message.content}
                        />
                      ) : (
                        message.content
                      )}
                      {message.proposal ? (
                        <div className="mt-2">
                          <ProposalCard
                            proposal={message.proposal}
                            ready={message.proposalReady !== false}
                          />
                        </div>
                      ) : null}
                      {message.navigations?.length ? (
                        <div className="mt-2">
                          <NavigationButtons items={message.navigations} />
                        </div>
                      ) : null}
                      {message.remembered?.length ? (
                        <div className="mt-2">
                          <RememberedNote facts={message.remembered} />
                        </div>
                      ) : null}
                    </div>
                    {message.role === "ai" && anchor && message.content && !message.question ? (
                      <Button
                        size="small"
                        type="text"
                        icon={<Save size={13} aria-hidden="true" />}
                        className="text-xs text-muted-foreground"
                        onClick={() => void saveTutorNote(anchor.id, message.content)}
                      >
                        {t("Save to notes")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {chat.error ? (
            <InlineAlert appearance="plain" tone="danger" className="px-3 pb-1">
              {chat.error}
            </InlineAlert>
          ) : null}
          {notice ? (
            <p role="status" className="px-3 pb-1 text-xs text-success">
              {notice}
            </p>
          ) : null}

          <div className="border-t border-border p-2">
            <Sender
              value={value}
              onChange={next => setValue(next)}
              onSubmit={message => {
                setValue("");
                void chat.send(message);
              }}
              loading={chat.busy}
              disabled={offline}
              placeholder={anchor ? t("Ask about {{label}}…", { label: anchorLabel }) : t("Ask the AI Companion about this lesson…")}
              aria-label={t("Ask the AI Companion about this lesson…")}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function DockTab({
  id,
  active,
  onSelect,
  icon,
  label,
}: {
  id: Tab;
  active: boolean;
  onSelect: (tab: Tab) => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={`dock-tab-${id}`}
      aria-selected={active}
      onClick={() => onSelect(id)}
      className={`flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-xs font-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
