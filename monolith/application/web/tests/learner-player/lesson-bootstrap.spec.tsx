/**
 * The lesson page's reads in one call (item 472 slice 2) and the hover prefetch that warms
 * the lesson a link opens.
 *
 * The bootstrap client's page-load reuse and its "no such route" memory are off under the
 * test env, as for the Today aggregate; this spec enables them (the production behaviour) so
 * the settings hook, the session and the thread share the one read and a fallback server is
 * probed once.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  resetLessonBootstrapCache,
  setLessonBootstrapCacheEnabledForTests,
} from "@/features/learner-home/lessonBootstrap";
import { LessonSessionProvider, useLesson } from "@/features/player/useLessonSession";
import { useLessonPrefetch } from "@/features/player/useLessonPrefetch";
import { LessonExperience } from "@/features/tutor/LessonExperience";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";

import { createBackend, type BackendOptions, type Init } from "../tutor/fixtures";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const bootstrapPath = (lessonId = "l1") => `/enrollments/e1/lessons/${lessonId}/bootstrap`;

function mount(options: BackendOptions = {}) {
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(async (path: string, init?: Init) => {
    // Without `bootstrap`, the fake backend is an older server: no such route (404).
    if (!options.bootstrap && /^\/enrollments\/e1\/lessons\/[^/]+\/bootstrap$/.test(String(path).split("?")[0])) {
      throw new PlatformApiError(404, { code: "not_found", message: "no route" } as never);
    }
    return backend.respond(path, init) as never;
  });
  return backend;
}

const requested = (path: string) =>
  vi
    .mocked(platformFetch)
    .mock.calls.filter(([called]) => String(called).split("?")[0] === path);

const readPaths = () =>
  new Set(vi.mocked(platformFetch).mock.calls.map(([path]) => String(path).split("?")[0]));

function SessionProbe() {
  const session = useLesson();
  return (
    <div>
      <p data-testid="status">{session.status}</p>
      <p data-testid="course">
        {session.release.status === "ready" ? session.release.data.title : ""}
      </p>
      <p data-testid="notes">{Object.keys(session.notes).sort().join(",")}</p>
      <p data-testid="note-h1">{session.notes.h1?.text ?? ""}</p>
    </div>
  );
}

beforeEach(() => {
  resetLessonBootstrapCache();
  setLessonBootstrapCacheEnabledForTests(true);
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  setLessonBootstrapCacheEnabledForTests(undefined);
  resetLessonBootstrapCache();
  cleanup();
  vi.mocked(platformFetch).mockReset();
});

describe("the lesson bootstrap", () => {
  it("draws the lesson from one aggregate read instead of the read waterfall", async () => {
    mount({ bootstrap: true });
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <SessionProbe />
      </LessonSessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    expect(screen.getByTestId("course")).toHaveTextContent("Geometry Start");

    // The page's data reads: the aggregate and the tutor's availability read, and nothing
    // else. The page's previous 6 + n reads (enrollment, release, reader, attempts, notes,
    // status, thread, settings) are all inside the one request.
    expect([...readPaths()].sort()).toEqual(["/agent/status", bootstrapPath()]);
  });

  it("draws a written note from the aggregate, with no per-block note read", async () => {
    mount({ bootstrap: true });
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <SessionProbe />
      </LessonSessionProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("note-h1")).toHaveTextContent("Private note on h1"),
    );
    // Every block is settled: the written note from the map, an empty note for the rest.
    expect(screen.getByTestId("notes")).toHaveTextContent("h1");
    expect(requested("/enrollments/e1/notes/h1")).toHaveLength(0);
  });

  it("reads attempts on its own when the aggregate's attempts domain failed (QA B2)", async () => {
    // The server answers a failed domain as null; the page must degrade, not crash.
    mount({ bootstrap: true, bootstrapOverrides: { attempts: null } });
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <SessionProbe />
      </LessonSessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    // The standalone attempts read, as the page made it before the aggregate.
    await waitFor(() => expect(requested("/enrollments/e1/attempts")).toHaveLength(1));
  });

  it("reads each block's note on its own when the aggregate's notes domain failed (QA B2)", async () => {
    mount({ bootstrap: true, bootstrapOverrides: { notes: null } });
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <SessionProbe />
      </LessonSessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    // The per-block note read, as the fallback path already made it; the page still draws.
    await waitFor(() =>
      expect(screen.getByTestId("note-h1")).toHaveTextContent("Private note on h1"),
    );
    expect(requested("/enrollments/e1/notes/h1")).toHaveLength(1);
  });

  it("keeps every individual read for a server without the aggregate (404)", async () => {    mount({ bootstrap: false });
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <SessionProbe />
      </LessonSessionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    expect(screen.getByTestId("course")).toHaveTextContent("Geometry Start");
    // The note still arrives through its own read on that path.
    await waitFor(() =>
      expect(screen.getByTestId("note-h1")).toHaveTextContent("Private note on h1"),
    );
    const paths = readPaths();
    for (const path of [
      bootstrapPath(),
      "/enrollments/e1",
      "/releases/rel1",
      "/enrollments/e1/lessons/l1",
      "/enrollments/e1/attempts",
      "/enrollments/e1/notes/h1",
      "/agent/status",
    ]) {
      expect(paths.has(path), path).toBe(true);
    }
    // The missing aggregate is probed once, not by every caller.
    expect(requested(bootstrapPath())).toHaveLength(1);
  });

  it("answers the guided face's thread and settings from the same aggregate", async () => {
    mount({ bootstrap: true, lead: "only_when_asked", view: "tutor" });
    render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
    await screen.findByRole("log");

    const paths = readPaths();
    expect(paths.has("/agent/lesson-threads/e1/l1")).toBe(false);
    expect(paths.has("/lesson-settings")).toBe(false);
    expect(requested(bootstrapPath())).toHaveLength(1);
  });

  it("keeps the thread and settings reads when the aggregate is missing", async () => {
    mount({ bootstrap: false, lead: "only_when_asked", view: "tutor" });
    render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
    await screen.findByRole("log");

    await waitFor(() => {
      const paths = readPaths();
      expect(paths.has("/lesson-settings")).toBe(true);
      expect(paths.has("/agent/lesson-threads/e1/l1")).toBe(true);
    });
    // Still one probe of the missing aggregate for the whole page.
    expect(requested(bootstrapPath())).toHaveLength(1);
  });
});

describe("a settled tutor turn with the page-load reuse on", () => {
  it("appears in the thread after refresh (QA B1)", async () => {
    // The aggregate is answered as a snapshot, as a real HTTP response is. The fake backend
    // hands out its live arrays, which would make even a cached answer look fresh.
    const backend = createBackend({ bootstrap: true, lead: "only_when_asked", view: "tutor" });
    vi.mocked(platformFetch).mockImplementation(async (path: string, init?: Init) => {
      const value = await backend.respond(path, init);
      return (
        String(path).includes("/bootstrap") ? JSON.parse(JSON.stringify(value)) : value
      ) as never;
    });
    render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
    const log = await screen.findByRole("log");
    // The thread opened from the aggregate: nothing was read for it separately.
    expect(requested("/agent/lesson-threads/e1/l1")).toHaveLength(0);

    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await within(log).findByText("Two angles add to 90 degrees.");

    const composer = screen.getByRole("textbox", {
      name: "Ask the AI Companion about this lesson…",
    });
    fireEvent.change(composer, { target: { value: "Why?" } });
    fireEvent.keyDown(composer, { key: "Enter", code: "Enter", keyCode: 13 });
    await waitFor(() => expect(backend.tasks()).toHaveLength(1));

    // The settled turn was stored, so the refresh must read it instead of reusing the
    // page-load answer: the user line and the reply stay on screen.
    await waitFor(() =>
      expect(requested("/agent/lesson-threads/e1/l1").length).toBeGreaterThan(0),
    );
    expect(await within(log).findByText("Tutor reply.")).toBeInTheDocument();
    expect(within(log).getByText("Why?")).toBeInTheDocument();
  });
});

describe("prefetching the lesson a link opens", () => {
  function HoverProbe({ lessonId }: { lessonId: string }) {
    const { handlersFor } = useLessonPrefetch("e1", "l1");
    return (
      <button type="button" {...handlersFor(lessonId)}>
        {lessonId}
      </button>
    );
  }

  function hoverCapable(matches: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("prefetches once on keyboard focus, and repeated hover adds nothing", async () => {
    hoverCapable(true);
    mount({ bootstrap: true });
    render(<HoverProbe lessonId="l2" />);

    const row = screen.getByRole("button", { name: "l2" });
    fireEvent.focus(row);
    await waitFor(() => expect(requested(bootstrapPath("l2"))).toHaveLength(1));

    fireEvent.mouseEnter(row);
    fireEvent.mouseEnter(row);
    fireEvent.focus(row);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    expect(requested(bootstrapPath("l2"))).toHaveLength(1);
  });

  it("waits out a pointer passing over and reads once when the hover holds", async () => {
    hoverCapable(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mount({ bootstrap: true });
      render(<HoverProbe lessonId="l2" />);
      const row = screen.getByRole("button", { name: "l2" });

      fireEvent.mouseEnter(row);
      expect(requested(bootstrapPath("l2"))).toHaveLength(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(requested(bootstrapPath("l2"))).toHaveLength(1);
      fireEvent.mouseEnter(row);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(requested(bootstrapPath("l2"))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("prefetches nothing on a touch device", async () => {
    hoverCapable(false);
    mount({ bootstrap: true });
    render(<HoverProbe lessonId="l2" />);

    const row = screen.getByRole("button", { name: "l2" });
    fireEvent.mouseEnter(row);
    fireEvent.focus(row);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    expect(requested(bootstrapPath("l2"))).toHaveLength(0);
  });

  it("never prefetches the lesson already open", async () => {
    hoverCapable(true);
    mount({ bootstrap: true });
    render(<HoverProbe lessonId="l1" />);

    fireEvent.focus(screen.getByRole("button", { name: "l1" }));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    expect(requested(bootstrapPath("l1"))).toHaveLength(0);
  });

  it("warms a course outline row, so opening that lesson reads it from the warm answer", async () => {
    hoverCapable(true);
    mount({ bootstrap: true, lead: "only_when_asked", view: "tutor" });
    render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
    await screen.findByRole("log");
    const map = await screen.findByRole("complementary", { name: "Lesson map" });

    const next = await within(map).findByRole("link", { name: "Triangles" });
    fireEvent.mouseEnter(next);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    expect(requested(bootstrapPath("l2"))).toHaveLength(1);

    // Opening the lesson uses the prefetched answer: no second read for it.
    cleanup();
    vi.mocked(platformFetch).mock.calls.length = 0;
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l2">
        <SessionProbe />
      </LessonSessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    expect(requested(bootstrapPath("l2"))).toHaveLength(0);
  });
});
