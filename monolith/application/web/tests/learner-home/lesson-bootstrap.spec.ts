/**
 * GET /enrollments/{id}/lessons/{lessonId}/bootstrap: the contract check, the page-load reuse,
 * and one-section reads with the standalone fallback (item 472 slice 2).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { LessonSettingsView } from "@/features/learner-home/types";
import {
  fetchLessonBootstrap,
  invalidateLessonBootstrap,
  isLessonBootstrapView,
  LessonBootstrapUnavailable,
  prefetchLessonBootstrap,
  readLessonBootstrap,
  resetLessonBootstrapCache,
  setLessonBootstrapCacheEnabledForTests,
} from "@/features/learner-home/lessonBootstrap";

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const reader = {
  enrollment_id: "e1",
  release_id: "rel1",
  lesson: { id: "l1", title: "Angles", position: 1, blocks: [] },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

const bootstrapBody = () => ({
  enrollment: { id: "e1", release_id: "rel1", course_id: "c1", learner_id: "u1" },
  release: { id: "rel1", title: "Geometry", modules: [] },
  lesson: reader,
  attempts: { items: [], next_cursor: null },
  notes: {},
  thread: { conversation_id: "t1", turns: [] },
  lesson_settings: { view: "tutor", lead: "only_when_asked" },
});

const paths = () =>
  vi.mocked(platformFetch).mock.calls.map(call => String(call[0]));

beforeEach(() => {
  resetLessonBootstrapCache();
  setLessonBootstrapCacheEnabledForTests(true);
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => {
  setLessonBootstrapCacheEnabledForTests(undefined);
  resetLessonBootstrapCache();
});

describe("isLessonBootstrapView", () => {
  it("accepts the contract and refuses a body missing any key", () => {
    expect(isLessonBootstrapView(bootstrapBody())).toBe(true);
    // A failed domain is a null key, not a missing one: still the contract.
    expect(isLessonBootstrapView({ ...bootstrapBody(), attempts: null, notes: null })).toBe(true);
    for (const key of Object.keys(bootstrapBody())) {
      const body = bootstrapBody() as Record<string, unknown>;
      delete body[key];
      expect(isLessonBootstrapView(body), key).toBe(false);
    }
    expect(isLessonBootstrapView(null)).toBe(false);
    expect(isLessonBootstrapView([])).toBe(false);
  });
});

describe("fetchLessonBootstrap", () => {
  it("reads the aggregate once and reuses it, so a second caller costs no request", async () => {
    vi.mocked(platformFetch).mockResolvedValue(bootstrapBody() as never);

    const first = await fetchLessonBootstrap("e1", "l1");
    const second = await fetchLessonBootstrap("e1", "l1");

    expect(second).toBe(first);
    expect(paths()).toEqual(["/enrollments/e1/lessons/l1/bootstrap"]);
  });

  it("shares one in-flight request between callers that start together", async () => {
    let release: (value: unknown) => void = () => {};
    vi.mocked(platformFetch).mockImplementation(
      () => new Promise(resolve => (release = resolve)) as never,
    );

    const a = fetchLessonBootstrap("e1", "l1");
    const b = fetchLessonBootstrap("e1", "l1");
    release(bootstrapBody());

    await expect(a).resolves.toEqual(bootstrapBody());
    await expect(b).resolves.toEqual(bootstrapBody());
    expect(paths()).toEqual(["/enrollments/e1/lessons/l1/bootstrap"]);
  });

  it("refuses a body that is not the contract and remembers the aggregate is absent", async () => {
    vi.mocked(platformFetch).mockResolvedValue({ lesson: reader } as never);

    await expect(fetchLessonBootstrap("e1", "l1")).rejects.toBeInstanceOf(
      LessonBootstrapUnavailable,
    );
    await expect(fetchLessonBootstrap("e1", "l1")).rejects.toBeInstanceOf(
      LessonBootstrapUnavailable,
    );
    // The second call was answered without another request.
    expect(paths()).toEqual(["/enrollments/e1/lessons/l1/bootstrap"]);
  });

  it("tries a sick backend again: only 'no such route' is remembered", async () => {
    vi.mocked(platformFetch).mockRejectedValueOnce(
      new PlatformApiError(500, { code: "internal_error", message: "boom" } as never),
    );
    await expect(fetchLessonBootstrap("e1", "l1")).rejects.toBeInstanceOf(PlatformApiError);
    vi.mocked(platformFetch).mockResolvedValueOnce(bootstrapBody() as never);
    await expect(fetchLessonBootstrap("e1", "l1")).resolves.toEqual(bootstrapBody());
    expect(paths()).toHaveLength(2);
  });

  it("remembers a 404 so the next lesson mount does not pay the probe again", async () => {
    vi.mocked(platformFetch).mockRejectedValue(
      new PlatformApiError(404, { code: "not_found", message: "no route" } as never),
    );
    await expect(fetchLessonBootstrap("e1", "l1")).rejects.toBeInstanceOf(PlatformApiError);
    await expect(fetchLessonBootstrap("e1", "l2")).rejects.toBeInstanceOf(
      LessonBootstrapUnavailable,
    );
    expect(paths()).toEqual(["/enrollments/e1/lessons/l1/bootstrap"]);
  });
});

describe("prefetchLessonBootstrap", () => {
  it("warms the lesson and reports it, and a later read costs no request", async () => {
    vi.mocked(platformFetch).mockResolvedValue(bootstrapBody() as never);

    await expect(prefetchLessonBootstrap("e1", "l2")).resolves.toBe(true);
    await fetchLessonBootstrap("e1", "l2");

    expect(paths()).toEqual(["/enrollments/e1/lessons/l2/bootstrap"]);
  });

  it("reports a server without the aggregate without throwing", async () => {
    vi.mocked(platformFetch).mockRejectedValue(
      new PlatformApiError(404, { code: "not_found", message: "no route" } as never),
    );
    await expect(prefetchLessonBootstrap("e1", "l2")).resolves.toBe(false);
  });

  it("forgets one lesson's read when invalidated, so the next read is fresh", async () => {
    vi.mocked(platformFetch).mockResolvedValue(bootstrapBody() as never);
    await fetchLessonBootstrap("e1", "l1");
    await fetchLessonBootstrap("e1", "l1");
    expect(paths()).toHaveLength(1);

    invalidateLessonBootstrap("e1", "l1");
    await fetchLessonBootstrap("e1", "l1");
    expect(paths()).toHaveLength(2);

    // Another lesson's read is untouched by it.
    await fetchLessonBootstrap("e1", "l2");
    invalidateLessonBootstrap("e1", "l1");
    await fetchLessonBootstrap("e1", "l2");
    expect(paths()).toHaveLength(3);
  });
});

describe("readLessonBootstrap", () => {
  it("answers a section from the aggregate", async () => {
    vi.mocked(platformFetch).mockResolvedValue(bootstrapBody() as never);
    const standalone = vi.fn();

    const settings = await readLessonBootstrap({
      enrollmentId: "e1",
      lessonId: "l1",
      section: "settings",
      read: standalone,
      pick: bootstrap => bootstrap.lesson_settings,
    });

    expect(settings).toEqual({ view: "tutor", lead: "only_when_asked" });
    expect(standalone).not.toHaveBeenCalled();
    expect(paths()).toEqual(["/enrollments/e1/lessons/l1/bootstrap"]);
  });

  it("falls back to the standalone read when the aggregate is absent", async () => {
    vi.mocked(platformFetch).mockRejectedValueOnce(
      new PlatformApiError(404, { code: "not_found", message: "no route" } as never),
    );
    vi.mocked(platformFetch).mockResolvedValueOnce({ view: "lesson" } as never);
    const read = vi.fn(
      async (): Promise<LessonSettingsView> => ({ view: "lesson", lead: "kick_off_each_lesson" }),
    );

    const settings = await readLessonBootstrap({
      enrollmentId: "e1",
      lessonId: "l1",
      section: "settings",
      read,
      pick: bootstrap => bootstrap.lesson_settings,
    });

    expect(settings).toEqual({ view: "lesson", lead: "kick_off_each_lesson" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("falls back when the section came back null (that domain failed server-side)", async () => {
    vi.mocked(platformFetch).mockResolvedValue(
      { ...bootstrapBody(), lesson_settings: null } as never,
    );
    const read = vi.fn(
      async (): Promise<LessonSettingsView> => ({ view: "lesson", lead: "kick_off_each_lesson" }),
    );

    const settings = await readLessonBootstrap({
      enrollmentId: "e1",
      lessonId: "l1",
      section: "settings",
      read,
      pick: bootstrap => bootstrap.lesson_settings,
    });

    expect(settings).toEqual({ view: "lesson", lead: "kick_off_each_lesson" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads the standalone route directly when there are no ids to scope the aggregate", async () => {
    const read = vi.fn(
      async (): Promise<LessonSettingsView> => ({ view: "lesson", lead: "kick_off_each_lesson" }),
    );

    await readLessonBootstrap({
      section: "settings",
      read,
      pick: bootstrap => bootstrap.lesson_settings,
    });

    expect(read).toHaveBeenCalledTimes(1);
    expect(paths()).toEqual([]);
  });
});
