import { useCallback, useEffect, useRef, useState } from "react";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { CourseDraft } from "@/shared/contracts/platform";
import {
  applyOps,
  OpError,
  type CourseContent,
  type CourseLevel,
  type CourseVisibility,
  type DraftOp,
} from "./applyOps";
import { invertOps } from "./history";

export type CourseDraftStatus = "saved" | "saving" | "offline" | "conflict" | "invalid" | "error";

/**
 * A flush that could not reach "saved". Callers that surface save success must
 * await flush() and treat this rejection as failure; the controller keeps the
 * queued batch for the retry paths.
 */
export class DraftSaveError extends Error {
  readonly status: CourseDraftStatus;

  constructor(status: CourseDraftStatus) {
    super(`draft_${status}`);
    this.name = "DraftSaveError";
    this.status = status;
  }
}

export interface DraftOperationError {
  index: number;
  reason: string;
}

export interface CourseDraftController {
  content: CourseContent | null;
  revision: number;
  /**
   * "offline" is retryable (network, 408, 429, 5xx); "error" is a non-retryable
   * 4xx such as 401/403/404 and must not be presented as an outage.
   */
  status: CourseDraftStatus;
  /**
   * Applies ops locally and queues them for autosave. A no-op while status is
   * "invalid": resolve the rejected batch with discardRejected() first.
   */
  dispatch: (ops: DraftOp[]) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Sends the queued batch now instead of waiting for the idle debounce. */
  flush: () => Promise<void>;
  /**
   * Pulls the committed course after another writer (a course build finishing a
   * lesson, the agent, another tab) moved the revision. A clean draft takes the
   * new content and revision; a draft with unsent edits replays them on the
   * fresh content, so no local edit is dropped. A failed read changes nothing.
   */
  sync: () => Promise<void>;
  /** Ops the server rejected with 422 op_invalid; saving is blocked while invalid. */
  rejected: DraftOp[];
  /** Details of the last 422 op_invalid response. */
  error: DraftOperationError | null;
  /**
   * Resolves an invalid draft by discarding the rejected batch and every queued
   * local edit, returning to the last server-confirmed content.
   */
  discardRejected: () => void;
}

interface HistoryEntry {
  inverse: DraftOp[];
  forward: DraftOp[];
  before: CourseContent;
  after: CourseContent;
}

interface OpsResponse {
  revision: number;
  content: CourseContent;
}

/**
 * The draft GET returns the course columns beside the content. Migration 0012
 * added the authoring metadata; the shared CourseDraft type catches up with it
 * separately, so the fields are optional here until it does.
 */
type CourseDraftResponse = CourseDraft & {
  cover_asset_id?: string | null;
  topic?: string;
  level?: CourseLevel;
  language?: string;
  visibility?: CourseVisibility;
};

type RebaseResult =
  | {
      kind: "replayed";
      ops: DraftOp[];
      content: CourseContent;
      serverContent: CourseContent;
      revision: number;
    }
  | { kind: "conflict" }
  | { kind: "offline" }
  | { kind: "error" };

const DEBOUNCE_MS = 800;

interface PendingDraft {
  ops: DraftOp[];
  rejected: DraftOp[];
  error: DraftOperationError | null;
  invalid: boolean;
}

/**
 * Batches that could not start (or did not complete) after their hook unmounted.
 * Keyed by course so a remount can resend them without losing the user's edits.
 * An invalid batch is retained separately so it is never mistaken for an
 * acceptable edit and replayed by a best-effort unmount send.
 */
const pendingByCourse = new Map<string, PendingDraft>();

function addPending(courseId: string, ops: DraftOp[], prepend = false) {
  if (ops.length === 0) return;
  const existing = pendingByCourse.get(courseId) ?? {
    ops: [],
    rejected: [],
    error: null,
    invalid: false,
  };
  pendingByCourse.set(courseId, {
    ...existing,
    ops: prepend ? [...ops, ...existing.ops] : [...existing.ops, ...ops],
  });
}

function retainInvalidPending(
  courseId: string,
  ops: DraftOp[],
  rejected: DraftOp[],
  error: DraftOperationError | null,
) {
  const existing = pendingByCourse.get(courseId);
  pendingByCourse.set(courseId, {
    ops: [...ops, ...(existing?.ops ?? [])],
    rejected: [...rejected, ...(existing?.rejected ?? [])],
    error: error ?? existing?.error ?? null,
    invalid: true,
  });
}

function removePending(courseId: string, ops: DraftOp[]) {
  const existing = pendingByCourse.get(courseId);
  if (!existing) return;
  const remaining = existing.ops.filter(item => !ops.includes(item));
  if (remaining.length === 0 && existing.rejected.length === 0) {
    pendingByCourse.delete(courseId);
  } else {
    pendingByCourse.set(courseId, { ...existing, ops: remaining });
  }
}

function coursePath(courseId: string): string {
  return `/courses/${encodeURIComponent(courseId)}`;
}

function opsPath(courseId: string): string {
  return `${coursePath(courseId)}/ops`;
}

function toContent(draft: CourseDraftResponse): CourseContent {
  return {
    title: draft.title,
    description: draft.description,
    modules: draft.modules,
    objectives: draft.objectives ?? [],
    prerequisites: draft.prerequisites ?? [],
    ...(draft.estimated_minutes != null ? { estimated_minutes: draft.estimated_minutes } : {}),
    ...(draft.cover_asset_id != null ? { cover_asset_id: draft.cover_asset_id } : {}),
    topic: draft.topic ?? "",
    level: draft.level ?? "beginner",
    language: draft.language ?? "en",
    visibility: draft.visibility ?? "private",
    ...(draft.license ? { license: draft.license } : {}),
    ...(draft.assessment_policy ? { assessment_policy: draft.assessment_policy } : {}),
  };
}

async function sendBestEffort(courseId: string, revision: number, ops: DraftOp[]): Promise<void> {
  try {
    await platformFetch<OpsResponse>(opsPath(courseId), {
      method: "POST",
      revision,
      body: { ops },
    });
    removePending(courseId, ops);
  } catch {
    // The caller retained the payload before starting; leave it for the next mount.
  }
}

function isRetryable(caught: unknown): boolean {
  if (!(caught instanceof PlatformApiError)) return true;
  return caught.status === 408 || caught.status === 429 || caught.status >= 500;
}

function failureStatus(caught: unknown): "offline" | "error" {
  return isRetryable(caught) ? "offline" : "error";
}

async function rebase(courseId: string, pending: DraftOp[]): Promise<RebaseResult> {
  try {
    const draft = await platformFetch<CourseDraftResponse>(coursePath(courseId));
    const fresh = toContent(draft);
    let replayed: CourseContent;
    try {
      replayed = applyOps(fresh, pending);
    } catch (caught) {
      return caught instanceof OpError ? { kind: "conflict" } : { kind: failureStatus(caught) };
    }
    return {
      kind: "replayed",
      ops: pending,
      content: replayed,
      serverContent: fresh,
      revision: draft.revision,
    };
  } catch (caught) {
    return { kind: failureStatus(caught) };
  }
}

/**
 * Edits one course draft optimistically and persists batches through the typed
 * `/ops` endpoint. Local content is never rolled back on a failed save: the
 * queue is kept for retry, and a stale revision is rebased by replaying the
 * unsent operations on the refetched draft.
 */
export function useCourseDraft(courseId: string): CourseDraftController {
  const [content, setContentState] = useState<CourseContent | null>(null);
  const [revision, setRevisionState] = useState(0);
  const [status, setStatusState] = useState<CourseDraftStatus>("saved");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [rejected, setRejectedState] = useState<DraftOp[]>([]);
  const [error, setErrorState] = useState<DraftOperationError | null>(null);

  const contentRef = useRef<CourseContent | null>(null);
  const serverContentRef = useRef<CourseContent | null>(null);
  const revisionRef = useRef(0);
  const statusRef = useRef<CourseDraftStatus>("saved");
  const queueRef = useRef<DraftOp[]>([]);
  const inFlightRef = useRef<DraftOp[] | null>(null);
  const rejectedRef = useRef<DraftOp[]>([]);
  const errorRef = useRef<DraftOperationError | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  // The save currently draining the queue, so a second caller (Save, then Publish)
  // waits for its real outcome instead of reporting success on it.
  const flushPromiseRef = useRef<Promise<void> | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const syncRef = useRef<() => Promise<void>>(async () => {});
  // One refresh at a time: a build commits lessons in parallel and each one is
  // a reason to pull, not a separate request.
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  // A pull asked for before the first load landed; it runs when the load does.
  const pendingSyncRef = useRef(false);

  const setStatus = useCallback((next: CourseDraftStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const setContent = useCallback((next: CourseContent) => {
    contentRef.current = next;
    setContentState(next);
  }, []);

  const setError = useCallback((next: DraftOperationError | null) => {
    errorRef.current = next;
    setErrorState(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    let cancelled = false;

    async function load() {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      queueRef.current = [];
      inFlightRef.current = null;
      rejectedRef.current = [];
      busyRef.current = false;
      undoRef.current = [];
      redoRef.current = [];
      setCanUndo(false);
      setCanRedo(false);
      setRejectedState([]);
      setError(null);
      contentRef.current = null;
      serverContentRef.current = null;
      setContentState(null);
      revisionRef.current = 0;
      setRevisionState(0);
      setStatus("saved");
      try {
        const draft = await platformFetch<CourseDraftResponse>(coursePath(courseId));
        if (cancelled || generationRef.current !== generation) return;
        const loaded = toContent(draft);
        setContent(loaded);
        serverContentRef.current = loaded;
        revisionRef.current = draft.revision;
        setRevisionState(draft.revision);
        const pending = pendingByCourse.get(courseId);
        if (pending && (pending.ops.length > 0 || pending.rejected.length > 0 || pending.invalid)) {
          pendingByCourse.delete(courseId);
          queueRef.current = pending.ops;
          rejectedRef.current = pending.rejected;
          setRejectedState(pending.rejected);
          setError(pending.error);
          if (pending.invalid) {
            // The rejected batch is surfaced for an explicit discard; it must
            // never be replayed through the best-effort path.
            setStatus("invalid");
          } else {
            setStatus("saving");
            scheduleRef.current?.();
          }
        } else {
          setStatus("saved");
        }
        if (pendingSyncRef.current) {
          pendingSyncRef.current = false;
          void syncRef.current();
        }
      } catch (caught) {
        if (cancelled || generationRef.current !== generation) return;
        setStatus(failureStatus(caught));
      }
    }

    void load();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      pendingSyncRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const queued = queueRef.current.splice(0);
      const rejected = rejectedRef.current.slice();
      const currentStatus = statusRef.current;
      if (currentStatus === "invalid" || rejected.length > 0) {
        retainInvalidPending(courseId, queued, rejected, errorRef.current);
      } else if (queued.length > 0) {
        addPending(courseId, queued);
      }
      if (
        queued.length > 0 &&
        rejected.length === 0 &&
        currentStatus !== "invalid" &&
        currentStatus !== "conflict" &&
        currentStatus !== "error"
      ) {
        void sendBestEffort(courseId, revisionRef.current, queued);
      }
    };
  }, [courseId, setContent, setError, setStatus]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (
        queueRef.current.length === 0 &&
        inFlightRef.current === null &&
        rejectedRef.current.length === 0 &&
        statusRef.current !== "conflict" &&
        statusRef.current !== "invalid"
      ) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /**
   * Coming back to the tab is the cheap moment to notice a revision another
   * writer moved (a build that committed while the editor was in the
   * background, the agent, a second tab). `sync` replays a dirty draft's
   * queued edits, so this never costs unsaved work.
   */
  useEffect(() => {
    const check = () => void syncRef.current();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);

  const runFlush = useCallback(async () => {
    if (!mountedRef.current) return;
    if (statusRef.current === "conflict" || statusRef.current === "invalid") {
      throw new DraftSaveError(statusRef.current);
    }
    const generation = generationRef.current;
    let batch = queueRef.current;
    if (batch.length === 0) return;
    queueRef.current = [];
    busyRef.current = true;
    setStatus("saving");

    for (;;) {
      const baseRevision = revisionRef.current;
      inFlightRef.current = batch;
      try {
        const result = await platformFetch<OpsResponse>(opsPath(courseId), {
          method: "POST",
          revision: baseRevision,
          body: { ops: batch },
        });
        inFlightRef.current = null;
        if (!mountedRef.current || generationRef.current !== generation) return;
        revisionRef.current = result.revision;
        setRevisionState(result.revision);
        serverContentRef.current = result.content;
        busyRef.current = false;
        if (queueRef.current.length === 0) {
          setContent(result.content);
          setStatus("saved");
        } else {
          setStatus("saving");
          scheduleRef.current?.();
        }
        return;
      } catch (caught) {
        inFlightRef.current = null;
        if (!mountedRef.current || generationRef.current !== generation) {
          // The hook went away while the request was in flight. Keep the batch
          // so a remount can resend it; the queued tail was already kept by the
          // unmount cleanup.
          addPending(courseId, batch, true);
          return;
        }

        if (caught instanceof PlatformApiError && caught.status === 412) {
          const pending = [...batch, ...queueRef.current];
          queueRef.current = [];
          const rebased = await rebase(courseId, pending);
          if (!mountedRef.current || generationRef.current !== generation) {
            addPending(courseId, pending, true);
            return;
          }
          if (rebased.kind === "replayed") {
            revisionRef.current = rebased.revision;
            setRevisionState(rebased.revision);
            serverContentRef.current = rebased.serverContent;
            // Edits made while the refetch was in flight are queued and were
            // applied on top of the same local content; replay them too.
            const late = queueRef.current.splice(0);
            if (late.length === 0) {
              setContent(rebased.content);
              batch = rebased.ops;
              continue;
            }
            try {
              setContent(applyOps(rebased.content, late));
              batch = [...rebased.ops, ...late];
              continue;
            } catch {
              busyRef.current = false;
              setStatus("conflict");
              throw new DraftSaveError("conflict");
            }
          }
          if (rebased.kind === "conflict") {
            busyRef.current = false;
            setStatus("conflict");
            throw new DraftSaveError("conflict");
          }
          queueRef.current = [...pending, ...queueRef.current];
          busyRef.current = false;
          setStatus(rebased.kind);
          throw new DraftSaveError(rebased.kind);
        }

        if (caught instanceof PlatformApiError && caught.status === 422) {
          const details = caught.details;
          const index = typeof details.index === "number" ? details.index : 0;
          const reason = typeof details.reason === "string" ? details.reason : caught.code;
          busyRef.current = false;
          rejectedRef.current = batch;
          setRejectedState(batch);
          setError({ index, reason });
          setStatus("invalid");
          throw new DraftSaveError("invalid");
        }

        queueRef.current = [...batch, ...queueRef.current];
        busyRef.current = false;
        const status = failureStatus(caught);
        setStatus(status);
        throw new DraftSaveError(status);
      }
    }
  }, [courseId, setContent, setError, setStatus]);

  /**
   * Saves everything queued and resolves only when the queue is empty for real.
   * A save already in flight owns the queue first: waiting on it means Save and
   * Publish learn the actual outcome instead of stamping a success over a request
   * that later fails, and publish never races an unfinished batch.
   */
  const flush = useCallback(async () => {
    for (;;) {
      if (!mountedRef.current) return;
      if (statusRef.current === "conflict" || statusRef.current === "invalid") {
        throw new DraftSaveError(statusRef.current);
      }
      if (busyRef.current) {
        const running = flushPromiseRef.current;
        // A background save owns the request; its banner reports the outcome.
        if (!running) return;
        await running;
        continue;
      }
      if (queueRef.current.length === 0) return;
      const promise = runFlush();
      flushPromiseRef.current = promise;
      try {
        await promise;
      } finally {
        if (flushPromiseRef.current === promise) flushPromiseRef.current = null;
      }
      if (queueRef.current.length === 0) return;
    }
  }, [runFlush]);

  /**
   * Pulls the committed course so a lesson another writer filled shows up in
   * the editor. Two rules keep it safe:
   *
   * - Local edits win. Anything still queued is replayed on the fresh content,
   *   exactly as the 412 path rebases it, and stays queued for the next save.
   * - A refresh never starts a save, never touches the status, and never runs
   *   under a save in flight: that request owns the revision and rejects a
   *   stale one through its own rebase.
   */
  const runSync = useCallback(async () => {
    if (!mountedRef.current) return;
    if (contentRef.current === null) {
      // The first load has not landed yet. Pull again once it has, so a commit
      // that happened beside the load is not missed.
      pendingSyncRef.current = true;
      return;
    }
    if (busyRef.current) return;
    if (statusRef.current === "invalid" || statusRef.current === "conflict") return;
    const generation = generationRef.current;
    try {
      const draft = await platformFetch<CourseDraftResponse>(coursePath(courseId));
      if (!mountedRef.current || generationRef.current !== generation) return;
      if (busyRef.current) return;
      // Nothing moved, or the response is older than what we already hold.
      if (draft.revision <= revisionRef.current) return;
      const fresh = toContent(draft);
      // Read the queue after the await: an edit made while the read was in
      // flight is queued already and must survive the swap.
      const pending = queueRef.current.slice();
      let next = fresh;
      if (pending.length > 0) {
        try {
          next = applyOps(fresh, pending);
        } catch {
          // The queued edits no longer fit the committed content. Leave the
          // draft alone; the save path reports the conflict it really sees.
          return;
        }
      }
      serverContentRef.current = fresh;
      revisionRef.current = draft.revision;
      setRevisionState(draft.revision);
      setContent(next);
    } catch {
      // Best effort: a refresh that fails leaves the loaded draft editable.
    }
  }, [courseId, setContent]);

  const sync = useCallback((): Promise<void> => {
    if (syncPromiseRef.current) return syncPromiseRef.current;
    const promise = runSync().finally(() => {
      if (syncPromiseRef.current === promise) syncPromiseRef.current = null;
    });
    syncPromiseRef.current = promise;
    return promise;
  }, [runSync]);

  const schedule = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      // The status banner owns the failure surface for background saves.
      void flushRef.current().catch(() => undefined);
    }, DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    flushRef.current = flush;
    scheduleRef.current = schedule;
    syncRef.current = sync;
  }, [flush, schedule, sync]);

  const dispatch = useCallback(
    (ops: DraftOp[]) => {
      if (!mountedRef.current || ops.length === 0) return;
      // A rejected batch must be resolved explicitly. Applying more local edits
      // here would diverge from the server with no way to resend them safely.
      if (statusRef.current === "invalid") return;
      const before = contentRef.current;
      if (!before) return;
      const after = applyOps(before, ops);
      const inverse = invertOps(before, ops);
      undoRef.current.push({ inverse, forward: ops.slice(), before, after });
      redoRef.current = [];
      setCanUndo(true);
      setCanRedo(false);
      setContent(after);
      queueRef.current.push(...ops);
      setError(null);
      if (statusRef.current === "conflict") return;
      setStatus("saving");
      schedule();
    },
    [schedule, setContent, setError, setStatus],
  );

  const undo = useCallback(() => {
    const entry = undoRef.current.pop();
    if (!entry) return;
    redoRef.current.push(entry);
    setContent(entry.before);
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(true);
    queueRef.current.push(...entry.inverse);
    if (statusRef.current !== "invalid") setError(null);
    if (statusRef.current === "conflict" || statusRef.current === "invalid") return;
    setStatus("saving");
    schedule();
  }, [schedule, setContent, setError, setStatus]);

  const redo = useCallback(() => {
    const entry = redoRef.current.pop();
    if (!entry) return;
    undoRef.current.push(entry);
    setContent(entry.after);
    setCanUndo(true);
    setCanRedo(redoRef.current.length > 0);
    queueRef.current.push(...entry.forward);
    if (statusRef.current !== "invalid") setError(null);
    if (statusRef.current === "conflict" || statusRef.current === "invalid") return;
    setStatus("saving");
    schedule();
  }, [schedule, setContent, setError, setStatus]);

  const discardRejected = useCallback(() => {
    if (!mountedRef.current || statusRef.current !== "invalid") return;
    pendingByCourse.delete(courseId);
    rejectedRef.current = [];
    setRejectedState([]);
    setError(null);
    queueRef.current = [];
    inFlightRef.current = null;
    busyRef.current = false;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    undoRef.current = [];
    redoRef.current = [];
    setCanUndo(false);
    setCanRedo(false);
    if (serverContentRef.current) setContent(serverContentRef.current);
    setStatus("saved");
  }, [courseId, setContent, setError, setStatus]);

  return {
    content,
    revision,
    status,
    dispatch,
    undo,
    redo,
    canUndo,
    canRedo,
    flush,
    sync,
    rejected,
    error,
    discardRejected,
  };
}
