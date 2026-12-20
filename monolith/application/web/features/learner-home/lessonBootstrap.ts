import { PlatformApiError, platformFetch } from "@/shared/api/platform";

import type {
  AttemptView,
  CourseReleaseView,
  EnrollmentView,
  LessonReaderView,
  LessonSettingsView,
  LessonThreadView,
  PrivateNoteView,
} from "./types";

/**
 * GET /enrollments/{enrollmentId}/lessons/{lessonId}/bootstrap — the lesson page in one read
 * (item 472 slice 2).
 *
 * The lesson page used to open with a waterfall: the enrollment, then the release and the
 * reader, then attempts, then the block notes, the settings and the thread. This one read
 * answers all of them, so first content costs 3 requests (the shell gate's one public
 * request + this read + `/agent/status`, which stays separate because it is the tutor's
 * availability, not the lesson).
 *
 * Exact backend contract; every field is the response of the standalone read it replaces:
 *
 * - `enrollment`: GET /enrollments/{id}
 * - `release`: GET /releases/{release_id} (the enrollment's pinned release)
 * - `lesson`: GET /enrollments/{id}/lessons/{lessonId}
 * - `attempts`: GET /enrollments/{id}/attempts?lesson_id=…&limit=100, `{items, next_cursor}`
 *   (always present; `items: []` for a lesson with no quiz block), or null when that
 *   domain failed server-side
 * - `notes`: the learner's note record for every block of this lesson that has one, keyed by
 *   block id, each exactly GET /enrollments/{id}/notes/{block_id}; a block absent from the map
 *   has no note record, so the page reads no note on its own. Null when that domain failed
 *   server-side, and the page then reads each block's note on its own.
 * - `thread`: GET /agent/lesson-threads/{id}/{lessonId}
 * - `lesson_settings`: GET /lesson-settings
 *
 * Scoping is the standalone routes' own: the aggregate is answered for the signed-in learner
 * only, and `enrollment`, `lesson` and `attempts` are null when that learner may not read
 * them (another learner's enrollment, an unknown lesson), exactly as those routes would
 * answer 404. A failing domain answers its key as null (always 200), so the client falls back
 * to that one standalone read and the page still draws.
 */
export interface LessonBootstrapView {
  enrollment: EnrollmentView | null;
  release: CourseReleaseView | null;
  lesson: LessonReaderView | null;
  attempts: { items: AttemptView[]; next_cursor: string | null } | null;
  notes: Record<string, PrivateNoteView> | null;
  thread: LessonThreadView;
  lesson_settings: LessonSettingsView;
}

const BOOTSTRAP_KEYS = [
  "enrollment",
  "release",
  "lesson",
  "attempts",
  "notes",
  "thread",
  "lesson_settings",
] as const;

/**
 * The wire shape is the contract: an answer missing any key is not a bootstrap (an older
 * backend, a proxy error page parsed as JSON, a mock echoing a page envelope), and the
 * caller falls back to the individual reads instead of painting a half-empty lesson.
 */
export function isLessonBootstrapView(value: unknown): value is LessonBootstrapView {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return BOOTSTRAP_KEYS.every(key => key in record);
}

export class LessonBootstrapUnavailable extends Error {
  constructor() {
    super("The lesson bootstrap is not available on this server.");
    this.name = "LessonBootstrapUnavailable";
  }
}

/** One key of the aggregate a caller reads on its own. */
export type LessonBootstrapSection =
  | "enrollment"
  | "release"
  | "lesson"
  | "attempts"
  | "notes"
  | "thread"
  | "settings";

// Once a server has answered "no such route" (404) or a non-bootstrap body, every later
// read would otherwise pay that wasted request again before falling back. Remember it for
// the page load, as the learner reads cache their answers.
let cacheEnabled = process.env.NODE_ENV !== "test";
let bootstrapUnavailable = false;

// One read per lesson per page load: the session, the settings and the thread all ask for
// it as they mount. A failed read is not kept, so the next mount may retry; a lesson the
// learner navigates back to within the window is answered from memory instead of a second
// read. Nothing is written into it (notes and attempts have their own write paths), so the
// window only refreshes data the learner sees on arrival.
const REUSE_MS = 120_000;
type Entry = { at: number; value: Promise<LessonBootstrapView> };
const entries = new Map<string, Entry>();
// Latest first, a few lessons at most: a learner previewing a course outline.
const MAX_ENTRIES = 8;

/** Test seam: forget every remembered bootstrap and its unavailable answer. */
export function resetLessonBootstrapCache() {
  bootstrapUnavailable = false;
  entries.clear();
}

/**
 * Forget one lesson's remembered read. A refresh after a turn has newer data than the
 * cached aggregate, so the entry must not answer a later mount within the reuse window.
 */
export function invalidateLessonBootstrap(enrollmentId: string, lessonId: string) {
  entries.delete(keyFor(enrollmentId, lessonId));
}

/** Test seam: force the page-load reuse on (`true`) or off (`false`); `undefined` restores the default. */
export function setLessonBootstrapCacheEnabledForTests(enabled: boolean | undefined) {
  cacheEnabled = enabled ?? process.env.NODE_ENV !== "test";
}

function keyFor(enrollmentId: string, lessonId: string) {
  return `${enrollmentId}/${lessonId}`;
}

function pathFor(enrollmentId: string, lessonId: string) {
  return `/enrollments/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lessonId)}/bootstrap`;
}

/**
 * Read the whole lesson in one request. Shares one in-flight request between every caller
 * (the settings hook, the session and the thread mount together), reuses a finished read for
 * the page-load reuse window, and remembers "no such route". Throws on any failure other than
 * a 404 or a non-contract body without marking the aggregate unavailable; the caller settles
 * either way and reads the standalone route.
 */
export function fetchLessonBootstrap(
  enrollmentId: string,
  lessonId: string,
): Promise<LessonBootstrapView> {
  if (bootstrapUnavailable) return Promise.reject(new LessonBootstrapUnavailable());
  const key = keyFor(enrollmentId, lessonId);
  // In-flight requests are always shared; a finished one is reused only while the page-load
  // reuse is on (off under tests, so each case drives its own answer).
  const hit = entries.get(key);
  if (hit && (!cacheEnabled || Date.now() - hit.at < REUSE_MS)) return hit.value;
  let read!: Promise<LessonBootstrapView>;
  read = platformFetch<unknown>(pathFor(enrollmentId, lessonId)).then(
    value => {
      if (!isLessonBootstrapView(value)) {
        bootstrapUnavailable = true;
        if (entries.get(key)?.value === read) entries.delete(key);
        throw new LessonBootstrapUnavailable();
      }
      if (!cacheEnabled && entries.get(key)?.value === read) entries.delete(key);
      return value;
    },
    cause => {
      if (entries.get(key)?.value === read) entries.delete(key);
      if (cause instanceof PlatformApiError && cause.status === 404) {
        bootstrapUnavailable = true;
      }
      throw cause;
    },
  );
  entries.delete(key);
  entries.set(key, { at: Date.now(), value: read });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined || oldest === key) break;
    entries.delete(oldest);
  }
  return read;
}

/**
 * The same read as a promise that never rejects, so a caller may begin it and hand the
 * promise to a later `settle` (the session starts its note question with the page's read).
 */
export function beginLessonBootstrap(
  enrollmentId: string,
  lessonId: string,
): Promise<{ ok: true; value: LessonBootstrapView } | { ok: false }> {
  return fetchLessonBootstrap(enrollmentId, lessonId).then(
    value => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
}

/**
 * Warm the aggregate for a lesson the learner is about to open (hover, keyboard focus).
 * Resolves `false` when nothing was read: the aggregate is not on this server, or the read
 * failed. The next arrival at that lesson then reads it once, as it would have anyway.
 */
export async function prefetchLessonBootstrap(
  enrollmentId: string,
  lessonId: string,
): Promise<boolean> {
  try {
    await fetchLessonBootstrap(enrollmentId, lessonId);
    return true;
  } catch {
    return false;
  }
}

/**
 * One section of the aggregate, or the standalone read when the aggregate is absent or does
 * not carry the section (no ids to scope it, or that domain failed server-side). A
 * standalone failure rejects, as it always did, so each caller keeps its own error state.
 */
export async function readLessonBootstrap<T>(input: {
  enrollmentId?: string;
  lessonId?: string;
  section: LessonBootstrapSection;
  read: () => Promise<T>;
  pick: (bootstrap: LessonBootstrapView) => T | null | undefined;
}): Promise<T> {
  const { enrollmentId, lessonId } = input;
  if (enrollmentId && lessonId) {
    try {
      const bootstrap = await fetchLessonBootstrap(enrollmentId, lessonId);
      const picked = input.pick(bootstrap);
      if (picked !== null && picked !== undefined) return picked;
    } catch {
      /* No aggregate on this server (or it failed): the standalone read below answers. */
    }
  }
  return input.read();
}
