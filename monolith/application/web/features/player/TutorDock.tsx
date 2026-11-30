"use client";

import { useEffect, useRef, useState } from "react";
import { Sender } from "@/shared/ui/x";
import { Alert, Button } from "@/shared/ui/antd";
import { MessageCircle, Save, StickyNote, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "@/shared/ui/Tooltip";
import { A2UIChatBoundary, ChatMessageText } from "@/shared/a2ui/chat";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";
import { ProposalCard } from "@/shared/chat/ProposalCard";

import { useLesson } from "./useLessonSession";
import { BlockNoteEditor, BlockTitle } from "./NotesPanel";
import { blockLabel } from "@/shared/blocks/blockLabel";

import { InlineAlert, QuestionCard, cn } from "@/shared/ui";
type Tab = "tutor" | "notes";

/**
 * The wide-screen tutor: a 340px panel beside the lesson. It reads the shared
 * lesson session, so a question asked here is the same thread the narrow-screen
 * drawer shows, and "Save to notes" lands on the block the learner is reading.
 */
export function TutorDock({
  framed = true,
  a2ui = false,
  onClose,
}: {
  /** A player panel already owns the edge, so the dock drops its own card frame. */
  framed?: boolean;
  /** Draws a2ui fences in tutor replies (MYTUTOROS_A2UI, read on the server). */
  a2ui?: boolean;
  /** Renders a close control in the header when the dock is a drawer body. */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const {
    chat,
    blocks,
    visibleBlockId,
    selectedBlock,
    agentAvailable,
    blockTypeLabel,
    saveTutorNote,
    notice,
  } = session;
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
  const anchorLabel = anchor ? blockLabel(anchor, blockTypeLabel) : "";
  const noted = blocks.find(block => block.id === selectedBlock) ?? null;
  const surfaceMessages = chat.messages
    .filter(message => message.role === "ai" && message.content)
    .map(message => ({ id: message.key, content: message.content }));

  return (
    <div
      className={
        framed
          ? "flex h-full min-h-0 flex-col rounded-card border border-border bg-card shadow-card"
          : "flex h-full min-h-0 flex-col"
      }
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border pl-3 pr-2">
        {/* The tabs are the header: the panel already sits under the player bar,
            so a separate "AI Tutor" title row was one row of nothing. */}
        <div role="tablist" aria-label={t("Lesson panel")} className="flex gap-1">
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
        {onClose ? (
          <Button
            type="text"
            aria-label={t("Hide tutor")}
            aria-expanded
            aria-controls="lesson-chat"
            icon={<X size={16} aria-hidden="true" />}
            onClick={onClose}
          />
        ) : null}
      </header>

      {tab === "notes" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {noted ? (
            <div className="space-y-2">
              <BlockTitle block={noted} typeLabel={blockTypeLabel} />
              <BlockNoteEditor blockId={noted.id} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("Use the note button on a block to write a private note on it.")}
            </p>
          )}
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
              <A2UIChatBoundary enabled={a2ui} messages={surfaceMessages}>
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
                            renderAnswer={
                              a2ui
                                ? answer => (
                                    <ChatMessageText
                                      a2ui
                                      content={answer}
                                      messageId={message.key}
                                    />
                                  )
                                : undefined
                            }
                          />
                        ) : a2ui && message.role === "ai" ? (
                          <ChatMessageText
                            a2ui
                            content={message.content}
                            messageId={message.key}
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
              </A2UIChatBoundary>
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
      className={cn(
        "flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-xs font-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        // A phone tab is a 40px target; the panel header stays compact from md.
        "min-h-10 md:min-h-0",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
