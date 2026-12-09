"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { readStoredQuestion } from "@/features/learner-home/question";
import type { LessonThreadView } from "@/features/learner-home/types";
import { platformFetch } from "@/shared/api/platform";
import { readQuizCard, readQuizResult } from "@/shared/chat/quiz";
import { activityRows } from "@/shared/chat/storedActivity";

import type { StoredTurn } from "./thread";

export interface LessonThreadModel {
  status: "loading" | "ready" | "error";
  turns: StoredTurn[];
  /** Reads the stored turns again. Resolves `true` when the read worked; the old turns stay when it did not. */
  refresh: () => Promise<boolean>;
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

async function fetchTurns(enrollmentId: string, lessonId: string): Promise<StoredTurn[]> {
  const view = await platformFetch<LessonThreadView>(
    `/agent/lesson-threads/${encodeURIComponent(enrollmentId)}/${encodeURIComponent(lessonId)}`,
  );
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
      const turns = await fetchTurns(enrollmentId, lessonId);
      if (!mounted.current || currentKey.current !== startedFor) return false;
      setState({ key: startedFor, status: "ready", turns });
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
