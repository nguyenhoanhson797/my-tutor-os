/**
 * A fake backend for the lesson thread specs: one enrolled lesson with sections and two
 * questions, the settings and thread endpoints, and a tutor that answers every turn.
 */

import type { LessonActivityRowView } from "@/features/learner-home/types";

export type Init = { method?: string; body?: unknown };
export type Call = { path: string; init?: Init };

export const blocks = [
  { id: "h1", type: "heading", schemaVersion: 1, data: { text: "Angles", level: 2 } },
  { id: "r1", type: "rich_text", schemaVersion: 1, data: { markdown: "Two angles add to 90 degrees." } },
  {
    id: "q1",
    type: "quiz.single_choice",
    schemaVersion: 1,
    data: {
      prompt: "Which pair is complementary?",
      options: [
        { id: "a", text: "45 and 45" },
        { id: "b", text: "60 and 120" },
      ],
    },
  },
  { id: "h2", type: "heading", schemaVersion: 1, data: { text: "Triangles", level: 2 } },
  { id: "r2", type: "rich_text", schemaVersion: 1, data: { markdown: "Triangles have three sides." } },
  {
    id: "q2",
    type: "quiz.true_false",
    schemaVersion: 1,
    data: { prompt: "Supplementary angles add to 180 degrees." },
  },
];

export const release = (lessonBlocks: unknown[]) => ({
  id: "rel1",
  course_id: "c1",
  title: "Geometry Start",
  description: "",
  release_number: 1,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Angles",
      position: 1,
      lessons: [
        { id: "l1", title: "Angles", position: 1, blocks: lessonBlocks },
        { id: "l2", title: "Triangles", position: 2, blocks: [] },
      ],
    },
  ],
});

export const passedAttempt = {
  id: "a1",
  block_id: "q1",
  attempt_number: 1,
  score: 1,
  max_score: 1,
  passed: true,
  feedback: { message: "Correct", correct: true, explanation: "Complementary pairs total 90." },
};

export interface StoredTurnView {
  task_id: string;
  anchor_block_id: string | null;
  message: string;
  reply: string;
  remembered: { category: string; text: string }[];
  turn: "chat" | "adapt" | "start";
  created_at: string;
  ask_user?: { question: string; options: string[]; closed?: boolean };
  /** The card the turn presented, as the thread view returns it. */
  quiz?: unknown;
  /** The grades the turn produced, as the thread view returns them. */
  quiz_results?: unknown[];
  /** The timeline rows the server reduced from the turn's log, as the thread view returns them. */
  activity?: LessonActivityRowView[];
}

export interface BackendOptions {
  lead?: "lead_every_section" | "kick_off_each_lesson" | "only_when_asked";
  view?: "lesson" | "tutor";
  settingsFail?: boolean;
  available?: boolean;
  lessonId?: string;
  lessonBlocks?: unknown[];
  completed?: string[];
  resumeBlockId?: string | null;
  turns?: StoredTurnView[];
  /** Whether the next attempt passes. Defaults to a pass. */
  passes?: boolean;
  /** A promise the progress write waits for, to hold the thread busy. */
  progressGate?: Promise<void>;
  /** Makes starting a tutor task fail. */
  tasksFail?: boolean;
  /** The event log of a task, keyed by task id; defaults to a plain content event. */
  taskEvents?: (taskId: string) => unknown[] | undefined;
  /**
   * Serve the lesson bootstrap aggregate (item 472 slice 2). Default off: a spec without it
   * sees a server that has no such route (404) and the individual-read fallback.
   */
  bootstrap?: boolean;
  /** Replaces keys of the aggregate answer, e.g. `{attempts: null}` for a failed domain. */
  bootstrapOverrides?: Record<string, unknown>;
}

export function createBackend(options: BackendOptions = {}) {
  const lessonId = options.lessonId ?? "l1";
  const lessonBlocks = options.lessonBlocks ?? blocks;
  const calls: Call[] = [];
  const noteTexts: Record<string, string> = {};
  const state = {
    lead: options.lead ?? "kick_off_each_lesson",
    view: options.view ?? "lesson",
    turns: [...(options.turns ?? [])],
    attempt: 0,
    attempts: [] as unknown[],
    tasks: 0,
    tasksFail: options.tasksFail ?? false,
    passes: options.passes ?? true,
  };

  const readerFor = (id: string) => ({
    enrollment_id: "e1",
    release_id: "rel1",
    lesson: { id, title: id === "l1" ? "Angles" : "Triangles", position: 1, blocks: lessonBlocks },
    asset_refs: [],
    progress: {
      completed_block_ids: options.completed ?? [],
      resume_block_id: options.resumeBlockId ?? null,
      practice_state: {},
    },
    assessment_policy: { max_attempts: 2, feedback: "immediate" },
  });
  const reader = readerFor(lessonId);

  const api: Record<string, unknown> = {
    id: "e1",
    release_id: "rel1",
    course_id: "c1",
    learner_id: "u1",
    status: "active",
    resume_lesson_id: lessonId,
    completed_lesson_ids: [],
    progress_percent: 40,
  };
  // No note is written in the fake backend, as the real one answers for a block never
  // written: a read returns an empty note, and the aggregate carries written notes only.
  // Every block's note reads as the note of that block.
  const writtenNote = (blockId: string) => ({
    enrollment_id: "e1",
    block_id: blockId,
    text: blockId in noteTexts ? noteTexts[blockId] : `Private note on ${blockId}`,
    reflection: "",
    bookmarked: false,
    updated_at: blockId in noteTexts ? "2026-11-07T10:00:00Z" : null,
  });
  // The fake learner has written about one block, so the aggregate's notes map carries that
  // one: a map entry is what the page draws without a note read (item 472 slice 2).
  const bootstrap = (id: string): Record<string, unknown> => ({
    enrollment: { ...api },
    release: release(lessonBlocks),
    lesson: readerFor(id),
    attempts: { items: state.attempts, next_cursor: null },
    notes: { h1: writtenNote("h1") },
    thread: { conversation_id: "thread-1", turns: state.turns },
    lesson_settings: { view: state.view, lead: state.lead },
    ...(options.bootstrapOverrides ?? {}),
  });

  async function respond(path: string, init?: Init): Promise<unknown> {
    calls.push({ path, init });
    const base = path.split("?")[0];
    const method = init?.method ?? "GET";
    const bootstrapMatch = /^\/enrollments\/e1\/lessons\/([^/]+)\/bootstrap$/.exec(base);
    if (options.bootstrap && bootstrapMatch) {
      return bootstrap(decodeURIComponent(bootstrapMatch[1]));
    }
    if (base === "/enrollments/e1") return api;
    if (base === "/releases/rel1") return release(lessonBlocks);
    if (base === `/enrollments/e1/lessons/${lessonId}`) return reader;
    if (base === "/enrollments/e1/attempts" && method === "POST") {
      state.attempt += 1;
      const body = init?.body as { block_id: string };
      const passed = state.passes;
      const graded = {
        ...passedAttempt,
        id: `a${state.attempt}`,
        block_id: body.block_id,
        attempt_number: state.attempt,
        score: passed ? 1 : 0,
        passed,
        feedback: passed
          ? passedAttempt.feedback
          : { message: "Not quite", correct: false, explanation: "Check the definition." },
      };
      // A graded attempt is part of the lesson's history, so a later bootstrap carries it.
      state.attempts.push({ ...graded, lesson_id: lessonId, release_id: "rel1", enrollment_id: "e1" });
      return graded;
    }
    if (base === "/enrollments/e1/attempts") return { items: [], next_cursor: null };
    if (base === "/enrollments/e1/progress" && method === "PUT") {
      await options.progressGate;
      const body = (init?.body ?? {}) as { completed_block_ids?: string[] };
      return {
        completed_block_ids: body.completed_block_ids ?? [],
        completed_lesson_ids: [],
        progress_percent: 50,
        resume_lesson_id: lessonId,
        practice_state: {},
      };
    }
    if (base === "/agent/status") {
      return { available: options.available ?? true, reason: null, model: "test-model" };
    }
    const noteMatch = /^\/enrollments\/e1\/notes\/(.+)$/.exec(base);
    if (noteMatch) {
      const blockId = decodeURIComponent(noteMatch[1]);
      if (method === "PUT") {
        const body = init?.body as { text?: string } | undefined;
        noteTexts[blockId] = body?.text ?? "";
      }
      return writtenNote(blockId);
    }
    if (base === "/lesson-settings" && method === "GET") {
      if (options.settingsFail) throw new Error("settings down");
      return { view: state.view, lead: state.lead };
    }
    if (base === "/lesson-settings" && method === "PUT") {
      const patch = init?.body as { view?: "lesson" | "tutor"; lead?: typeof state.lead };
      if (patch.view) state.view = patch.view;
      if (patch.lead) state.lead = patch.lead;
      return { view: state.view, lead: state.lead };
    }
    if (base === `/agent/lesson-threads/e1/${lessonId}`) {
      return { conversation_id: "thread-1", turns: state.turns };
    }
    if (base === "/agent/tasks" && method === "POST") {
      if (state.tasksFail) throw new Error("tutor down");
      state.tasks += 1;
      const inputs = (init?.body as { inputs: Record<string, unknown> }).inputs;
      const blockIds = (inputs.block_ids as string[] | undefined) ?? [];
      const taskId = `task${state.tasks}`;
      // The server keeps a turn's card and grades on the turn itself. The fake copies them from
      // the events this turn's log carries, so a stored turn reads back the same way.
      const logged = options.taskEvents?.(taskId) ?? [];
      const card = logged.find(event => (event as { type?: unknown }).type === "quiz");
      const grades = logged
        .filter(event => (event as { type?: unknown }).type === "quiz_result")
        .map(event => (event as { payload: unknown }).payload);
      state.turns.push({
        task_id: taskId,
        anchor_block_id: blockIds[0] ?? null,
        message: String(inputs.message),
        reply: "Tutor reply.",
        remembered: [],
        turn: (inputs.turn as "adapt" | "start" | undefined) ?? "chat",
        created_at: `2026-11-07T10:0${state.tasks}:00Z`,
        ...(card ? { quiz: (card as { payload: unknown }).payload } : {}),
        ...(grades.length ? { quiz_results: grades } : {}),
      });
      return { id: `task${state.tasks}` };
    }
    if (/^\/agent\/tasks\/task\d+\/events$/.test(base)) {
      const taskId = base.split("/")[3];
      const events = options.taskEvents?.(taskId) ?? [
        { seq: 1, type: "content", payload: { text: "Tutor reply." } },
      ];
      return { events, next_seq: events.length + 1, done: true };
    }
    return {};
  }

  const callsTo = (path: string, method?: string) =>
    calls.filter(
      call => call.path.split("?")[0] === path && (method ? (call.init?.method ?? "GET") === method : true),
    );
  const tasks = () => callsTo("/agent/tasks", "POST");
  const taskInputs = (index: number) =>
    (tasks()[index]?.init?.body as { inputs: Record<string, unknown> } | undefined)?.inputs;
  const progressWrites = () => callsTo("/enrollments/e1/progress", "PUT");

  return { respond, calls, state, callsTo, tasks, taskInputs, progressWrites };
}
