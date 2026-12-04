/**
 * The course build's events, reduced to what the "Building your course" panel shows.
 *
 * The build writes `status` events on its task stream, one code per change (see
 * docs/contracts/06-course-build.md). This module is a pure fold over the same append-only log the
 * chat reads, so a replayed build and a live one render the same. It never fetches and never
 * touches the DOM; the hook owns the polling.
 */

export const BUILD_AGENTS = [
  "orchestrator",
  "lesson-writer",
  "artifact-author",
  "quiz-author",
  "lesson-critic",
] as const;

export type BuildAgent = (typeof BUILD_AGENTS)[number];

export const LESSON_STATES = [
  "queued",
  "writing",
  "authoring_quiz",
  "reviewing",
  "revising",
  "done",
  "failed",
] as const;

export type LessonState = (typeof LESSON_STATES)[number];

export type BuildStatus = "idle" | "running" | "done" | "cancelled" | "failed";

export interface BuildLesson {
  lessonId: string;
  moduleId: string;
  title: string;
  state: LessonState;
  /** Set only on `failed`: a stable code such as `review_rejected` or `tokens_exhausted`. */
  reason: string | null;
  /** False on `done` when the budget ran out after blocks were staged: the critic was skipped. */
  reviewed: boolean;
  /** The limit a failed or unreviewed lesson hit, with the number it reached. */
  stop: LessonStop | null;
  blocks: number;
  needs: readonly string[];
}

/** Why a lesson stopped early: the code, and the number that was hit when the build sent one. */
export interface LessonStop {
  reason: string;
  used: number | null;
  limit: number | null;
  unit: string | null;
  /** `build` when the whole build's token total was spent, not one lesson's. */
  scope: string | null;
}

export interface BuildModule {
  moduleId: string;
  title: string;
  lessonIds: string[];
}

export interface BuildAgentState {
  state: "idle" | "working";
  lessonId: string | null;
  text: string;
}

export interface CourseBuildState {
  status: BuildStatus;
  courseId: string | null;
  concurrency: number;
  lessonCount: number;
  modules: BuildModule[];
  lessons: Record<string, BuildLesson>;
  agents: Record<BuildAgent, BuildAgentState>;
  usage: { tokens: number; costUsd: number; lessonsDone: number; lessonsTotal: number };
  doneCount: number;
  failedCount: number;
  /** A job-level error (the build could not run at all), when the log carries one. */
  errorCode: string | null;
}

/** One event as the task log carries it; only the fields the fold reads. */
export interface BuildEventLike {
  seq: number;
  type: string;
  payload?: Record<string, unknown>;
}

const CODE_PREFIX = "course_build.";
/** Plans and labels are bounded by the server; the cap keeps a bad log from filling the page. */
const MAX_LESSONS = 400;
const MAX_TEXT = 200;

export function initialBuildState(): CourseBuildState {
  const agents = Object.fromEntries(
    BUILD_AGENTS.map(agent => [agent, { state: "idle", lessonId: null, text: "" }]),
  ) as Record<BuildAgent, BuildAgentState>;
  return {
    status: "idle",
    courseId: null,
    concurrency: 0,
    lessonCount: 0,
    modules: [],
    lessons: {},
    agents,
    usage: { tokens: 0, costUsd: 0, lessonsDone: 0, lessonsTotal: 0 },
    doneCount: 0,
    failedCount: 0,
    errorCode: null,
  };
}

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function money(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function isLessonState(value: unknown): value is LessonState {
  return typeof value === "string" && (LESSON_STATES as readonly string[]).includes(value);
}

function isAgent(value: unknown): value is BuildAgent {
  return typeof value === "string" && (BUILD_AGENTS as readonly string[]).includes(value);
}

function recount(state: CourseBuildState): CourseBuildState {
  const lessons = Object.values(state.lessons);
  return {
    ...state,
    doneCount: lessons.filter(lesson => lesson.state === "done").length,
    failedCount: lessons.filter(lesson => lesson.state === "failed").length,
  };
}

/** Adds (or refreshes) a lesson under its module, in the order the plan gave. */
function upsertLesson(
  state: CourseBuildState,
  lesson: Omit<BuildLesson, "needs"> & { needs?: readonly string[] },
): CourseBuildState {
  const existing = state.lessons[lesson.lessonId];
  if (!existing && Object.keys(state.lessons).length >= MAX_LESSONS) return state;
  const nextLesson: BuildLesson = {
    ...existing,
    ...lesson,
    needs: lesson.needs ?? existing?.needs ?? [],
  };
  let modules = state.modules;
  const known = modules.find(module => module.moduleId === lesson.moduleId);
  if (!known) {
    modules = [...modules, { moduleId: lesson.moduleId, title: "", lessonIds: [lesson.lessonId] }];
  } else if (!known.lessonIds.includes(lesson.lessonId)) {
    modules = modules.map(module =>
      module.moduleId === lesson.moduleId
        ? { ...module, lessonIds: [...module.lessonIds, lesson.lessonId] }
        : module,
    );
  }
  return recount({
    ...state,
    modules,
    lessons: { ...state.lessons, [lesson.lessonId]: nextLesson },
  });
}

function started(state: CourseBuildState, payload: Record<string, unknown>): CourseBuildState {
  const plan = Array.isArray(payload.plan) ? payload.plan : [];
  let next: CourseBuildState = {
    ...initialBuildState(),
    status: "running",
    courseId: text(payload.course_id, 64) || null,
    concurrency: count(payload.concurrency),
    lessonCount: count(payload.lesson_count),
    usage: { ...initialBuildState().usage, lessonsTotal: count(payload.lesson_count) },
  };
  for (const entry of plan.slice(0, MAX_LESSONS)) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const lessonId = text(item.lesson_id, 64);
    const moduleId = text(item.module_id, 64);
    if (!lessonId || !moduleId) continue;
    const needs = Array.isArray(item.needs)
      ? item.needs.filter((need): need is string => typeof need === "string").slice(0, 4)
      : [];
    next = upsertLesson(next, {
      lessonId,
      moduleId,
      title: text(item.title),
      state: "queued",
      reason: null,
      reviewed: true,
      stop: null,
      blocks: 0,
      needs,
    });
    const group = next.modules.find(entryModule => entryModule.moduleId === moduleId);
    if (group && !group.title) {
      next = {
        ...next,
        modules: next.modules.map(entryModule =>
          entryModule.moduleId === moduleId
            ? { ...entryModule, title: text(item.module_title) }
            : entryModule,
        ),
      };
    }
  }
  return next;
}

function lessonChanged(
  state: CourseBuildState,
  payload: Record<string, unknown>,
): CourseBuildState {
  const lessonId = text(payload.lesson_id, 64);
  const moduleId = text(payload.module_id, 64);
  if (!lessonId || !moduleId || !isLessonState(payload.state)) return state;
  const previous = state.lessons[lessonId];
  const failed = payload.state === "failed";
  const unreviewed = payload.state === "done" && payload.reviewed === false;
  return upsertLesson(state, {
    lessonId,
    moduleId,
    title: previous?.title ?? "",
    state: payload.state,
    reason: failed ? text(payload.reason, 64) || "failed" : null,
    reviewed: !unreviewed,
    stop: failed
      ? stopOf(payload.reason, payload)
      : unreviewed
        ? stopOf(payload.review_skipped_reason, payload)
        : null,
    blocks: count(payload.blocks) || previous?.blocks || 0,
  });
}

/** The stop a lesson event carries: its code and, when sent, the number that was hit. */
function stopOf(code: unknown, payload: Record<string, unknown>): LessonStop {
  return {
    reason: text(code, 64) || "failed",
    used: typeof payload.used === "number" ? payload.used : null,
    limit: typeof payload.limit === "number" ? payload.limit : null,
    unit: text(payload.unit, 32) || null,
    scope: text(payload.scope, 32) || null,
  };
}

function agentChanged(state: CourseBuildState, payload: Record<string, unknown>): CourseBuildState {
  if (!isAgent(payload.agent)) return state;
  const working = payload.state === "working";
  return {
    ...state,
    agents: {
      ...state.agents,
      [payload.agent]: {
        state: working ? "working" : "idle",
        lessonId: working ? text(payload.lesson_id, 64) || null : null,
        text: working ? text(payload.text) : "",
      },
    },
  };
}

/**
 * Applies one event. Returns the same state for an event the build does not own, so a caller can
 * tell whether anything changed.
 */
export function applyBuildEvent(state: CourseBuildState, event: BuildEventLike): CourseBuildState {
  const payload = event.payload ?? {};
  if (event.type === "error") {
    const code = text(payload.code, 64);
    return code ? { ...state, status: "failed", errorCode: code } : state;
  }
  if (event.type !== "status") return state;
  const code = typeof payload.code === "string" ? payload.code : "";
  if (!code.startsWith(CODE_PREFIX)) return state;

  switch (code.slice(CODE_PREFIX.length)) {
    case "started":
      return started(state, payload);
    case "lesson":
      return lessonChanged(state, payload);
    case "agent":
      return agentChanged(state, payload);
    case "usage":
      return {
        ...state,
        usage: {
          tokens: count(payload.tokens),
          costUsd: money(payload.cost_usd),
          lessonsDone: count(payload.lessons_done),
          lessonsTotal: count(payload.lessons_total) || state.lessonCount,
        },
      };
    case "done": {
      // A build that committed no lesson failed, even though its terminal event is named done.
      // Reading the counts here (not only the job state) also corrects builds recorded before
      // the job learned to end failed: their event log already carries 0 done and N failed.
      const built = count(payload.lessons_done);
      const failedLessons = count(payload.lessons_failed);
      return { ...state, status: built === 0 && failedLessons > 0 ? "failed" : "done" };
    }
    case "cancelled":
      return { ...state, status: "cancelled" };
    default:
      return state;
  }
}

/** Folds a whole log, in seq order, into the panel's state. */
export function reduceCourseBuild(events: readonly BuildEventLike[]): CourseBuildState {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  return ordered.reduce(applyBuildEvent, initialBuildState());
}

/** Whether the build has reached a state it will not leave. */
export function isBuildTerminal(status: BuildStatus): boolean {
  return status === "done" || status === "cancelled" || status === "failed";
}

/** Lessons committed (done, including skipped ones) as a percentage of the plan, 0 to 100.
 *
 * Failed lessons are not progress: a build whose every lesson failed reads 0%, not 100%. */
export function buildProgressPercent(state: CourseBuildState): number {
  if (state.lessonCount <= 0) return state.status === "done" ? 100 : 0;
  return Math.min(100, Math.round((state.doneCount / state.lessonCount) * 100));
}

/** Lessons in plan order, grouped by module: what the per-lesson grid draws. */
export function planGrid(state: CourseBuildState): Array<{
  moduleId: string;
  title: string;
  lessons: BuildLesson[];
}> {
  return state.modules.map(module => ({
    moduleId: module.moduleId,
    title: module.title,
    lessons: module.lessonIds
      .map(lessonId => state.lessons[lessonId])
      .filter((lesson): lesson is BuildLesson => Boolean(lesson)),
  }));
}

/**
 * One line of the build's three-step summary. It reads top to bottom as the work happens, using the
 * panel's existing status words where they fit: `done` (Done), `active` (In progress), `stopped`
 * (Stopped) and `pending` (Not started). The last step has its own word, `ready`: the build can take
 * the draft no further, and reviewing it is the author's next move. A build never publishes, so no
 * step ever reads as published.
 */
export interface BuildStep {
  id: "outline" | "lessons" | "review";
  state: "done" | "active" | "ready" | "stopped" | "pending";
  /** Whether the build got this far. A cancelled build shows only the steps it reached. */
  reached: boolean;
  /** Lessons that failed, so the summary names them instead of hiding them. */
  failed: { count: number; titles: string[] };
}

/** The plan's lesson total: the declared count, or the lessons the plan actually listed. */
function plannedLessonCount(state: CourseBuildState): number {
  const listed = state.modules.reduce((total, module) => total + module.lessonIds.length, 0);
  return Math.max(state.lessonCount, listed);
}

/**
 * The three steps, derived from the build state and nothing else: the outline exists, every planned
 * lesson is done with none failed, and the build finished. The last step means the draft is ready
 * for the author to review; it never says the build published anything, because a build never
 * publishes (docs/contracts/06-course-build.md).
 */
export function buildSteps(state: CourseBuildState): BuildStep[] {
  const planned = plannedLessonCount(state);
  const outlineDone = state.lessonCount > 0 || state.modules.length > 0;
  const running = state.status === "running";
  const finished = state.status === "done";
  const ended = isBuildTerminal(state.status);
  // A failed lesson always outranks a full done count: the step must never read complete.
  const lessonsDone = planned > 0 && state.doneCount >= planned && state.failedCount === 0;
  const reviewReady = lessonsDone && finished;
  const failedLessons = Object.values(state.lessons).filter(lesson => lesson.state === "failed");

  const outlineReached = outlineDone;
  const lessonsReached = planned > 0;
  // A step the build never reached stays pending and is left out of the summary: the build did
  // not get there, so there is nothing to report. A step it reached and could not finish is
  // stopped, which says the build ended with that work unfinished rather than still running.
  const outlineState: BuildStep["state"] = outlineReached ? "done" : "pending";
  const lessonsState: BuildStep["state"] = !lessonsReached
    ? "pending"
    : lessonsDone
      ? "done"
      : running
        ? "active"
        : ended
          ? "stopped"
          : "pending";

  return [
    { id: "outline", state: outlineState, reached: outlineReached, failed: { count: 0, titles: [] } },
    {
      id: "lessons",
      state: lessonsState,
      reached: lessonsReached,
      failed: {
        count: state.failedCount,
        titles: failedLessons.map(lesson => lesson.title || lesson.lessonId),
      },
    },
    {
      id: "review",
      state: reviewReady ? "ready" : "pending",
      reached: reviewReady,
      failed: { count: 0, titles: [] },
    },
  ];
}
