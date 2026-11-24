import { useCallback, useRef } from "react";
import { platformFetch } from "@/shared/api/platform";
import type { CourseDraft } from "@/shared/contracts/platform";
import {
  applyOps,
  type CourseContent,
  type CourseLevel,
  type CourseVisibility,
  type DraftOp,
} from "./applyOps";

/**
 * The draft GET returns the course columns beside the content. Migration 0012
 * added the authoring metadata; the shared CourseDraft type catches up with it
 * separately, so the fields are optional here until it does.
 */
export type CourseDraftResponse = CourseDraft & {
  cover_asset_id?: string | null;
  topic?: string;
  level?: CourseLevel;
  language?: string;
  visibility?: CourseVisibility;
};

export function coursePath(courseId: string): string {
  return `/courses/${encodeURIComponent(courseId)}`;
}

export function toContent(draft: CourseDraftResponse): CourseContent {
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

/**
 * The controller state a pull reads or writes. Refs are shared with the save
 * path, so the sync hook never owns state the rest of the controller cannot see.
 */
export interface CourseDraftSyncRefs {
  /** False once the hook unmounted; a pull that lands after that changes nothing. */
  mountedRef: { readonly current: boolean };
  /** Null until the first load lands; a pull asked for before then runs after it. */
  contentRef: { readonly current: CourseContent | null };
  /** A save owns the revision, so a refresh must not run beside it. */
  busyRef: { readonly current: boolean };
  /** "invalid" and "conflict" drafts are not refreshed over. */
  statusRef: { readonly current: string };
  generationRef: { readonly current: number };
  revisionRef: { current: number };
  /** Read after the await, so an edit made while the pull was in flight stays queued. */
  queueRef: { readonly current: DraftOp[] };
  serverContentRef: { current: CourseContent | null };
}

export interface CourseDraftSyncTargets {
  setContent: (content: CourseContent) => void;
  setRevision: (revision: number) => void;
}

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
export function useCourseDraftSync(
  courseId: string,
  refs: CourseDraftSyncRefs,
  { setContent, setRevision }: CourseDraftSyncTargets,
): {
  sync: () => Promise<void>;
  takePendingSync: () => boolean;
  clearPendingSync: () => void;
} {
  const { mountedRef, contentRef, busyRef, statusRef, generationRef, revisionRef, queueRef, serverContentRef } =
    refs;
  // One refresh at a time: a build commits lessons in parallel and each one is
  // a reason to pull, not a separate request.
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  // A pull asked for before the first load landed; it runs when the load does.
  const pendingSyncRef = useRef(false);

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
      setRevision(draft.revision);
      setContent(next);
    } catch {
      // Best effort: a refresh that fails leaves the loaded draft editable.
    }
  }, [
    courseId,
    mountedRef,
    contentRef,
    busyRef,
    statusRef,
    generationRef,
    revisionRef,
    queueRef,
    serverContentRef,
    setContent,
    setRevision,
  ]);

  const sync = useCallback((): Promise<void> => {
    if (syncPromiseRef.current) return syncPromiseRef.current;
    const promise = runSync().finally(() => {
      if (syncPromiseRef.current === promise) syncPromiseRef.current = null;
    });
    syncPromiseRef.current = promise;
    return promise;
  }, [runSync]);

  /** Consumes a pull requested before the first load landed. */
  const takePendingSync = useCallback((): boolean => {
    if (!pendingSyncRef.current) return false;
    pendingSyncRef.current = false;
    return true;
  }, []);

  /** Drops a pull requested before unmount; the next mount loads from scratch. */
  const clearPendingSync = useCallback(() => {
    pendingSyncRef.current = false;
  }, []);

  return { sync, takePendingSync, clearPendingSync };
}
