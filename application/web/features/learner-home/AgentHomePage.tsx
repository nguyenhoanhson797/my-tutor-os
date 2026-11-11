"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";

import { usePlatformSession } from "@/features/platform/identity/SessionProvider";
import { Button, Skeleton } from "@/shared/ui";
import { Bubble } from "@/shared/ui/x";

import {
  fetchConversation,
  fetchHomeConversations,
  fetchLearningProfile,
  settle,
} from "./api";
import { bubbleRoles } from "./bubbleRoles";
import { buildContinueModel } from "./dashboard-model";
import { Greeting } from "./Greeting";
import { HomeCards } from "./HomeCards";
import { HomeComposer, type HomeSenderRef } from "./HomeComposer";
import { HomeHistory } from "./HomeHistory";
import { homeChipClass, QuickActions } from "./QuickActions";
import {
  newConversationId,
  pickTodayConversation,
  suggestedPrompts,
  toChatMessages,
} from "./homeThreads";
import { OnboardingFlow } from "./onboarding/OnboardingFlow";
import { StarterCard } from "./onboarding/StarterCard";
import { shouldAutoStart, useOnboarding } from "./onboarding/useOnboarding";
import { timeZoneOf } from "./time";
import type { HomeConversationView } from "./types";
import { useHomeDashboard } from "./useHomeDashboard";
import { type ChatMessage, useLearnerChat } from "./useLearnerChat";

import { InlineAlert } from "@/shared/ui";
/** The thread on screen. `initial` holds the stored turns and is stable for the thread. */
interface ActiveThread {
  id: string;
  initial?: ChatMessage[];
}

/**
 * With a thread open, the page fills the viewport below the shell chrome (the top bar and,
 * on Learn, the section row; the AppShell sets --layout-chrome-height) and only the thread
 * flexes. The 2rem / 2 * --pad-page is the AppShell content padding (p-4 / md:p-page, top and bottom).
 */
const FILL_PAGE =
  "h-agent-home-viewport md:h-[calc(100dvh-var(--layout-chrome-height)-var(--pad-page)*2)] min-h-0";

/**
 * The learner's home: an agent conversation, with today's thread resumed when
 * there is one. Before the first turn the home shows the greeting, the
 * composer and the cards; once a turn exists it shows the thread and the
 * quick actions.
 */
export function AgentHomePage() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const search = useSearchParams();
  const dashboard = useHomeDashboard();
  const onboarding = useOnboarding();
  // True once the learner opened the flow from the starter card.
  const [flowOpen, setFlowOpen] = useState(false);
  // null until the learner's thread is known, so the cards never flash before a resumed thread.
  const [thread, setThread] = useState<ActiveThread | null>(null);
  const [history, setHistory] = useState<HomeConversationView[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  // True while a stored thread is fetched: the thread on screen is about to be
  // replaced, so the learner can neither send nor start another thread meanwhile.
  const [switching, setSwitching] = useState(false);
  const [draft, setDraft] = useState(() => search.get("prompt") ?? "");
  // Each thread load takes a number; only the latest one may apply its result.
  const threadLoads = useRef(0);
  const composerRef = useRef<HomeSenderRef | null>(null);
  const greetingRef = useRef<HTMLDivElement | null>(null);
  // New chat unmounts the button that had focus; this asks for focus on the next thread.
  const focusNewThread = useRef(false);

  // `initialMessages` must keep its identity for the thread: the chat resets
  // its turns whenever the reference changes, so a parent re-render must not
  // create a new array.
  const chat = useLearnerChat({
    taskType: "home_chat",
    conversationId: thread?.id,
    initialMessages: thread?.initial,
  });
  const { busy, messages, error } = chat;

  const refreshHistory = useCallback(async () => {
    const result = await settle(fetchHomeConversations());
    if (result.ok) setHistory(result.value.items);
  }, []);

  /**
   * Puts a thread on screen: the stored thread for `id`, or a fresh one when
   * `id` is null. A stored thread that cannot be read falls back to a fresh
   * one and refreshes the history, so a thread that is gone stops being offered.
   */
  const loadThread = useCallback(
    async (id: string | null) => {
      const load = ++threadLoads.current;
      setSwitching(id !== null);
      let next: ActiveThread | null = null;
      if (id !== null) {
        const stored = await settle(fetchConversation(id));
        if (load !== threadLoads.current) return;
        try {
          if (stored.ok) next = { id, initial: toChatMessages(stored.value) };
        } catch {
          // A body that is not a thread is as unreadable as a failed request: fall back below.
        }
      }
      setThread(next ?? { id: newConversationId() });
      setSwitching(false);
      if (id !== null && next === null) await refreshHistory();
    },
    [refreshHistory],
  );

  // Today's thread resumes, otherwise the learner starts a new one. The zone
  // comes from the learning profile, so "today" matches the learner's calendar.
  useEffect(() => {
    void (async () => {
      const [list, profile] = await Promise.all([
        settle(fetchHomeConversations()),
        settle(fetchLearningProfile()),
      ]);
      const items = list.ok ? list.value.items : [];
      setHistory(items);
      const today = pickTodayConversation(
        items,
        new Date(),
        profile.ok ? timeZoneOf(profile.value) : undefined,
      );
      await loadThread(today?.id ?? null);
    })();
  }, [loadThread]);

  // Focus moves to the composer once a New chat thread renders; with no
  // composer (agent offline) it moves to the greeting, so it never falls to the body.
  useEffect(() => {
    if (!focusNewThread.current) return;
    focusNewThread.current = false;
    if (composerRef.current) composerRef.current.focus();
    else greetingRef.current?.focus();
  }, [thread]);

  // The list only learns about a new thread after its first turn, so refresh it
  // when a turn finishes.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) void refreshHistory();
    wasBusy.current = busy;
  }, [busy, refreshHistory]);

  function openConversation(id: string) {
    setHistoryOpen(false);
    if (thread?.id === id) return;
    void loadThread(id);
  }

  function startNewChat() {
    // A pending load must not land on top of the fresh thread.
    threadLoads.current += 1;
    setSwitching(false);
    focusNewThread.current = true;
    setThread({ id: newConversationId() });
  }

  function sendFromComposer(message: string) {
    if (busy || switching || !message.trim()) return;
    setDraft("");
    void chat.send(message);
  }

  function sendPrompt(prompt: string) {
    if (busy || switching) return;
    void chat.send(prompt);
  }

  const name = session?.user?.display_name;
  const currentDays =
    dashboard.streak.status === "ready" ? dashboard.streak.data.current_days : undefined;
  const enrollments =
    dashboard.enrollments.status === "ready" ? dashboard.enrollments.data : null;
  const continueModel = enrollments ? buildContinueModel(enrollments, dashboard.courses) : null;
  const continueHref = continueModel?.lessonHref ?? undefined;
  const prompts = suggestedPrompts(enrollments, t);

  // A new learner is whoever has no onboarding state and nothing else yet. The cards and the
  // flow both depend on that, so the home waits for the facts rather than flashing one of them.
  const goals = dashboard.goals.status === "ready" ? dashboard.goals.data : null;
  const knowsLearner = enrollments !== null && goals !== null;
  const awaitingOnboarding =
    onboarding.status === "loading" ||
    (onboarding.status === "pending" &&
      (dashboard.enrollments.status === "loading" || dashboard.goals.status === "loading"));
  const autoStart =
    onboarding.status === "pending" &&
    knowsLearner &&
    shouldAutoStart({ state: null, enrollments, goals, conversations: history });
  const canOnboard = onboarding.status === "pending" || onboarding.status === "skipped";

  if (thread === null || awaitingOnboarding) {
    return (
      <div className="mx-auto w-full max-w-[var(--layout-content-narrow)]">
        <div role="status" aria-label={t("Loading…")} className="flex flex-col gap-4">
          <Skeleton className="h-control-lg w-2/3 rounded-control" />
          <Skeleton className="h-12 w-full rounded-card" />
        </div>
      </div>
    );
  }

  const composer = (
    <HomeComposer
      available={dashboard.agentAvailable}
      busy={busy}
      disabled={switching}
      draft={draft}
      onDraftChange={setDraft}
      onSend={sendFromComposer}
      enrollments={enrollments}
      senderRef={composerRef}
    />
  );

  const hasThread = messages.length > 0;
  const fillsViewport = hasThread && dashboard.agentAvailable !== false;
  const showFlow = !hasThread && canOnboard && (flowOpen || autoStart);
  const showStarter = !hasThread && canOnboard && !showFlow;

  return (
    <div
      className={`mx-auto flex w-full max-w-[var(--layout-content-narrow)] flex-col gap-5${fillsViewport ? ` ${FILL_PAGE}` : ""}`}
    >
      {history.length > 0 || hasThread ? (
        <div className="flex shrink-0 justify-end gap-2">
          {history.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              // Opening a thread replaces the one on screen, which would drop an in-flight reply.
              disabled={busy || switching}
              onClick={() => setHistoryOpen(true)}
            >
              {t("History")}
            </Button>
          ) : null}
          {hasThread ? (
            // A new chat would replace a stored thread that is still loading, so it waits.
            <Button variant="secondary" size="sm" disabled={switching} onClick={startNewChat}>
              {t("New chat")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {hasThread ? (
        <>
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
            <InlineAlert appearance="plain" tone="danger" className="shrink-0 text-sm text-destructive">
              {error}
            </InlineAlert>
          ) : null}
          <QuickActions continueHref={continueHref} />
          <div className="shrink-0">{composer}</div>
        </>
      ) : showFlow ? (
        <>
          <div ref={greetingRef} tabIndex={-1}>
            <Greeting name={name} currentDays={currentDays} zone={dashboard.zone} />
          </div>
          <OnboardingFlow
            personalization={onboarding.personalization}
            autoFocus={flowOpen}
            onFinish={async input => {
              await onboarding.finish(input);
              setFlowOpen(false);
            }}
            onSkip={async () => {
              await onboarding.skip();
              setFlowOpen(false);
            }}
          />
        </>
      ) : (
        <>
          <div ref={greetingRef} tabIndex={-1}>
            <Greeting name={name} currentDays={currentDays} zone={dashboard.zone} />
          </div>
          {composer}
          {dashboard.agentAvailable === true ? (
            <div className="flex flex-wrap gap-2">
              {prompts.map(prompt => (
                <button
                  key={prompt}
                  type="button"
                  disabled={switching}
                  onClick={() => sendPrompt(prompt)}
                  className={homeChipClass}
                >
                  {prompt}
                </button>
              ))}
            </div>
          ) : null}
          {showStarter ? <StarterCard onStart={() => setFlowOpen(true)} /> : null}
          <HomeCards dashboard={dashboard} />
        </>
      )}

      <HomeHistory
        open={historyOpen}
        items={history}
        activeId={thread.id}
        onOpen={openConversation}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  );
}
