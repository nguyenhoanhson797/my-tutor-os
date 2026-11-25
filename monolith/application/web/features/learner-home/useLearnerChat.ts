"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { applyActivityEvent } from "@/shared/chat/activity";
import type { ChatActivityItem } from "@/shared/chat/activity";
import { readProposal } from "@/shared/chat/proposal";
import type { ChatProposal } from "@/shared/chat/proposal";
import { readNavigation, readRemembered } from "@/shared/chat/navigation";
import type { ChatNavigation, ChatRemembered } from "@/shared/chat/navigation";
import { readQuizCard, readQuizResult } from "@/shared/chat/quiz";
import type { ChatQuiz, QuizAnswer, QuizAnswersTurn, QuizResult } from "@/shared/chat/quiz";

import { newId } from "./ids";
import { readTaskEventStream } from "./taskEventStream";

/**
 * The learner's chat transport, shared by every surface that talks to the tutor
 * (the lesson dock, the lesson drawer, and the agent home).
 *
 * A turn is one agent task: POST /agent/tasks, then read the task's event log by
 * cursor until the job is final. The answer normally arrives as `content`
 * events; if a task finishes without them we read the stored output instead, so
 * a transport that only writes the task row still reaches the learner.
 */

export interface ChatMessage {
  key: string;
  role: "user" | "ai";
  content: string;
  /**
   * What the agent did for this turn — tools, reasoning, status lines — in the
   * order the task log published it. Rebuilt from the same events on a replay.
   */
  timeline?: ChatActivityItem[];
  /** Set for an `ask_user` event. The turn ends with the question. */
  question?: AskUserQuestion;
  /** The learner has answered, or a later message closed the card. */
  answered?: boolean;
  /** A change the agent staged this turn. Drawn under the answer; nothing is applied until it is accepted. */
  proposal?: ChatProposal;
  /** False while the turn runs: the proposal is stored with the task's result, so it cannot be decided yet. */
  proposalReady?: boolean;
  /** Courses or paths the agent offered a button to this turn (`app.open`). */
  navigations?: ChatNavigation[];
  /** Facts the learner's memory kept from this turn. */
  remembered?: ChatRemembered[];
  /** A quiz the agent presented this turn; the learner answers it on the card. */
  quiz?: ChatQuiz;
}

/** One agent question, rendered as a card. The learner's answer starts a new turn. */
export interface AskUserQuestion {
  text: string;
  /** Short answers offered as buttons; empty is a free-text question. */
  options: string[];
}

/**
 * What the agent is doing in the current turn, for the composer's status line.
 * `null` means idle: the last turn finished or none has started.
 */
export type ChatActivity =
  | { kind: "thinking" }
  | { kind: "tool"; name: string }
  | { kind: "writing" };

/** Context sent with each turn. Answer keys never leave the server. */
export interface ChatContext {
  enrollmentId?: string | null;
  lessonId?: string | null;
  /** Block the learner is looking at, so the tutor can answer about it. */
  blockId?: string | null;
  /** The agent task each turn starts. The lesson tutor is the default. */
  taskType?: "learner_chat" | "home_chat";
  /** The thread a turn belongs to; sent with each turn when set. */
  conversationId?: string;
  /**
   * The stored turns of the thread. A new reference replaces the messages, so
   * callers pass a memoized array.
   */
  initialMessages?: ChatMessage[];
  /**
   * Called once when a turn ends: `ok` is true when an answer arrived. It is not called
   * for a turn whose thread was replaced or whose surface was unmounted.
   */
  onSettled?: (result: { ok: boolean }) => void;
}

/** What one `send` may change about its turn. */
export interface SendOptions {
  /** The block the turn is about. `null` sends none; left out, the context block is used. */
  blockId?: string | null;
  /** Marks a turn the lesson flow started itself: `adapt` after a missed question, `start` to open a lesson. */
  turn?: "adapt" | "start";
  /**
   * A quiz submit. `draft` is the plain-text fallback for the turn's message; the
   * structured turn rides in `inputs.user_turn` for a backend that reads it.
   */
  quizAnswers?: QuizAnswersTurn;
}

interface AgentEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

interface EventsResponse {
  events: AgentEvent[];
  next_seq: number;
  done: boolean;
}

interface TaskView {
  state: string;
  output: { text?: string } | null;
  error_code: string | null;
}

// Fast enough that streamed answer chunks land as a flow, not in 3/4-second
// jumps. The events endpoint is a cheap cursor read.
const POLL_INTERVAL = 300;
// The task row is committed when the request's session closes, which happens after the
// 202 has been sent, so the first poll can arrive before the row is readable. Retrying a
// 404 for a bounded window hides that gap instead of failing a turn the agent is running.
const TASK_VISIBILITY_RETRIES = 8;

/** The `ask_user` payload as a card. Empty or unknown options are dropped. */
function readQuestion(payload: AgentEvent["payload"]): AskUserQuestion | null {
  const text = typeof payload.question === "string" ? payload.question.trim() : "";
  if (!text) return null;
  const options = Array.isArray(payload.options)
    ? payload.options
        .filter((option): option is string => typeof option === "string" && !!option.trim())
        .map(option => option.trim())
        .slice(0, 5)
    : [];
  return { text, options };
}

/**
 * A card is answerable only while it is the newest message. Anything after it —
 * the learner's answer, a later turn, or a restored thread — closes it, so a
 * stale card cannot send a second answer.
 */
function closeQuestions(messages: ChatMessage[]): ChatMessage[] {
  const last = messages.length - 1;
  return messages.map((message, index) =>
    message.question && index < last ? { ...message, answered: true } : message,
  );
}

export function useLearnerChat(context: ChatContext = {}) {
  const { t } = useTranslation();
  const { conversationId, initialMessages } = context;
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    closeQuestions(initialMessages ?? []),
  );
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<ChatActivity | null>(null);
  const [error, setError] = useState("");
  // The thread the messages belong to. A change is applied during render, so
  // the stored turns replace the old ones without a frame of the previous thread.
  const [thread, setThread] = useState({ conversationId, initialMessages });
  if (thread.conversationId !== conversationId || thread.initialMessages !== initialMessages) {
    setThread({ conversationId, initialMessages });
    setMessages(closeQuestions(initialMessages ?? []));
    setError("");
    setBusy(false);
    setActivity(null);
  }

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The live event stream, when one is open. Aborting it is what stops a turn
  // whose thread was replaced or whose surface unmounted.
  const stream = useRef<AbortController | null>(null);
  // The task's error event may arrive in an earlier poll than `done`; keep it
  // for the turn so the failure is not lost between polls.
  const turnError = useRef(false);
  // An ask_user event ends the turn even when the job has not reported `done`:
  // the tool's contract says the learner's answer starts a new turn.
  const turnQuestion = useRef(false);
  // Highest event seq applied per task. A cursor replay or a retried read must
  // never append the same answer chunk twice.
  const seenSeq = useRef<Record<string, number>>({});
  // The current turn's activity, built by the shared reducer from the same
  // events on both transports, so a replay renders the same timeline.
  const turnTimeline = useRef<ChatActivityItem[]>([]);
  // The answer as it stands. `content` replaces it once deltas have streamed;
  // without deltas it appends, which is what an older backend sends.
  const answerText = useRef("");
  const sawDelta = useRef(false);
  const active = useRef(true);
  // Bumped whenever the thread is replaced, so a turn still in flight from the
  // previous thread cannot write its answer into the new one.
  const generation = useRef(0);
  // The current turn's context is read at send time, so a learner scrolling to
  // another block does not re-create the send callback or reset the thread.
  const contextRef = useRef(context);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  useEffect(() => {
    generation.current += 1;
    turnError.current = false;
    turnQuestion.current = false;
    turnTimeline.current = [];
    answerText.current = "";
    sawDelta.current = false;
    stream.current?.abort();
    stream.current = null;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, [conversationId, initialMessages]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stream.current?.abort();
      stream.current = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function stopStream() {
    stream.current?.abort();
    stream.current = null;
  }

  function stopPolling() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }

  function isCurrent(turnGeneration: number) {
    return active.current && turnGeneration === generation.current;
  }

  function appendAnswer(taskId: string, text: string) {
    setMessages(previous => {
      const key = `${taskId}:stream`;
      const index = previous.findIndex(message => message.key === key);
      if (index !== -1) {
        const copy = [...previous];
        copy[index] = { ...copy[index], content: `${copy[index].content}${text}` };
        return closeQuestions(copy);
      }
      return closeQuestions([...previous, { key, role: "ai", content: text }]);
    });
  }

  /** The authoritative final text replaces what the deltas built. */
  function replaceAnswer(taskId: string, text: string) {
    setMessages(previous => {
      const key = `${taskId}:stream`;
      const index = previous.findIndex(message => message.key === key);
      if (index === -1) {
        return closeQuestions([...previous, { key, role: "ai", content: text }]);
      }
      const copy = [...previous];
      copy[index] = { ...copy[index], content: text };
      return closeQuestions(copy);
    });
  }

  /**
   * The turn's activity, attached to its assistant message. A turn whose first
   * event is a tool call starts its message here, so the work is visible before
   * any answer text exists.
   */
  function setTimeline(taskId: string, items: ChatActivityItem[]) {
    setMessages(previous => {
      const key = `${taskId}:stream`;
      const index = previous.findIndex(message => message.key === key);
      if (index !== -1) {
        const copy = [...previous];
        copy[index] = { ...copy[index], timeline: items };
        return closeQuestions(copy);
      }
      return closeQuestions([...previous, { key, role: "ai", content: "", timeline: items }]);
    });
  }

  /** The staged change joins the turn's own message, so the card sits under the text the agent wrote. */
  function setProposal(taskId: string, proposal: ChatProposal) {
    setMessages(previous => {
      const key = `${taskId}:stream`;
      const index = previous.findIndex(message => message.key === key);
      if (index !== -1) {
        const copy = [...previous];
        copy[index] = { ...copy[index], proposal, proposalReady: false };
        return closeQuestions(copy);
      }
      return closeQuestions([
        ...previous,
        { key, role: "ai", content: "", proposal, proposalReady: false },
      ]);
    });
  }

  /** Changes the turn's own message, creating it first when the turn has not written one yet. */
  function attachToTurn(taskId: string, change: (message: ChatMessage) => ChatMessage) {
    setMessages(previous => {
      const key = `${taskId}:stream`;
      const index = previous.findIndex(message => message.key === key);
      if (index !== -1) {
        const copy = [...previous];
        copy[index] = change(copy[index]);
        return closeQuestions(copy);
      }
      return closeQuestions([...previous, change({ key, role: "ai", content: "" })]);
    });
  }

  /** The turn is stored: its proposals can be accepted or rejected now. */
  function readyProposals(taskId: string) {
    setMessages(previous =>
      previous.some(message => message.key === `${taskId}:stream` && message.proposal)
        ? previous.map(message =>
            message.key === `${taskId}:stream` && message.proposal
              ? { ...message, proposalReady: true }
              : message,
          )
        : previous,
    );
  }

  /** A failed turn stored nothing, so a card staged during it has nothing to accept. */
  function dropProposals(taskId: string) {
    setMessages(previous =>
      previous.some(message => message.key === `${taskId}:stream` && message.proposal)
        ? previous.map(message =>
            message.key === `${taskId}:stream` && message.proposal
              ? { ...message, proposal: undefined, proposalReady: undefined }
              : message,
          )
        : previous,
    );
  }

  function appendQuestion(taskId: string, question: AskUserQuestion) {
    setMessages(previous => {
      const key = `${taskId}:ask`;
      const last = previous[previous.length - 1];
      if (last?.role === "ai" && last.key === key) {
        return closeQuestions([...previous.slice(0, -1), { ...last, question }]);
      }
      // The question is also the content, so a surface that does not render the
      // card still shows the question instead of an empty bubble.
      return closeQuestions([...previous, { key, role: "ai", content: question.text, question }]);
    });
  }

  /**
   * Puts a quiz card on the turn: the card sits under the agent's text, like a
   * proposal. The turn's message is created first when the turn has no text yet.
   */
  function attachQuiz(taskId: string, quiz: ChatQuiz) {
    attachToTurn(taskId, message => ({ ...message, quiz }));
  }

  /** The verdicts belong to the card they grade, which may sit in an earlier turn. */
  function attachQuizResult(result: QuizResult) {
    setMessages(previous =>
      previous.some(message => message.quiz?.card.quiz_id === result.quiz_id)
        ? previous.map(message =>
            message.quiz?.card.quiz_id === result.quiz_id
              ? { ...message, quiz: { ...message.quiz, result, failed: false } }
              : message,
          )
        : previous,
    );
  }

  /** A submitted quiz whose turn ended without a verdict cannot be checked; the card says so. */
  function failUngradedQuizzes() {
    setMessages(previous =>
      previous.some(message => message.quiz?.answers && !message.quiz.result && !message.quiz.failed)
        ? previous.map(message =>
            message.quiz?.answers && !message.quiz.result && !message.quiz.failed
              ? { ...message, quiz: { ...message.quiz, failed: true } }
              : message,
          )
        : previous,
    );
  }

  /**
   * The learner submits a quiz card: it locks at once, and the answers go out as the
   * next turn. Only a card that is not already submitted is locked.
   */
  function submitQuiz(quizId: string, answers: QuizAnswer[], summary: string) {
    setMessages(previous =>
      previous.map(message =>
        message.quiz?.card.quiz_id === quizId && !message.quiz.answers
          ? { ...message, quiz: { ...message.quiz, answers } }
          : message,
      ),
    );
    void send(summary, { quizAnswers: { type: "quiz_answers", quiz_id: quizId, answers } });
  }

  function fail(caught?: unknown) {
    const limitReached =
      caught instanceof PlatformApiError &&
      (caught.status === 429 || caught.code === "rate_limited");
    setError(
      limitReached
        ? t("You have reached the tutor limit for now. Try again later.")
        : t("The tutor could not answer. Please retry."),
    );
    setBusy(false);
    setActivity(null);
    contextRef.current.onSettled?.({ ok: false });
  }

  /**
   * A finished task that published no `content` event still has its answer on the row.
   * Resolves whether an answer was found.
   */
  async function readStoredAnswer(taskId: string, turnGeneration: number) {
    try {
      const task = await platformFetch<TaskView>(`/agent/tasks/${encodeURIComponent(taskId)}`);
      if (!isCurrent(turnGeneration)) return false;
      const text = task.output?.text?.trim();
      if (task.state === "succeeded" && text) {
        appendAnswer(taskId, text);
        return true;
      }
    } catch {
      // The empty answer is already visible as a finished turn; nothing to add.
    }
    return false;
  }

  /**
   * Applies one page of events and returns the answer text so far. A replayed
   * seq is dropped here, so the stream and the poll can overlap without
   * duplicating a chunk, a tool row or a line of reasoning.
   */
  function applyEvents(taskId: string, events: AgentEvent[]) {
    let nextActivity: ChatActivity | null = null;
    let question: AskUserQuestion | null = null;
    let proposal: ChatProposal | null = null;
    let quiz: ChatQuiz | null = null;
    const quizResults: QuizResult[] = [];
    let timelineChanged = false;
    const navigations: ChatNavigation[] = [];
    let remembered: ChatRemembered[] | null = null;
    for (const event of events) {
      if (event.seq <= (seenSeq.current[taskId] ?? 0)) continue;
      seenSeq.current[taskId] = event.seq;

      const timeline = turnTimeline.current;
      const next = applyActivityEvent(timeline, event);
      if (next !== timeline) {
        turnTimeline.current = next;
        timelineChanged = true;
      }

      const text = typeof event.payload.text === "string" ? event.payload.text : "";
      if (event.type === "error") turnError.current = true;
      if (event.type === "content" && text) {
        if (sawDelta.current) {
          // The final content event is the whole answer, not one more append.
          answerText.current = text;
          replaceAnswer(taskId, text);
        } else {
          answerText.current += text;
          appendAnswer(taskId, text);
        }
        nextActivity = { kind: "writing" };
      } else if (event.type === "content_delta" && text) {
        sawDelta.current = true;
        answerText.current += text;
        appendAnswer(taskId, text);
        nextActivity = { kind: "writing" };
      } else if (event.type === "thinking") {
        nextActivity = { kind: "thinking" };
      } else if (event.type === "tool_call") {
        // Keep the tool on screen until text arrives: a result often lands in the
        // same page as its call, and flipping back to "Thinking" would hide it.
        nextActivity = { kind: "tool", name: typeof event.payload.name === "string" ? event.payload.name : "" };
      } else if (event.type === "ask_user") {
        question = readQuestion(event.payload) ?? question;
      } else if (event.type === "proposal") {
        proposal = readProposal(event.payload) ?? proposal;
      } else if (event.type === "quiz") {
        const card = readQuizCard(event.payload);
        if (card) quiz = { card, enrollmentId: contextRef.current.enrollmentId ?? null };
      } else if (event.type === "quiz_result") {
        const result = readQuizResult(event.payload);
        if (result) quizResults.push(result);
      } else if (event.type === "navigate") {
        const navigation = readNavigation(event.payload);
        if (navigation) navigations.push(navigation);
      } else if (event.type === "remembered") {
        const facts = readRemembered((event.payload as { items?: unknown }).items);
        if (facts.length) remembered = facts;
      }
    }
    if (nextActivity) setActivity(nextActivity);
    if (timelineChanged) setTimeline(taskId, turnTimeline.current);
    if (proposal) setProposal(taskId, proposal);
    if (quiz) attachQuiz(taskId, quiz);
    for (const result of quizResults) attachQuizResult(result);
    if (navigations.length) {
      attachToTurn(taskId, message => ({
        ...message,
        navigations: [
          ...(message.navigations ?? []),
          ...navigations.filter(
            item =>
              !(message.navigations ?? []).some(
                known => known.kind === item.kind && known.id === item.id,
              ),
          ),
        ],
      }));
    }
    if (remembered) {
      const facts = remembered;
      attachToTurn(taskId, message => ({ ...message, remembered: facts }));
    }
    if (question) {
      // Appended after the text so the card stays below what the agent said
      // before asking, whatever order the events arrived in.
      appendQuestion(taskId, question);
      turnQuestion.current = true;
    }
    return answerText.current;
  }

  /** The turn is complete on the server: settle busy, error or answered. */
  async function finishTurn(taskId: string, text: string, turnGeneration: number) {
    // A submitted quiz whose verdicts did not arrive by the time the turn ended is marked failed.
    failUngradedQuizzes();
    if (turnQuestion.current) {
      // The question ended the turn. No stored output is read and the owner is not
      // told an answer arrived; the learner's answer starts the next task.
      // A change staged before the question is stored with the task, so it is decidable.
      readyProposals(taskId);
      setBusy(false);
      setActivity(null);
      return;
    }
    if (turnError.current) {
      // A failed task can finish with no answer; surface it instead of leaving
      // the turn looking complete.
      dropProposals(taskId);
      fail();
      return;
    }
    readyProposals(taskId);
    setBusy(false);
    setActivity(null);
    const answered = text ? true : await readStoredAnswer(taskId, turnGeneration);
    if (isCurrent(turnGeneration)) contextRef.current.onSettled?.({ ok: answered });
  }

  async function poll(taskId: string, seq: number, turnGeneration: number, misses = 0) {
    try {
      const result = await platformFetch<EventsResponse>(
        `/agent/tasks/${encodeURIComponent(taskId)}/events?after_seq=${seq}`,
      );
      if (!isCurrent(turnGeneration)) return;
      const text = applyEvents(taskId, result.events);
      if (turnQuestion.current) {
        await finishTurn(taskId, text, turnGeneration);
        return;
      }
      if (!result.done) {
        timer.current = setTimeout(
          () => void poll(taskId, result.next_seq, turnGeneration),
          POLL_INTERVAL,
        );
        return;
      }
      await finishTurn(taskId, text, turnGeneration);
    } catch (caught) {
      if (!isCurrent(turnGeneration)) return;
      if (
        caught instanceof PlatformApiError &&
        caught.status === 404 &&
        misses < TASK_VISIBILITY_RETRIES
      ) {
        timer.current = setTimeout(
          () => void poll(taskId, seq, turnGeneration, misses + 1),
          POLL_INTERVAL,
        );
        return;
      }
      fail(caught);
    }
  }

  /**
   * Reads the task over SSE first. Any failure — an older backend, a proxy that
   * buffers the stream, a dropped connection, the stream's own deadline — resumes
   * through `poll`, which is the transport this hook had before streaming.
   */
  async function streamTurn(taskId: string, turnGeneration: number) {
    const controller = new AbortController();
    stream.current = controller;
    let text = "";
    let seq = 0;
    let complete = false;
    let misses = 0;
    try {
      while (isCurrent(turnGeneration)) {
        try {
          const outcome = await readTaskEventStream(
            taskId,
            0,
            event => {
              if (!isCurrent(turnGeneration)) return;
              if (event.seq > seq) seq = event.seq;
              text = applyEvents(taskId, [event]);
              // The question ends the turn; stop the stream instead of waiting for
              // the worker to publish `done`.
              if (turnQuestion.current) controller.abort();
            },
            controller.signal,
          );
          seq = outcome.nextSeq;
          complete = outcome.done;
          break;
        } catch (caught) {
          if (!isCurrent(turnGeneration)) return;
          // The task row commits after the 202 is sent, so the stream can 404 for a
          // moment, exactly like the first poll. Retry the stream, then fall back.
          if (
            caught instanceof PlatformApiError &&
            caught.status === 404 &&
            misses < TASK_VISIBILITY_RETRIES
          ) {
            misses += 1;
            await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL));
            continue;
          }
          break;
        }
      }
    } finally {
      if (stream.current === controller) stream.current = null;
    }
    if (!isCurrent(turnGeneration)) return;
    if (turnQuestion.current) {
      await finishTurn(taskId, text, turnGeneration);
      return;
    }
    if (complete) {
      await finishTurn(taskId, text, turnGeneration);
      return;
    }
    await poll(taskId, seq, turnGeneration);
  }

  async function send(draft: string, options: SendOptions = {}) {
    const message = draft.trim();
    if (!message || busy) return;
    const {
      enrollmentId,
      lessonId,
      taskType = "learner_chat",
      conversationId: thread,
    } = contextRef.current;
    const blockId = "blockId" in options ? options.blockId : contextRef.current.blockId;
    const turnGeneration = generation.current;
    setError("");
    turnError.current = false;
    turnQuestion.current = false;
    turnTimeline.current = [];
    answerText.current = "";
    sawDelta.current = false;
    setBusy(true);
    setActivity({ kind: "thinking" });
    setMessages(previous =>
      closeQuestions([
        ...previous,
        { key: `user-${newId()}`, role: "user", content: message },
      ]),
    );
    const inputs: Record<string, unknown> = { message };
    if (enrollmentId) inputs.enrollment_id = enrollmentId;
    if (lessonId) inputs.lesson_id = lessonId;
    if (blockId) inputs.block_ids = [blockId];
    if (options.turn) inputs.turn = options.turn;
    if (options.quizAnswers) inputs.user_turn = options.quizAnswers;
    if (thread) inputs.conversation_id = thread;
    try {
      const task = await platformFetch<{ id: string }>("/agent/tasks", {
        method: "POST",
        idempotencyKey: newId(),
        body: { task_type: taskType, inputs },
      });
      if (!isCurrent(turnGeneration)) return;
      await streamTurn(task.id, turnGeneration);
    } catch (caught) {
      if (!isCurrent(turnGeneration)) return;
      fail(caught);
    }
  }

  function reset() {
    generation.current += 1;
    turnError.current = false;
    turnQuestion.current = false;
    turnTimeline.current = [];
    answerText.current = "";
    sawDelta.current = false;
    stopPolling();
    stopStream();
    setMessages([]);
    setError("");
    setBusy(false);
    setActivity(null);
  }

  return { messages, busy, activity, error, send, submitQuiz, reset };
}
