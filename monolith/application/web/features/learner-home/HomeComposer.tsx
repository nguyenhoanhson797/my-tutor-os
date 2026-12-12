"use client";

import { useMemo, useState, type ComponentRef, type KeyboardEvent, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/shared/ui";
import { Sender } from "@/shared/ui/x";
import type { ChatModelOption, SavedTutorBackendKind } from "./chatTypes";

import { OfflineSearch } from "./OfflineSearch";
import { ChatModelPicker } from "./ChatModelPicker";
import { slashCommands, type SlashCommand } from "./home/slashCommands";
import type { ConversationModelChoice } from "./chatTypes";
import type { EnrollmentSummaryView } from "./types";
import type { ChatActivity } from "./useLearnerChat";

/** The imperative handle of the message box, used to move focus into it. */
export type HomeSenderRef = ComponentRef<typeof Sender>;

/** The agent's current tool, in the learner's words. Unknown tools stay generic. */
function toolStatus(name: string, t: (key: string) => string): string {
  const tool = name.toLowerCase();
  if (tool.startsWith("outline.")) return t("Reading your outline...");
  if (tool.startsWith("lesson.")) return t("Reading the lesson...");
  if (tool === "memory.remember") return t("Saving a memory...");
  return t("Using a tool...");
}

/**
 * The learner's message box. While the agent status is unknown it holds the
 * place with a skeleton; when the agent is offline it becomes the course search.
 *
 * The places that used to sit in a chip row above the composer are now slash
 * commands in the box itself: typing `/` opens a suggestion list, and the row
 * is never on screen otherwise. The panel is compact — the conversation keeps
 * the height.
 */
export function HomeComposer({
  available,
  busy,
  activity = null,
  disabled,
  draft,
  onDraftChange,
  onSend,
  enrollments,
  continueHref,
  senderRef,
  modelOptions,
}: {
  /** null while the agent status is loading. */
  available: boolean | null;
  busy: boolean;
  /** What the agent is doing right now; null is idle. */
  activity?: ChatActivity | null;
  /** Held while a stored thread loads, so a message cannot post under the thread being replaced. */
  disabled: boolean;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (message: string) => void;
  /** null while the enrollments are unknown. */
  enrollments: EnrollmentSummaryView[] | null;
  /** The lesson to resume; its slash command appears only when there is one. */
  continueHref?: string;
  senderRef?: RefObject<HomeSenderRef | null>;
  /** The conversation's model control. Left out where the model choice is not offered. */
  modelOptions?: {
    options: ChatModelOption[];
    defaultOption: ChatModelOption | null;
    choice: ConversationModelChoice | null;
    onChange: (choice: ConversationModelChoice | null) => void;
    /** The saved tutor backend kind, when known. */
    savedTutorBackendKind?: SavedTutorBackendKind | null;
  };
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const [active, setActive] = useState(0);
  // The picker row lives inside the box and shows only while focus is in the box:
  // unfocused, the composer is the one input row.
  const [focused, setFocused] = useState(false);
  // Escape closes the suggestion list until the draft changes again.
  const [dismissed, setDismissed] = useState(false);
  const commands = useMemo(() => slashCommands(continueHref, t), [continueHref, t]);

  if (available === null) {
    // Holds the composer's place while the status read resolves.
    return (
      <div role="status" aria-label={t("Loading…")}>
        <Skeleton className="h-composer-skeleton w-full rounded-card" />
      </div>
    );
  }

  if (available === false) return <OfflineSearch enrollments={enrollments} />;

  // Only a bare `/word` is a command; a space turns the draft back into a message.
  const query = /^\/[^\s]*$/.test(draft) ? draft.slice(1).toLowerCase() : null;
  const matches =
    query === null
      ? []
      : commands.filter(
          command =>
            command.id.includes(query) || command.label.toLowerCase().includes(query),
        );
  const menuOpen = query !== null && !dismissed && matches.length > 0;
  const selected = Math.min(active, Math.max(matches.length - 1, 0));
  const statusText =
    activity === null
      ? t("Ready")
      : activity.kind === "thinking"
        ? t("Thinking...")
        : activity.kind === "writing"
          ? t("Writing the reply...")
          : toolStatus(activity.name, t);

  function changeDraft(value: string) {
    setDismissed(false);
    setActive(0);
    onDraftChange(value);
  }

  function run(command: SlashCommand) {
    setDismissed(true);
    onDraftChange("");
    router.push(command.href);
  }

  function submit(value: string) {
    const text = value.trim().toLowerCase();
    const command = text.startsWith("/")
      ? commands.find(candidate => `/${candidate.id}` === text)
      : undefined;
    if (command) {
      run(command);
      return;
    }
    onSend(value);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!menuOpen) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((selected + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((selected - 1 + matches.length) % matches.length);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
    } else if (event.key === "Enter" && !event.shiftKey) {
      // Capture phase, so the Sender never posts the command as a message.
      event.preventDefault();
      event.stopPropagation();
      run(matches[selected]!);
    }
  }

  return (
    <div className="flex flex-col gap-1" onKeyDownCapture={handleKeyDown}>
      {menuOpen ? (
        <div
          role="listbox"
          aria-label={t("Slash commands")}
          className="overflow-hidden rounded-card border border-border bg-card p-1 shadow-card"
        >
          {matches.map((command, index) => {
            const Icon = command.icon;
            return (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === selected}
                onMouseDown={event => event.preventDefault()}
                onClick={() => run(command)}
                className={`flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-sm ${
                  index === selected
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon size={15} aria-hidden className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{command.label}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  /{command.id}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        role="status"
        aria-live="polite"
        className="flex min-h-4 items-center gap-1.5 px-1 text-xs text-muted-foreground"
      >
        <span
          aria-hidden
          className={`size-1.5 shrink-0 rounded-full ${
            activity === null ? "bg-success" : "animate-pulse bg-brand"
          }`}
        />
        <span className="min-w-0 truncate">{statusText}</span>
      </div>

      <div
        className="home-composer dt-composer rounded-panel border border-border-strong bg-card px-3 pb-2 pt-3 shadow-card"
        onFocus={() => setFocused(true)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocused(false);
          }
        }}
      >
        <Sender
          ref={senderRef}
          value={draft}
          onChange={changeDraft}
          onSubmit={submit}
          loading={busy}
          disabled={disabled}
          placeholder={t("Ask your learning agent…")}
          aria-label={t("Ask your learning agent…")}
          suffix={false}
          // The footer stays mounted (the Sender enables Enter-submit from its send
          // button) but is hidden until focus is in the box, so the unfocused
          // composer is the one input row.
          footer={oriNode => (
            <div
              className={
                focused || busy || menuOpen
                  ? "flex items-center justify-between gap-2 pt-2"
                  : "hidden"
              }
            >
              <div className="flex min-w-0 items-center gap-2">
                {modelOptions ? (
                  <ChatModelPicker
                    options={modelOptions.options}
                    defaultOption={modelOptions.defaultOption}
                    choice={modelOptions.choice}
                    onChange={modelOptions.onChange}
                    disabled={busy || disabled}
                    savedTutorBackendKind={modelOptions.savedTutorBackendKind}
                  />
                ) : null}
                <p className="hidden min-w-0 truncate text-micro text-muted-foreground md:block">
                  {t("Enter to send")} · {t("Type / for actions")}
                </p>
              </div>
              <div className="shrink-0">{oriNode}</div>
            </div>
          )}
        />
      </div>
    </div>
  );
}
