"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowLeft, Send, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AttemptView } from "@/features/learner-home/types";
import type { SendOptions } from "@/features/learner-home/useLearnerChat";
import { useLesson, type LessonSession } from "@/features/player/useLessonSession";
import { SegmentedControl } from "@/shared/ui/controls";
import { lessonStep } from "./intents";
import { LeadSwitch } from "./LeadSwitch";
import { LessonThread } from "./LessonThread";
import {
  buildThread,
  chipsFor,
  initialCursor,
  nextCursor,
  shouldAdapt,
  shouldOpenWithTutor,
  type ThreadChip,
} from "./thread";
import { ThreadChips } from "./ThreadChips";
import styles from "./tutor.module.css";
import type { LessonSettingsModel } from "./useLessonSettings";
import { useLessonThread } from "./useLessonThread";

type Mode = "lesson" | "tutor";

/** A turn that failed, kept so "Try again" can send it once more. */
interface Ask {
  message: string;
  options: SendOptions;
  /** True for turns the flow starts itself, which show no learner message. */
  quiet: boolean;
}

/**
 * The agent-first face of a lesson: a chat thread whose messages are the lesson's own blocks,
 * revealed one step at a time. Practice answers go through the same session store as the lesson
 * page, so answering here answers there too.
 *
 * It mounts in the agentic lesson stage: the context rail owns the course map, and a
 * Read│Guided switch in the header moves between the reading view and this thread.
 */
export function TutorTranscript({
  onSwitchMode,
  settings,
  contextTrigger,
  mapToggle,
  activityEntry,
}: {
  onSwitchMode: (mode: Mode, blockId?: string) => void;
  settings: LessonSettingsModel;
  /** The mobile context-sheet trigger, shown in the header below 1440. */
  contextTrigger?: ReactNode;
  /** The lesson-map toggle, shown in the header from 1024. */
  mapToggle?: ReactNode;
  /** The chromeless activity drawer entry (item 273), shown beside the view switch. */
  activityEntry?: ReactNode;
}) {
  const { t } = useTranslation();
  const session = useLesson();

  if (session.status !== "ready") {
    return (
      <div className={`${styles.theme} grid min-h-0 flex-1 place-items-center`}>
        <p role="status" className="text-sm text-muted-foreground">
          {session.status === "loading" ? t("Loading…") : t("Lesson could not be loaded.")}
        </p>
      </div>
    );
  }
  return (
    <TutorThread
      session={session}
      settings={settings}
      onSwitchMode={onSwitchMode}
      contextTrigger={contextTrigger}
      mapToggle={mapToggle}
      activityEntry={activityEntry}
    />
  );
}

function TutorThread({
  session,
  settings,
  onSwitchMode,
  contextTrigger,
  mapToggle,
  activityEntry,
}: {
  session: LessonSession;
  settings: LessonSettingsModel;
  onSwitchMode: (mode: Mode, blockId?: string) => void;
  contextTrigger?: ReactNode;
  mapToggle?: ReactNode;
  activityEntry?: ReactNode;
}) {
  const { t } = useTranslation();
  const { enrollmentId, lessonId, data, release, blocks, flatLessons, chat, agentAvailable } = session;
  const thread = useLessonThread(enrollmentId, lessonId);
  const { refresh } = thread;
  const { reset } = chat;
  const { onTurnSettled } = session;

  const [arrival] = useState(() =>
    initialCursor(blocks, session.completedIds, data?.progress.resume_block_id),
  );
  const [cursor, setCursor] = useState(arrival);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const [showJump, setShowJump] = useState(false);
  const scroller = useRef<HTMLDivElement | null>(null);
  const lastAsk = useRef<Ask | null>(null);
  const stepping = useRef(false);
  // Blocks the flow already started an adapt turn for in this visit; a stored turn covers earlier ones.
  const adapted = useRef(new Set<string>());
  const chatBusy = useRef(chat.busy);

  const online = agentAvailable === true;
  const lead = settings.lead;
  const ready = settings.status !== "loading" && thread.status !== "loading";
  const busy = session.busy || chat.busy || !ready;
  const lastBlock = cursor >= 0 ? blocks[cursor] : undefined;

  const courseTitle = release.status === "ready" ? release.data.title : "";
  const lessonTitle = data?.lesson.title ?? "";
  const position = useMemo(
    () =>
      lessonStep(
        flatLessons.map(lesson => ({
          id: lesson.id,
          title: lesson.title,
          moduleTitle: lesson.moduleTitle,
        })),
        lessonId,
      ),
    [flatLessons, lessonId],
  );
  const items = useMemo(
    () => buildThread({ title: lessonTitle, blocks, cursor, turns: thread.turns, resumed: arrival >= 0 }),
    [lessonTitle, blocks, cursor, thread.turns, arrival],
  );
  const chips = chipsFor({ lead, agentAvailable: online, blocks, cursor, busy, failed });
  const unsaved = quiet ? chat.messages.filter(message => message.role !== "user") : chat.messages;

  useEffect(() => {
    chatBusy.current = chat.busy;
  }, [chat.busy]);

  // When a turn ends, the stored turn replaces its unsaved messages. A failed turn keeps them and
  // shows the error; nothing was stored. A turn sent while the thread was being read again is left
  // alone: counting sends is exact, where the chat's busy flag lags a render behind.
  const sent = useRef(0);
  const settled = useRef<(result: { ok: boolean }) => void>(() => {});
  useEffect(() => {
    settled.current = result => {
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setFailed(false);
      const turn = sent.current;
      void refresh().then(saved => {
        if (!saved || sent.current !== turn) return;
        setQuiet(false);
        reset();
      });
    };
  });
  useEffect(() => {
    onTurnSettled(result => settled.current(result));
    return () => onTurnSettled(null);
  }, [onTurnSettled]);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const onScroll = () => setShowJump(node.scrollHeight - node.scrollTop - node.clientHeight > 220);
    node.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => node.removeEventListener("scroll", onScroll);
  }, []);

  const itemCount = items.length;
  const unsavedCount = unsaved.length;
  // The tail grows as rows land and as the answer streams, so the thread follows
  // the turn instead of waiting for the message count to change.
  const tail = unsaved[unsaved.length - 1];
  const streamGrowth = tail ? tail.content.length + (tail.timeline?.length ?? 0) : 0;
  useEffect(() => {
    const node = scroller.current;
    if (!node || typeof node.scrollTo !== "function") return;
    // A learner who scrolled up keeps their place; the jump button brings them back.
    if (showJump) return;
    node.scrollTo({ top: node.scrollHeight, behavior: chat.busy ? "auto" : "smooth" });
  }, [itemCount, unsavedCount, streamGrowth, showJump, chat.busy]);

  function ask(message: string, options: SendOptions = {}, quietTurn = false) {
    lastAsk.current = { message, options, quiet: quietTurn };
    sent.current += 1;
    setFailed(false);
    setQuiet(quietTurn);
    void chat.send(message, options);
  }

  function reveal() {
    if (stepping.current || busy) return;
    const target = nextCursor(blocks, cursor);
    if (target < 0 || target === cursor) return;
    const first = cursor < 0;
    const blockId = blocks[target].id;
    setCursor(target);
    session.setVisibleBlock(blockId);
    stepping.current = true;
    void session.advanceTo(blockId).finally(() => {
      stepping.current = false;
      setFocusSignal(count => count + 1);
    });
    if (
      first &&
      thread.status === "ready" &&
      shouldOpenWithTutor({ lead, agentAvailable: online, turns: thread.turns })
    ) {
      ask(t("Please introduce this lesson."), { blockId, turn: "start" }, true);
    }
  }

  function onChip(chip: ThreadChip) {
    const anchored: SendOptions = { blockId: lastBlock?.id ?? null };
    switch (chip) {
      case "start":
      case "next":
        reveal();
        break;
      case "explain_differently":
        ask(t("Please explain this a different way."), anchored);
        break;
      case "show_example":
        ask(t("Please show me an example of this."), anchored);
        break;
      case "try_again": {
        const previous = lastAsk.current;
        if (!previous) break;
        reset();
        ask(previous.message, previous.options, previous.quiet);
        break;
      }
    }
  }

  function onSubmitted(attempt: AttemptView) {
    if (chatBusy.current || adapted.current.has(attempt.block_id)) return;
    if (
      !shouldAdapt({
        lead,
        agentAvailable: online,
        passed: attempt.passed,
        blockId: attempt.block_id,
        turns: thread.turns,
      })
    ) {
      return;
    }
    adapted.current.add(attempt.block_id);
    ask(
      t("I got that question wrong. Help me understand it."),
      { blockId: attempt.block_id, turn: "adapt" },
      true,
    );
  }

  function submitDraft() {
    const text = draft.trim();
    if (!text || chat.busy) return;
    setDraft("");
    ask(text, { blockId: lastBlock?.id ?? null });
  }

  return (
    <div className={`${styles.theme} ${styles.shell} min-h-0 min-w-0 flex-1`}>
      <div className={styles.column}>
        <div className={styles.headerBar}>
          <header className={styles.header}>
            {/* The route hides the global top bar, so the guided face keeps its own way back.
                The closing card already owns "Back to course", so this one says where it goes. */}
            <Link
              href={`/learn/courses/${encodeURIComponent(session.enrollmentId)}`}
              aria-label={t("Back to course overview")}
              className={styles.backLink}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </Link>
            <span className={styles.avatar} aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <div className={styles.identity}>
              <p className={styles.headerTitle}>{t("Tutor")}</p>
              <p className={styles.headerMeta}>
                {courseTitle ? `${courseTitle} · ` : ""}
                {lessonTitle}
              </p>
            </div>
            {/* Secondary actions: inline on a wide window, their own line below 1280. */}
            <div className={styles.headerSecondary}>
              <LeadSwitch
                value={lead}
                onChange={level => void settings.save({ lead: level })}
                disabled={settings.status === "loading"}
              />
              {contextTrigger}
            </div>
            <div className={styles.headerPrimary}>
              {mapToggle}
              {activityEntry}
              <SegmentedControl<Mode>
                label={t("Lesson view")}
                value="tutor"
                className="min-h-10 [&_.ant-segmented-group]:h-10 [&_.ant-segmented-item]:h-10 [&_.ant-segmented-item-label]:h-10 [&_.ant-segmented-item-label]:leading-10"
                onChange={next => {
                  if (next === "lesson") onSwitchMode("lesson", lastBlock?.id);
                }}
                options={[
                  { value: "lesson", label: t("Read") },
                  { value: "tutor", label: t("Guided") },
                ]}
              />
            </div>
          </header>
        </div>

        <div ref={scroller} className={styles.thread} role="log" aria-label={t("Tutor conversation")}>
          <div className={styles.threadInner}>
            <LessonThread
              items={items}
              unsaved={unsaved}
              running={chat.busy}
              error={chat.error || (failed ? t("The tutor could not answer. Please retry.") : "")}
              nextLesson={position.next}
              onSubmitted={onSubmitted}
              onAnswer={answer => ask(answer, { blockId: lastBlock?.id ?? null })}
              onSubmitQuiz={chat.submitQuiz}
              quizState={chat.quizzes}
            />
          </div>
          {showJump ? (
            <button
              type="button"
              className={styles.jump}
              aria-label={t("Jump to the newest message")}
              onClick={() =>
                scroller.current?.scrollTo?.({
                  top: scroller.current.scrollHeight,
                  behavior: "smooth",
                })
              }
            >
              <ArrowDown size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className={styles.composerBar}>
          <ThreadChips chips={chips} onChip={onChip} focusSignal={focusSignal} />
          {agentAvailable === false ? (
            <p className={styles.offline}>
              {t("Reading and practice still work without the AI Companion.")}
            </p>
          ) : null}
          {online ? (
            <form
              className={styles.composer}
              onSubmit={event => {
                event.preventDefault();
                submitDraft();
              }}
            >
              <textarea
                className={styles.composerInput}
                rows={1}
                value={draft}
                onChange={event => setDraft(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    submitDraft();
                  }
                }}
                aria-label={t("Ask the AI Companion about this lesson…")}
                placeholder={t("Ask the AI Companion about this lesson…")}
              />
              <button
                type="submit"
                className={styles.send}
                aria-label={t("Send")}
                disabled={!draft.trim() || chat.busy}
              >
                <Send size={17} aria-hidden="true" />
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
