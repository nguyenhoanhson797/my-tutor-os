import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformApiError } from "@/shared/api/platform";
import type { CourseDraft } from "@/shared/contracts/platform";
import { applyOps, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import { DraftSaveError, useCourseDraft } from "@/features/studio/draft/useCourseDraft";

const fetchMock = vi.hoisted(() => vi.fn());

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: fetchMock,
}));

const moduleId = "10000000-0000-4000-8000-000000000001";
const lessonId = "20000000-0000-4000-8000-000000000001";
const blockId = "30000000-0000-4000-8000-000000000001";

const baseContent: CourseContent = {
  title: "Algebra",
  description: "",
  topic: "",
  level: "beginner",
  language: "en",
  visibility: "private",
  objectives: [],
  prerequisites: [],
  modules: [
    {
      id: moduleId,
      title: "Numbers",
      position: 0,
      objectives: [],
      prerequisites: [],
      lessons: [
        {
          id: lessonId,
          title: "Integers",
          position: 0,
          objectives: [],
          prerequisites: [],
          topics: [],
          blocks: [
            {
              id: blockId,
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "Integers are whole numbers." },
              visibility: "learner",
            },
          ],
        },
      ],
    },
  ],
  license: { id: "all-rights-reserved", attribution: [], allow_edit: true, allow_remix: false, allow_export: false },
  assessment_policy: { max_attempts: 3, feedback: "immediate" },
};

const renameLesson: DraftOp = { op: "update_lesson", id: lessonId, patch: { title: "Renamed" } };
const renameAgain: DraftOp = { op: "update_lesson", id: lessonId, patch: { title: "Renamed again" } };
const removeLesson: DraftOp = { op: "remove_lesson", id: lessonId };

function draftAt(revision: number, content: CourseContent = baseContent): CourseDraft {
  return { id: "course", tenant_id: "tenant", revision, ...structuredClone(content) };
}

async function flushAsync(turns = 12) {
  await act(async () => {
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
  });
}

async function mount() {
  const view = renderHook(() => useCourseDraft("course"));
  await flushAsync();
  return view;
}

async function autosave() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(800);
  });
  await flushAsync();
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCourseDraft", () => {
  it("undo then redo restores content exactly", async () => {
    fetchMock.mockResolvedValue(draftAt(1));
    const { result } = await mount();
    expect(result.current.content).toStrictEqual(baseContent);

    act(() => result.current.dispatch([renameLesson]));
    const renamed = structuredClone(result.current.content);
    expect(renamed?.modules[0].lessons[0].title).toBe("Renamed");
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    act(() => result.current.undo());
    expect(result.current.content).toStrictEqual(baseContent);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(result.current.content).toStrictEqual(renamed);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it("undoes sequential dispatches in reverse order and redoes both", async () => {
    fetchMock.mockResolvedValue(draftAt(1));
    const { result } = await mount();

    act(() => result.current.dispatch([renameLesson]));
    act(() => result.current.dispatch([renameAgain]));
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");

    act(() => result.current.undo());
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");
    act(() => result.current.undo());
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Integers");
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");
    act(() => result.current.redo());
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it("flush sends the queued batch without waiting for the debounce", async () => {
    let posts = 0;
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        return { revision: 2, content: applyOps(baseContent, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    expect(posts).toBe(0);
    await act(async () => {
      await result.current.flush();
    });
    expect(posts).toBe(1);
    expect(result.current.status).toBe("saved");
  });

  it("makes a second caller wait for the save in flight and report its failure", async () => {
    let posts = 0;
    let failInFlight: (() => void) | null = null;
    fetchMock.mockImplementation((path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return Promise.resolve(draftAt(1));
      if (path === "/courses/course/ops") {
        posts += 1;
        if (posts === 1) {
          // Hold the save open so a second caller (Save, then Publish) arrives while it is in flight.
          return new Promise((_resolve, reject) => {
            failInFlight = () => reject(new TypeError("Failed to fetch"));
          });
        }
        return Promise.resolve({
          revision: 2,
          content: applyOps(baseContent, init?.body?.ops ?? []),
        });
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));

    let first!: Promise<unknown>;
    await act(async () => {
      first = result.current.flush().catch(cause => cause);
      await flushAsync(4);
    });
    expect(posts).toBe(1);

    let second!: Promise<unknown>;
    await act(async () => {
      second = result.current.flush().catch(cause => cause);
      await flushAsync(4);
    });
    // The second caller joins the save already in flight instead of starting another.
    expect(posts).toBe(1);

    await act(async () => {
      failInFlight?.();
      await flushAsync();
    });

    // Both callers learn the truth; neither reports a success over the failed request.
    expect(await first).toBeInstanceOf(DraftSaveError);
    expect(await second).toBeInstanceOf(DraftSaveError);
    expect(result.current.status).toBe("offline");
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");

    // Recovery leaves nothing pending for the next mount (the pending store is module scoped).
    await act(async () => {
      await result.current.flush();
    });
    expect(posts).toBe(2);
    expect(result.current.status).toBe("saved");
  });

  it("batches ops and posts once after 800 ms of idle", async () => {
    let posts = 0;
    let sent: DraftOp[] = [];
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        sent = init?.body?.ops ?? [];
        return { revision: 2, content: applyOps(baseContent, sent) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(posts).toBe(0);

    act(() => result.current.dispatch([renameAgain]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(799);
    });
    expect(posts).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await flushAsync();
    expect(posts).toBe(1);
    expect(sent).toEqual([renameLesson, renameAgain]);
    expect(result.current.status).toBe("saved");
  });

  it("refetches and replays unsent ops on 412 without entering conflict", async () => {
    const fresh: CourseContent = structuredClone(baseContent);
    (fresh.modules[0].lessons[0].blocks[0].data as { markdown: string }).markdown = "Server edit.";
    let gets = 0;
    let posts = 0;
    fetchMock.mockImplementation(async (path: string, init?: { revision?: number; body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") {
        gets += 1;
        return gets === 1 ? draftAt(1) : draftAt(5, fresh);
      }
      if (path === "/courses/course/ops") {
        posts += 1;
        if (posts === 1) {
          expect(init?.revision).toBe(1);
          throw new PlatformApiError(412, {
            code: "revision_conflict",
            message: "Draft moved on",
            details: {},
            request_id: "",
          });
        }
        expect(init?.revision).toBe(5);
        return { revision: 6, content: applyOps(fresh, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();

    expect(gets).toBe(2);
    expect(posts).toBe(2);
    expect(result.current.status).toBe("saved");
    expect(result.current.revision).toBe(6);
    expect(result.current.content).toStrictEqual(applyOps(fresh, [renameLesson]));
  });

  it("sync pulls a revision another writer committed and replays unsent edits on it", async () => {
    const committed: CourseContent = structuredClone(baseContent);
    committed.modules[0].lessons[0].blocks.push({
      id: "30000000-0000-4000-8000-000000000009",
      type: "rich_text",
      schemaVersion: 1,
      data: { markdown: "Written by the course build." },
      visibility: "learner",
    });
    let gets = 0;
    let postedRevision: number | undefined;
    fetchMock.mockImplementation(async (path: string, init?: { revision?: number; body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") {
        gets += 1;
        return gets === 1 ? draftAt(1) : draftAt(4, committed);
      }
      if (path === "/courses/course/ops") {
        postedRevision = init?.revision;
        return { revision: 5, content: applyOps(committed, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await act(async () => {
      await result.current.sync();
    });

    // The committed lesson blocks are here, and the unsent rename was replayed on top.
    expect(result.current.revision).toBe(4);
    expect(result.current.content?.modules[0].lessons[0].blocks).toHaveLength(2);
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");

    // The queued edit goes out against the revision the pull just adopted.
    await autosave();
    expect(postedRevision).toBe(4);
    expect(result.current.revision).toBe(5);
    expect(result.current.status).toBe("saved");
  });

  it("sync drops nothing and reports nothing when the revision has not moved", async () => {
    fetchMock.mockResolvedValue(draftAt(1));
    const { result } = await mount();
    const loaded = result.current.content;

    await act(async () => {
      await result.current.sync();
    });

    expect(result.current.content).toBe(loaded);
    expect(result.current.revision).toBe(1);
    expect(result.current.status).toBe("saved");
  });

  it("preserves edits dispatched while a 412 refetch is in flight", async () => {
    const fresh: CourseContent = structuredClone(baseContent);
    let gets = 0;
    let posts = 0;
    const sent: DraftOp[][] = [];
    let resolveFresh!: (value: CourseDraft) => void;
    const freshDraft = new Promise<CourseDraft>(resolve => {
      resolveFresh = resolve;
    });
    fetchMock.mockImplementation(async (path: string, init?: { revision?: number; body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") {
        gets += 1;
        return gets === 1 ? draftAt(1) : freshDraft;
      }
      if (path === "/courses/course/ops") {
        posts += 1;
        const ops = init?.body?.ops ?? [];
        sent.push(ops);
        if (posts === 1) {
          throw new PlatformApiError(412, {
            code: "revision_conflict",
            message: "Draft moved on",
            details: {},
            request_id: "",
          });
        }
        return { revision: 6, content: applyOps(fresh, ops) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();
    expect(gets).toBe(2);

    // The refetch is still pending: this edit must survive the rebase.
    act(() => result.current.dispatch([renameAgain]));
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");

    await act(async () => {
      resolveFresh(draftAt(5, fresh));
      await Promise.resolve();
    });
    await flushAsync();

    expect(posts).toBe(2);
    expect(sent[1]).toEqual([renameLesson, renameAgain]);
    expect(result.current.status).toBe("saved");
    expect(result.current.revision).toBe(6);
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
  });

  it("sets conflict when the unsent ops cannot be replayed on the new revision", async () => {
    const fresh: CourseContent = structuredClone(baseContent);
    fresh.modules[0].lessons = [];
    let gets = 0;
    let posts = 0;
    fetchMock.mockImplementation(async (path: string) => {
      if (path === "/courses/course") {
        gets += 1;
        return gets === 1 ? draftAt(1) : draftAt(5, fresh);
      }
      if (path === "/courses/course/ops") {
        posts += 1;
        throw new PlatformApiError(412, {
          code: "revision_conflict",
          message: "Draft moved on",
          details: {},
          request_id: "",
        });
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([removeLesson]));
    expect(result.current.content?.modules[0].lessons).toHaveLength(0);
    await autosave();

    expect(result.current.status).toBe("conflict");
    expect(result.current.content?.modules[0].lessons).toHaveLength(0);
    expect(posts).toBe(1);

    await autosave();
    expect(posts).toBe(1);
  });

  it("keeps the queue on a network failure and retries it with the next dispatch", async () => {
    let posts = 0;
    const sentOps: DraftOp[][] = [];
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        const ops = init?.body?.ops ?? [];
        sentOps.push(ops);
        if (posts === 1) throw new TypeError("Failed to fetch");
        return { revision: 2, content: applyOps(baseContent, ops) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();
    expect(result.current.status).toBe("offline");
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");

    act(() => result.current.dispatch([renameAgain]));
    await autosave();
    expect(posts).toBe(2);
    expect(sentOps[1]).toEqual([renameLesson, renameAgain]);
    expect(result.current.status).toBe("saved");
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
  });

  it("surfaces op_invalid details on 422 without discarding local edits", async () => {
    let posts = 0;
    fetchMock.mockImplementation(async (path: string) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        throw new PlatformApiError(422, {
          code: "op_invalid",
          message: "Draft operation is invalid",
          details: { index: 0, reason: "invalid_index" },
          request_id: "req-1",
        });
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();

    expect(result.current.error).toEqual({ index: 0, reason: "invalid_index" });
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");
    expect(result.current.status).toBe("invalid");
    expect(result.current.rejected).toEqual([renameLesson]);

    await autosave();
    expect(posts).toBe(1);

    act(() => result.current.discardRejected());
    expect(result.current.status).toBe("saved");
    expect(result.current.rejected).toEqual([]);
  });

  it.each([401, 403, 404])("surfaces a %i on load as error, not offline", async status => {
    fetchMock.mockRejectedValue(
      new PlatformApiError(status, {
        code: "not_authorized",
        message: "Not allowed",
        details: {},
        request_id: `req-${status}`,
      }),
    );

    const { result } = await mount();
    expect(result.current.status).toBe("error");
    expect(result.current.content).toBeNull();
  });

  it("surfaces a permission failure on save as error and recovers on the next dispatch", async () => {
    let posts = 0;
    let deny = true;
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        if (deny) {
          deny = false;
          throw new PlatformApiError(403, {
            code: "forbidden",
            message: "Not allowed",
            details: {},
            request_id: "req-403",
          });
        }
        return { revision: 2, content: applyOps(baseContent, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();
    expect(posts).toBe(1);
    expect(result.current.status).toBe("error");
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed");

    // A permission failure is not retried on the timer.
    await autosave();
    expect(posts).toBe(1);

    act(() => result.current.dispatch([renameAgain]));
    await autosave();
    expect(posts).toBe(2);
    expect(result.current.status).toBe("saved");
    expect(result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
  });

  it("keeps a 5xx failure retryable and offline", async () => {
    let posts = 0;
    const sentOps: DraftOp[][] = [];
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        const ops = init?.body?.ops ?? [];
        sentOps.push(ops);
        if (posts === 1) {
          throw new PlatformApiError(500, {
            code: "service_unavailable",
            message: "Try again",
            details: {},
            request_id: "req-500",
          });
        }
        return { revision: 2, content: applyOps(baseContent, ops) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));
    await autosave();
    expect(posts).toBe(1);
    expect(result.current.status).toBe("offline");

    act(() => result.current.dispatch([renameAgain]));
    await autosave();
    expect(posts).toBe(2);
    expect(sentOps[1]).toEqual([renameLesson, renameAgain]);
    expect(result.current.status).toBe("saved");
  });

  it("blocks dispatch while invalid and retains the rejected batch across unmount", async () => {
    let posts = 0;
    let rejectFirst!: (error: unknown) => void;
    const firstPost = new Promise<never>((_, reject) => {
      rejectFirst = reject;
    });
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        posts += 1;
        if (posts === 1) return firstPost;
        return { revision: 2, content: applyOps(baseContent, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const view = await mount();
    act(() => view.result.current.dispatch([renameLesson]));
    await autosave();
    expect(posts).toBe(1);
    expect(view.result.current.status).toBe("saving");

    // This edit is queued while the 422 request is still in flight.
    act(() => view.result.current.dispatch([renameAgain]));
    expect(view.result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");

    rejectFirst(
      new PlatformApiError(422, {
        code: "op_invalid",
        message: "Draft operation is invalid",
        details: { index: 0, reason: "invalid_index" },
        request_id: "req-422",
      }),
    );
    await flushAsync();
    expect(view.result.current.status).toBe("invalid");
    expect(view.result.current.rejected).toEqual([renameLesson]);
    expect(view.result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
    const rejectedCount = posts;

    // Dispatch is a no-op until the rejected batch is resolved.
    act(() => view.result.current.dispatch([renameLesson]));
    expect(view.result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
    expect(view.result.current.rejected).toEqual([renameLesson]);

    act(() => view.unmount());
    await flushAsync();
    expect(posts).toBe(rejectedCount);

    const remounted = await mount();
    expect(remounted.result.current.status).toBe("invalid");
    expect(remounted.result.current.rejected).toEqual([renameLesson]);
    expect(remounted.result.current.error).toEqual({ index: 0, reason: "invalid_index" });
    expect(remounted.result.current.content?.modules[0].lessons[0].title).toBe("Integers");

    await autosave();
    expect(posts).toBe(rejectedCount);

    act(() => remounted.result.current.discardRejected());
    expect(remounted.result.current.status).toBe("saved");
    expect(remounted.result.current.rejected).toEqual([]);
    expect(remounted.result.current.error).toBeNull();
    expect(remounted.result.current.content).toStrictEqual(baseContent);

    act(() => remounted.result.current.dispatch([renameAgain]));
    await autosave();
    expect(posts).toBe(rejectedCount + 1);
    expect(remounted.result.current.status).toBe("saved");
    expect(remounted.result.current.content?.modules[0].lessons[0].title).toBe("Renamed again");
  });

  it("warns before unload while a batch is unsaved", async () => {
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        return { revision: 2, content: applyOps(baseContent, init?.body?.ops ?? []) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { result } = await mount();
    act(() => result.current.dispatch([renameLesson]));

    const before = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(before);
    });
    expect(before.defaultPrevented).toBe(true);

    await act(async () => {
      await result.current.flush();
    });

    const after = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(after);
    });
    expect(after.defaultPrevented).toBe(false);
  });

  it("attempts a best-effort flush on unmount and keeps the payload for the next mount", async () => {
    const sent: DraftOp[][] = [];
    fetchMock.mockImplementation(async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
      if (path === "/courses/course") return draftAt(1);
      if (path === "/courses/course/ops") {
        const ops = init?.body?.ops ?? [];
        sent.push(ops);
        if (sent.length === 1) throw new TypeError("navigation cancelled");
        return { revision: 2, content: applyOps(baseContent, ops) };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const view = await mount();
    act(() => view.result.current.dispatch([renameLesson]));
    act(() => {
      view.unmount();
    });
    await flushAsync();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([renameLesson]);

    const remounted = await mount();
    expect(remounted.result.current.status).toBe("saving");
    await autosave();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual([renameLesson]);
    expect(remounted.result.current.status).toBe("saved");
    expect(remounted.result.current.content?.modules[0].lessons[0].title).toBe("Renamed");
  });
});
