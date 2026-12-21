"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";

import { usePlatformSession } from "@/features/platform/identity/SessionProvider";
import { platformFetch } from "@/shared/api/platform";
import { Button, Skeleton } from "@/shared/ui";

import type {
  ChatModelsView,
  ConversationModelChoice,
  SavedTutorBackendKind,
} from "./chatTypes";
import {
  fetchConversation,
  fetchHomeConversations,
  fetchLearningProfile,
  settle,
} from "./api";
import { buildContinueModel } from "./dashboard-model";
import { Greeting } from "./Greeting";
import { HomeComposer, type HomeSenderRef } from "./HomeComposer";
import { HomeHistory } from "./HomeHistory";
import { HomeBriefing } from "./home/HomeBriefing";
import { HomeStage } from "./home/HomeStage";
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

/** The thread on screen. `initial` holds the stored turns and is stable for the thread. */
interface ActiveThread {
  id: string;
  initial?: ChatMessage[];
}

/**
 * The learner's home: the cold open is the agent's briefing timeline inside
 * the chat stage, the first turn morphs it into a thread with a context pill
 * and a docked Today rail, and today's thread resumes when there is one.
 */
export function AgentHomePage() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const search = useSearchParams();
  const router = useRouter();
  // A link may arrive with a first message for the tutor (`?prompt=…&send=1`,
  // the create-course dialog's "Build with your tutor"): it opens a fresh
  // thread, sends once, then drops the parameters so a reload does not resend.
  const initialPrompt = search.get("prompt");
  const sendInitialPrompt = search.get("send") === "1" && !!initialPrompt;
  // The thread choice is made once, when the page opens: after the URL is
  // cleaned the load effect must not run again and replace the thread mid-turn.
  const sendAtMount = useRef(sendInitialPrompt);
  // The conversation's own model choice. null follows the saved default; it resets with the thread.
  // Declared before the dashboard so the agent-status read can follow the pin.
  const [conversationModel, setConversationModel] = useState<ConversationModelChoice | null>(null);
  const dashboard = useHomeDashboard(conversationModel);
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
  // The briefing stays open until the first turn; "Open full briefing" returns
  // to it without deleting the thread, and sending morphs back to the chat.
  // A link that sends its own first message opens on the chat face directly.
  const [briefingOpen, setBriefingOpen] = useState(() => !sendAtMount.current);
  // Each thread load takes a number; only the latest one may apply its result.
  const threadLoads = useRef(0);
  const composerRef = useRef<HomeSenderRef | null>(null);
  const greetingRef = useRef<HTMLDivElement | null>(null);
  // New chat unmounts the button that had focus; this asks for focus on the next thread.
  const focusNewThread = useRef(false);

  const [modelOptions, setModelOptions] = useState<ChatModelsView | null>(null);
  // The saved tutor backend kind. A CLI choice answers before the pin is read, so the
  // picker names it instead of implying the pinned provider model answers.
  const [savedTutorBackendKind, setSavedTutorBackendKind] =
    useState<SavedTutorBackendKind | null>(null);

  // `initialMessages` must keep its identity for the thread: the chat resets
  // its turns whenever the reference changes, so a parent re-render must not
  // create a new array.
  const chat = useLearnerChat({
    taskType: "home_chat",
    conversationId: thread?.id,
    initialMessages: thread?.initial,
    conversationModel: conversationModel,
  });
  const { busy, activity, messages, error } = chat;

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
      let storedModel: ConversationModelChoice | null = null;
      if (id !== null) {
        const stored = await settle(fetchConversation(id));
        if (load !== threadLoads.current) return;
        try {
          if (stored.ok) {
            next = { id, initial: toChatMessages(stored.value) };
            storedModel = stored.value.conversation_model ?? null;
          }
        } catch {
          // A body that is not a thread is as unreadable as a failed request: fall back below.
        }
      }
      setThread(next ?? { id: newConversationId() });
      setConversationModel(storedModel);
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
      // A first message from a link starts its own thread instead of joining today's.
      await loadThread(sendAtMount.current ? null : (today?.id ?? null));
    })();
  }, [loadThread]);

  // The model list is the caller's own profile models. A failed load leaves the composer without a picker.
  useEffect(() => {
    let live = true;
    platformFetch<ChatModelsView>("/agent/models")
      .then(result => {
        if (live) setModelOptions(result);
      })
      .catch(() => {
        if (live) setModelOptions(null);
      });
    return () => {
      live = false;
    };
  }, []);

  // The saved tutor backend, read beside the model list. A failed or older-server
  // read leaves the kind unknown (null) and the picker keeps its provider wording.
  useEffect(() => {
    let live = true;
    platformFetch<{ tutor_backend?: { kind?: string } | null }>("/agent/settings")
      .then(result => {
        if (!live) return;
        const kind = result?.tutor_backend?.kind;
        setSavedTutorBackendKind(kind === "cli" ? "cli" : kind ? "provider" : null);
      })
      .catch(() => {
        if (live) setSavedTutorBackendKind(null);
      });
    return () => {
      live = false;
    };
  }, []);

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

  // The first message from a link is sent exactly once, when the fresh thread
  // and the agent are ready; the parameters are then dropped from the URL so a
  // reload shows the conversation instead of sending again.
  const handledPrompt = useRef<string | null>(null);
  useEffect(() => {
    if (!sendInitialPrompt || !initialPrompt || handledPrompt.current === initialPrompt) return;
    if (thread === null || switching || busy || !dashboard.agentAvailable) return;
    handledPrompt.current = initialPrompt;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the message moves into the thread
    setDraft("");
    void chat.send(initialPrompt);
    router.replace("/learn/today");
  }, [
    sendInitialPrompt,
    initialPrompt,
    thread,
    switching,
    busy,
    dashboard.agentAvailable,
    chat.send,
    router,
  ]);

  // The first turn morphs the briefing into the chat face. Opening the briefing
  // again later does not re-trigger this: only the false → true edge morphs.
  const hasThread = messages.length > 0;
  const hadThread = useRef(false);
  useEffect(() => {
    if (hasThread && !hadThread.current) setBriefingOpen(false);
    hadThread.current = hasThread;
  }, [hasThread]);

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
    setBriefingOpen(true);
    setThread({ id: newConversationId() });
  }

  function sendFromComposer(message: string) {
    if (busy || switching || !message.trim()) return;
    setDraft("");
    setBriefingOpen(false);
    void chat.send(message);
  }

  function sendPrompt(prompt: string) {
    if (busy || switching) return;
    setBriefingOpen(false);
    void chat.send(prompt);
  }

  const name = session?.user?.display_name;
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
      <div className="h-full min-h-0 overflow-y-auto p-4 md:p-page">
        <div className="mx-auto w-full max-w-[var(--layout-content-narrow)]">
          <div role="status" aria-label={t("Loading…")} className="flex flex-col gap-4">
            <Skeleton className="h-control-lg w-2/3 rounded-control" />
            <Skeleton className="h-12 w-full rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  const composer = (
    <HomeComposer
      available={dashboard.agentAvailable}
      busy={busy}
      activity={activity}
      disabled={switching}
      draft={draft}
      onDraftChange={setDraft}
      onSend={sendFromComposer}
      enrollments={enrollments}
      continueHref={continueHref}
      senderRef={composerRef}
      modelOptions={
        modelOptions
          ? {
              options: modelOptions.options,
              defaultOption:
                modelOptions.options.find(
                  option =>
                    modelOptions.default !== null &&
                    option.profile_id === modelOptions.default.profile_id &&
                    option.model_id === modelOptions.default.model_id,
                ) ?? null,
              choice: conversationModel,
              onChange: setConversationModel,
              savedTutorBackendKind,
            }
          : undefined
      }
    />
  );
  const showFlow = !hasThread && canOnboard && (flowOpen || autoStart);
  const showStarter = !hasThread && canOnboard && !showFlow;
  const starter = showStarter ? <StarterCard onStart={() => setFlowOpen(true)} /> : null;

  // One coalesced banner for the whole dashboard: any failed panel offers one
  // retry that reloads everything, instead of an error line inside each card.
  const dashboardFailed = [
    dashboard.streak,
    dashboard.plan,
    dashboard.enrollments,
    dashboard.mastery,
    dashboard.goals,
    dashboard.recommendations,
  ].some(panel => panel.status === "error");
  const banner = dashboardFailed ? (
    <div className="mx-auto w-full max-w-[var(--layout-content-narrow)]">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
        <span>{t("Some of today's data could not be loaded.")}</span>
        <Button variant="secondary" size="sm" onClick={dashboard.refresh}>
          {t("Retry")}
        </Button>
      </div>
    </div>
  ) : null;

  const header =
    history.length > 0 || hasThread ? (
      <div className="flex shrink-0 justify-end gap-2">
        {history.length > 0 ? (
          <Button
            variant="ghost"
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
          <Button variant="ghost" size="sm" disabled={switching} onClick={startNewChat}>
            {t("New chat")}
          </Button>
        ) : null}
      </div>
    ) : null;

  const historyDialog = (
    <HomeHistory
      open={historyOpen}
      items={history}
      activeId={thread.id}
      onOpen={openConversation}
      onClose={() => setHistoryOpen(false)}
    />
  );

  if (showFlow) {
    return (
      <div className="h-full min-h-0 overflow-y-auto p-4 md:p-page">
        <div className="mx-auto flex w-full max-w-[var(--layout-content-narrow)] flex-col gap-5">
          <div ref={greetingRef} tabIndex={-1}>
            <Greeting
              name={name}
              currentDays={dashboard.streak.status === "ready" ? dashboard.streak.data.current_days : undefined}
              zone={dashboard.zone}
            />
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
          {historyDialog}
        </div>
      </div>
    );
  }

  // The home is edge-to-edge: the stage fills the room below the chrome and the
  // page owns its padding, so the Today rail can dock to the window's right edge.
  const page = (body: ReactNode) => (
    <div className="flex h-full min-h-0 flex-col">
      {banner ? <div className="shrink-0 px-4 pt-4 md:px-page md:pt-5">{banner}</div> : null}
      <div className="min-h-0 flex-1">{body}</div>
      {historyDialog}
    </div>
  );

  if (!hasThread || briefingOpen) {
    return page(
      <HomeBriefing
        dashboard={dashboard}
        name={name}
        continueModel={continueModel}
        prompts={prompts}
        switching={switching}
        onSendPrompt={sendPrompt}
        composer={composer}
        greetingRef={greetingRef}
        starter={starter}
        header={header}
        backToChat={
          hasThread ? (
            <div className="flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => setBriefingOpen(false)}>
                {t("Back to conversation")}
              </Button>
            </div>
          ) : null
        }
      />,
    );
  }

  return page(
    <HomeStage
      dashboard={dashboard}
      messages={messages}
      running={busy}
      error={error}
      composer={composer}
      header={header}
      onAnswer={answer => void chat.send(answer)}
      onSubmitQuiz={chat.submitQuiz}
      onOpenBriefing={() => setBriefingOpen(true)}
    />,
  );
}
