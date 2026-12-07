"use client";

/**
 * One AI Assist quiz draft: start the task, follow its event log until the turn ends, and expose
 * Stop, Keep and Discard. The hook only moves requests and events; the panel decides what to draw.
 *
 * The one write path is `keep`: it accepts the staged proposal by id with the revision it was
 * staged against. Stop cancels the task and Discard discards the proposal; neither touches the
 * draft. A 409 from Keep is the lesson having moved on, reported as `stale` so the panel can say
 * so and offer to ask again — never a silent overwrite.
 *
 * The `proposal` event carries a summary, not the ops: the block content lives in the stored
 * proposal, which `GET /courses/{id}/proposals` returns. So an event names the proposal and the
 * hook then reads the stored one, because the preview renders the block itself from its op.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import {
  addedBlocks,
  isStaleConflict,
  limitOf,
  limitOfError,
  readAssistProposal,
  touchesLesson,
  type AssistLimit,
  type AssistProposal,
} from "./assistTask";

/** The rebuild plan's cadence for an agent task's event log. */
export const POLL_MS = 750;
/** A draft's log is bounded by its turn; more pages than this means a broken cursor. */
const MAX_PAGES = 40;

export type AssistPhase =
  | "idle"
  | "drafting"
  | "ready"
  | "keeping"
  | "kept"
  | "stale"
  | "discarded"
  | "failed"
  | "unfinished";

/** Agent availability from `GET /agent/status`: false is honest, never a guess. */
export interface AgentAvailability {
  available: boolean;
  reason: string | null;
  message: string;
  checked: boolean;
}

interface EventsPage {
  events?: { seq: number; type: string; payload?: Record<string, unknown> }[];
  next_seq?: number;
  done?: boolean;
}

interface TaskView {
  id: string;
  state?: string;
  error_code?: string | null;
}

interface ProposalView {
  id: string;
}

export interface AssistController {
  phase: AssistPhase;
  /** What the person asked, as it reads in the conversation. */
  asked: string | null;
  proposal: AssistProposal | null;
  /** The blocks the proposal adds, in op order: the content the preview renders. */
  blocks: Record<string, unknown>[];
  /** The limit that stopped the draft, when one did. */
  limit: AssistLimit | null;
  error: string | null;
  busy: boolean;
  start: (prompt: string) => Promise<void>;
  stop: () => Promise<void>;
  keep: () => Promise<void>;
  discard: () => Promise<void>;
  askAgain: () => Promise<void>;
  reset: () => Promise<void>;
}

const DRAFT_PROMPT = "Draft a quiz for this lesson";

function message(caught: unknown): string {
  return caught instanceof PlatformApiError
    ? caught.payload.message
    : "The AI builder could not be reached.";
}

/**
 * The availability read is one per mount of the panel. It never blocks editing: the panel
 * disables only its own input and says why.
 */
export function useAgentAvailability(): AgentAvailability {
  const [state, setState] = useState<AgentAvailability>({
    available: false,
    reason: null,
    message: "",
    checked: false,
  });
  useEffect(() => {
    let live = true;
    platformFetch<{ available?: boolean; reason?: string | null; message?: string }>("/agent/status")
      .then(status => {
        if (!live) return;
        setState({
          available: status?.available === true,
          reason: status?.reason ?? null,
          message: typeof status?.message === "string" ? status.message : "",
          checked: true,
        });
      })
      .catch(() => {
        if (!live) return;
        setState({
          available: false,
          reason: "unavailable",
          message: "AI assistance could not be reached. You can still build by hand.",
          checked: true,
        });
      });
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** Reads the stored proposal for this course and lesson, with its ops, or null. */
async function readStoredProposal(
  courseId: string,
  lessonId: string,
  proposalId?: string | null,
): Promise<AssistProposal | null> {
  const page = await platformFetch<{ items?: ProposalView[] }>(
    `/courses/${encodeURIComponent(courseId)}/proposals?status=pending`,
  );
  const items = Array.isArray(page?.items) ? page.items : [];
  const candidates = items
    .flatMap(item => {
      const next = readAssistProposal(item);
      return next ? [next] : [];
    })
    .filter(item => (proposalId ? item.id === proposalId : true));
  return (
    candidates.find(item => item.ops.length > 0 && touchesLesson(item, lessonId)) ?? null
  );
}

export function useAssistTask({
  courseId,
  lessonId,
  onKept,
}: {
  courseId: string;
  lessonId: string | null;
  /** Pulls the committed draft in place after Keep, the way the build strip does. */
  onKept?: () => void | Promise<void>;
}): AssistController {
  const [phase, setPhase] = useState<AssistPhase>("idle");
  const [asked, setAsked] = useState<string | null>(null);
  const [proposal, setProposal] = useState<AssistProposal | null>(null);
  const [limit, setLimit] = useState<AssistLimit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const live = useRef(true);
  const generation = useRef(0);
  const cursor = useRef(0);
  const taskId = useRef<string | null>(null);
  const staged = useRef<AssistProposal | null>(null);
  /** The proposal an event named, while its stored ops are still to be read. */
  const pendingProposalId = useRef<string | null>(null);
  /** The `blocks` summary the event carried; the list view does not repeat it. */
  const pendingPreview = useRef<AssistProposal["preview"]>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // A different lesson is a different draft: the previous one's proposal is not this lesson's to
  // decide. The first lesson is not a change, so a mount keeps its reconciled state.
  const previousLesson = useRef(lessonId);
  useEffect(() => {
    if (previousLesson.current === lessonId) return;
    previousLesson.current = lessonId;
    generation.current += 1;
    if (timer.current) clearTimeout(timer.current);
    staged.current = null;
    pendingProposalId.current = null;
    pendingPreview.current = null;
    taskId.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new lesson is a new draft, not a render-time derivation
    setPhase("idle");
    setAsked(null);
    setProposal(null);
    setLimit(null);
    setError(null);
  }, [lessonId]);

  /**
   * Adopt the stored proposal: it carries the ops, so the preview can render the blocks. An event
   * that names a proposal whose row is not committed yet is retried on the next tick.
   */
  const adopt = useCallback(
    async (turn: number) => {
      if (!lessonId) return false;
      const found = await readStoredProposal(courseId, lessonId, pendingProposalId.current);
      if (!live.current || generation.current !== turn) return false;
      if (!found) return false;
      // The list view carries the ops but not the summary; the event's summary is the one the
      // card draws, so keep it rather than showing none.
      const merged = found.preview ? found : { ...found, preview: pendingPreview.current };
      staged.current = merged;
      pendingProposalId.current = null;
      pendingPreview.current = null;
      setProposal(merged);
      setPhase("ready");
      return true;
    },
    [courseId, lessonId],
  );

  const applyPage = useCallback(
    (page: EventsPage): { finished: boolean; failedCode: string | null; named: boolean } => {
      let failedCode: string | null = null;
      let named = false;
      for (const event of page.events ?? []) {
        if (event.type === "proposal") {
          const next = readAssistProposal(event.payload);
          if (next) {
            // The event is the summary; the stored proposal is the content.
            pendingProposalId.current = next.id;
            pendingPreview.current = next.preview;
            named = true;
          }
        } else if (event.type === "error") {
          failedCode = typeof event.payload?.code === "string" ? event.payload.code : "failed";
        }
      }
      return { finished: page.done !== false, failedCode, named };
    },
    [],
  );

  const readPages = useCallback(
    async (id: string, turn: number) => {
      let failedCode: string | null = null;
      let named = false;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        if (!live.current || generation.current !== turn) return { finished: true, failedCode, named };
        const result = await platformFetch<EventsPage>(
          `/agent/tasks/${encodeURIComponent(id)}/events?after_seq=${cursor.current}`,
        );
        if (!live.current || generation.current !== turn) return { finished: true, failedCode, named };
        const outcome = applyPage(result ?? {});
        named = named || outcome.named;
        const batch = result?.events ?? [];
        const next = typeof result?.next_seq === "number" ? result.next_seq : cursor.current;
        if (next > cursor.current) cursor.current = next;
        if (outcome.failedCode) failedCode = outcome.failedCode;
        if (outcome.finished) return { finished: true, failedCode, named };
        if (!batch.length) return { finished: false, failedCode, named };
      }
      return { finished: false, failedCode, named };
    },
    [applyPage],
  );

  /**
   * The poll schedules itself, so it reaches itself through a ref rather than naming the
   * `useCallback` binding it is still being initialised with.
   */
  const tickRef = useRef<((id: string, turn: number) => Promise<void>) | null>(null);

  /** One poll: read the log, read the task, then decide whether the turn is over. */
  const tick = useCallback(
    async (id: string, turn: number) => {
      if (!live.current || generation.current !== turn) return;
      try {
        const pages = await readPages(id, turn);
        if (!live.current || generation.current !== turn) return;
        if (pendingProposalId.current || pages.named) {
          const adopted = await adopt(turn);
          if (!live.current || generation.current !== turn) return;
          if (adopted) return;
        }
        let state: string | undefined;
        let failedCode = pages.failedCode;
        try {
          const task = await platformFetch<TaskView>(`/agent/tasks/${encodeURIComponent(id)}`);
          state = task?.state;
          if (task?.error_code) failedCode = task.error_code;
        } catch {
          // The log is the record; a task view that cannot be read does not end the turn.
        }
        if (!live.current || generation.current !== turn || staged.current) return;
        const terminal = state === "succeeded" || state === "failed" || state === "cancelled";
        if (terminal || pages.finished) {
          // The row may commit in the same transaction that ends the job: try the list once more
          // before calling the draft unfinished.
          if (pendingProposalId.current && (await adopt(turn))) return;
          if (state === "failed" || state === "cancelled" || failedCode) {
            setLimit(limitOf(failedCode));
            setPhase("failed");
            return;
          }
          setPhase("unfinished");
          return;
        }
      } catch (caught) {
        if (!live.current || generation.current !== turn) return;
        if (caught instanceof PlatformApiError && caught.status === 404) {
          // A task the worker has not stored yet: the owner will see it on the next poll.
          timer.current = setTimeout(() => void tickRef.current?.(id, turn), POLL_MS);
          return;
        }
        setLimit(limitOfError(caught));
        setError(message(caught));
        setPhase("failed");
        return;
      }
      timer.current = setTimeout(() => void tickRef.current?.(id, turn), POLL_MS);
    },
    [adopt, readPages],
  );

  useEffect(() => {
    tickRef.current = tick;
  }, [tick]);

  const start = useCallback(
    async (prompt: string) => {
      if (!courseId || !lessonId) return;
      const turn = generation.current + 1;
      generation.current = turn;
      cursor.current = 0;
      staged.current = null;
      pendingProposalId.current = null;
      pendingPreview.current = null;
      if (timer.current) clearTimeout(timer.current);
      const text = prompt.trim();
      setAsked(text || DRAFT_PROMPT);
      setProposal(null);
      setLimit(null);
      setError(null);
      setBusy(true);
      setPhase("drafting");
      try {
        const task = await platformFetch<{ id: string }>("/agent/tasks", {
          method: "POST",
          idempotencyKey: globalThis.crypto.randomUUID(),
          body: {
            task_type: "assist_quiz",
            inputs: {
              course_id: courseId,
              lesson_id: lessonId,
              ...(text ? { prompt: text } : {}),
            },
          },
        });
        if (!live.current || generation.current !== turn) return;
        if (!task?.id) {
          setPhase("failed");
          setError("The AI builder did not start.");
          return;
        }
        taskId.current = task.id;
        void tick(task.id, turn);
      } catch (caught) {
        if (!live.current || generation.current !== turn) return;
        setLimit(limitOfError(caught));
        setError(message(caught));
        setPhase("failed");
      } finally {
        if (live.current && generation.current === turn) setBusy(false);
      }
    },
    [courseId, lessonId, tick],
  );

  const stop = useCallback(async () => {
    const id = taskId.current;
    generation.current += 1;
    if (timer.current) clearTimeout(timer.current);
    staged.current = null;
    pendingProposalId.current = null;
    pendingPreview.current = null;
    setProposal(null);
    setAsked(null);
    setError(null);
    setLimit(null);
    setPhase("idle");
    if (!id) return;
    // Cancelling the task is not a write to the draft: nothing is applied and nothing is saved.
    try {
      await platformFetch(`/agent/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    } catch {
      // The turn is already gone locally; a cancel that cannot be delivered writes nothing.
    }
  }, []);

  const keep = useCallback(async () => {
    const current = staged.current;
    if (!current || busy) return;
    setBusy(true);
    setPhase("keeping");
    try {
      await platformFetch(`/proposals/${encodeURIComponent(current.id)}/accept`, {
        method: "POST",
        revision: current.baseRevision > 0 ? current.baseRevision : undefined,
      });
      if (!live.current) return;
      setPhase("kept");
      // The draft now holds the blocks: pull it in place instead of remounting the editor.
      await onKept?.();
    } catch (caught) {
      if (!live.current) return;
      if (isStaleConflict(caught)) {
        setPhase("stale");
      } else {
        setError(message(caught));
        setPhase("ready");
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy, onKept]);

  const discard = useCallback(async () => {
    const current = staged.current;
    if (!current) {
      setPhase("idle");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await platformFetch(`/proposals/${encodeURIComponent(current.id)}/discard`, {
        method: "POST",
      });
      if (!live.current) return;
      staged.current = null;
      pendingProposalId.current = null;
      pendingPreview.current = null;
      setProposal(null);
      setAsked(null);
      setPhase("discarded");
    } catch (caught) {
      if (!live.current) return;
      // Discard writes nothing, so a failure leaves the draft decidable rather than lost.
      setError(message(caught));
      setPhase("ready");
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy]);

  const askAgain = useCallback(async () => {
    await start(asked ?? DRAFT_PROMPT);
  }, [asked, start]);

  const reset = useCallback(async () => {
    setAsked(null);
    setProposal(null);
    setLimit(null);
    setError(null);
    setPhase("idle");
  }, []);

  // Reconcile on mount: a pending proposal for this lesson (a reload, another tab) is shown
  // again as proposal ready, so a reload never loses a draft the person has not decided.
  useEffect(() => {
    if (!courseId || !lessonId) return undefined;
    let liveRead = true;
    const turn = generation.current;
    readStoredProposal(courseId, lessonId)
      .then(found => {
        if (!liveRead || !found || generation.current !== turn) return;
        setPhase(current => {
          if (current !== "idle" && current !== "discarded" && current !== "unfinished") {
            return current;
          }
          staged.current = found;
          taskId.current = found.id;
          setProposal(found);
          setAsked(found.summary || DRAFT_PROMPT);
          return "ready";
        });
      })
      .catch(() => {
        // A list that cannot be read leaves the panel idle; it never blocks editing.
      });
    return () => {
      liveRead = false;
    };
  }, [courseId, lessonId]);

  return {
    phase,
    asked,
    proposal,
    blocks: proposal ? addedBlocks(proposal) : [],
    limit,
    error,
    busy,
    start,
    stop,
    keep,
    discard,
    askAgain,
    reset,
  };
}
