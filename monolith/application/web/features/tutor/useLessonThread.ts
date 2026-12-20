"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { readStoredQuestion } from "@/features/learner-home/question";
import type { LessonThreadView } from "@/features/learner-home/types";
import { platformFetch } from "@/shared/api/platform";
import type { ChatActivityItem, ToolActivity, ToolKind } from "@/shared/chat/activity";
import { readQuizCard, readQuizResult } from "@/shared/chat/quiz";

import type { StoredTurn } from "./thread";

export interface LessonThreadModel {
  status: "loading" | "ready" | "error";
  turns: StoredTurn[];
  /** Reads the stored turns again. Resolves `true` when the read worked; the old turns stay when it did not. */
  refresh: () => Promise<boolean>;
}

// The server reduces a turn's event log into timeline rows and sends them with the turn, so a
// reload draws them from the thread read and never reads the log again. `activityRows` maps those
// wire rows back to the browser's row shape and skips anything malformed, so a bad row costs that
// row and nothing else. It lives with its only caller, not in shared/chat: the home surface shares
// that module for `activityFrom` and does not need this code in its first load.
const TOOL_KINDS: readonly ToolKind[] = ["read", "search", "skill", "memory", "propose", "mode", "ask", "other"];
const TOOL_STATUSES: readonly ToolActivity["status"][] = ["running", "ok", "failed"];

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function durationOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function toolRow(wire: Record<string, unknown>, key: string): ChatActivityItem | undefined {
  const label = text(wire.label);
  if (!label) return undefined;
  const kind = TOOL_KINDS.find(candidate => candidate === wire.kind) ?? "other";
  const status = TOOL_STATUSES.find(candidate => candidate === wire.status) ?? "ok";
  return {
    type: "tool",
    key,
    callId: text(wire.call_id) || key,
    name: text(wire.name),
    label,
    kind,
    args: text(wire.args),
    status,
    summary: text(wire.summary),
    durationMs: durationOf(wire.duration_ms),
  };
}

function activityRow(row: unknown): ChatActivityItem | undefined {
  if (!row || typeof row !== "object") return undefined;
  const wire = row as Record<string, unknown>;
  const key = text(wire.key);
  if (!key) return undefined;
  if (wire.type === "tool") return toolRow(wire, key);
  if (wire.type === "thinking") {
    const body = text(wire.text);
    return body.trim() ? { type: "thinking", key, text: body } : undefined;
  }
  if (wire.type === "status") {
    const code = text(wire.code);
    const body = text(wire.text);
    return code || body ? { type: "status", key, code, text: body } : undefined;
  }
  return undefined;
}

/** The timeline rows a stored turn carries, in order. Anything malformed is left out. */
function activityRows(payload: unknown): ChatActivityItem[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(row => {
    const item = activityRow(row);
    return item ? [item] : [];
  });
}

export function toStoredTurns(view: LessonThreadView): StoredTurn[] {
  return (Array.isArray(view?.turns) ? view.turns : []).map(turn => {
    // A question came back with the turn, so a reloaded thread draws its card;
    // the server's `closed` flag closes a card a later turn followed.
    const storedQuestion = readStoredQuestion(turn.ask_user);
    // The card and its grades come back in their stored wire shape; a malformed one is left out.
    const quiz = readQuizCard(turn.quiz);
    const grades = Array.isArray(turn.quiz_results) ? turn.quiz_results : [];
    const quizResults = grades.flatMap(item => {
      const result = readQuizResult(item);
      return result ? [result] : [];
    });
    // The timeline rows the server reduced from the turn's log; a turn with none has no rows.
    const activity = activityRows(turn.activity);
    return {
      taskId: turn.task_id,
      anchorBlockId: turn.anchor_block_id ?? null,
      message: turn.message,
      reply: turn.reply,
      remembered: Array.isArray(turn.remembered) ? turn.remembered : [],
      turn: turn.turn === "adapt" || turn.turn === "start" ? turn.turn : "chat",
      createdAt: turn.created_at,
      ...(activity.length ? { activity } : {}),
      ...(quiz ? { quiz: { card: quiz } } : {}),
      ...(quizResults.length ? { quizResults } : {}),
      ...(storedQuestion
        ? { question: storedQuestion.question, answered: storedQuestion.answered }
        : {}),
    };
  });
}

const threadPath = (enrollmentId: string, lessonId: string) =>
  `/agent/lesson-threads/${encodeURIComponent(enrollmentId)}/${encodeURIComponent(lessonId)}`;

/** The first read of a lesson rides the lesson bootstrap, like every other mount read. */
async function fetchTurns(enrollmentId: string, lessonId: string): Promise<StoredTurn[]> {
  const { readLessonBootstrap } = await import("@/features/learner-home/lessonBootstrap");
  const view = await readLessonBootstrap({
    enrollmentId,
    lessonId,
    section: "thread",
    read: () => platformFetch<LessonThreadView>(threadPath(enrollmentId, lessonId)),
    pick: bootstrap => bootstrap.thread as LessonThreadView,
  });
  return toStoredTurns(view);
}

/**
 * A fresh thread read that never reuses the lesson bootstrap's page-load answer. After a
 * turn settles the stored turns changed, and a reused snapshot would resolve "success"
 * with the thread as it was - which clears the live messages the stored turn replaces.
 */
async function fetchFreshTurns(enrollmentId: string, lessonId: string): Promise<StoredTurn[]> {
  const view = await platformFetch<LessonThreadView>(threadPath(enrollmentId, lessonId));
  return toStoredTurns(view);
}

type ThreadState = { key: string; status: "loading" | "ready" | "error"; turns: StoredTurn[] };

/** A failed read keeps turns already shown for this lesson; only a thread never read becomes an error. */
function keepOrFail(current: ThreadState, key: string): ThreadState {
  return current.key === key && current.status === "ready" ? current : { key, status: "error", turns: [] };
}

/** The tutor turns the server stored for one learner and lesson, oldest first. */
export function useLessonThread(enrollmentId: string, lessonId: string): LessonThreadModel {
  const key = `${enrollmentId}/${lessonId}`;
  const [state, setState] = useState<ThreadState>({ key, status: "loading", turns: [] });
  // Another lesson starts over as loading during render, so the old lesson's turns never show for it.
  if (state.key !== key) setState({ key, status: "loading", turns: [] });
  const mounted = useRef(true);
  // The lesson a read was started for; a read that finishes after a lesson change is dropped.
  const currentKey = useRef(key);

  useEffect(() => {
    currentKey.current = key;
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [key]);

  const refresh = useCallback(async () => {
    const startedFor = `${enrollmentId}/${lessonId}`;
    try {
      // A refresh follows a turn, so it never reuses the page-load bootstrap answer
      // (item 472 slice 2): it reads the stored thread directly, as the page did before.
      const turns = await fetchFreshTurns(enrollmentId, lessonId);
      if (!mounted.current || currentKey.current !== startedFor) return false;
      setState({ key: startedFor, status: "ready", turns });
      // The cached aggregate still holds the thread from before the turn; drop it so a
      // later mount within the reuse window does not draw the stale thread back.
      const { invalidateLessonBootstrap } = await import("@/features/learner-home/lessonBootstrap");
      invalidateLessonBootstrap(enrollmentId, lessonId);
      return true;
    } catch {
      if (mounted.current && currentKey.current === startedFor) {
        setState(current => keepOrFail(current, startedFor));
      }
      return false;
    }
  }, [enrollmentId, lessonId]);

  useEffect(() => {
    let active = true;
    fetchTurns(enrollmentId, lessonId).then(
      turns => {
        if (active) setState({ key, status: "ready", turns });
      },
      () => {
        if (active) setState(current => keepOrFail(current, key));
      },
    );
    return () => {
      active = false;
    };
  }, [enrollmentId, lessonId, key]);

  return { status: state.status, turns: state.turns, refresh };
}
