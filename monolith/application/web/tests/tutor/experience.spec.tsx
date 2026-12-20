import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { LessonExperience, type LessonMode } from "@/features/tutor/LessonExperience";
import { AppShellProvider } from "@/context/AppShellContext";
import { resetDeferredChunks } from "@/tests/setup/dynamic";

import { createBackend, type BackendOptions, type Init } from "./fixtures";

/** Probes for the two lazy chunks: called only when the component they wrap renders. */
const LessonLayoutProbe = vi.hoisted(() => vi.fn());
const MarkdownProbe = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

// The Read face and the Markdown renderer are lazy chunks. Both are wrapped so a
// test can see whether their code has been imported, without weakening what
// they do: the wrapper records the call and renders the real component.
vi.mock("@/features/player/LessonPlayer", async () => {
  const actual = await vi.importActual<typeof import("@/features/player/LessonPlayer")>(
    "@/features/player/LessonPlayer",
  );
  const { LessonLayout: Layout } = actual;
  function LessonLayout(props: Parameters<typeof Layout>[0]) {
    LessonLayoutProbe(props);
    return <Layout {...props} />;
  }
  return { ...actual, LessonLayout };
});

vi.mock("@/shared/blocks/LearnerMarkdown", async () => {
  const actual = await vi.importActual<typeof import("@/shared/blocks/LearnerMarkdown")>(
    "@/shared/blocks/LearnerMarkdown",
  );
  const Markdown = actual.default;
  function Probe(props: Parameters<typeof Markdown>[0]) {
    MarkdownProbe(props);
    return <Markdown {...props} />;
  }
  return { default: Probe };
});

// The faces and the Markdown bodies are lazy chunks. Next starts each chunk's
// import when its module is evaluated; this stand-in starts it at first render,
// so a test can state that the face which is not open has not loaded its code.
vi.mock("next/dynamic", async () => {
  const { dynamicForTests } = await import("@/tests/setup/dynamic");
  return {
    default: (loader: unknown, options?: unknown) =>
      dynamicForTests(loader as never, { ...(options as object), defer: true }),
  };
});

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const openActivity273 = vi.hoisted(() => vi.fn());

vi.mock("@/shared/agent-activity/AgentActivityProvider", () => ({
  useOptionalAgentActivity: () => ({
    openActivity: openActivity273,
    closeActivity: vi.fn(),
    request: null,
    adapter: undefined,
  }),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function mount(
  options: BackendOptions,
  initialMode?: LessonMode,
  wrap?: (path: string, init: Init | undefined, next: () => Promise<unknown>) => Promise<unknown>,
) {
  // Every mount starts with cold lazy chunks, so "not loaded yet" means this test.
  resetDeferredChunks();
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(async (path: string, init?: Init) => {
    const next = () => backend.respond(path, init);
    return (wrap ? wrap(path, init, next) : next()) as never;
  });
  render(
    <AppShellProvider>
      <LessonExperience enrollmentId="e1" lessonId="l1" initialMode={initialMode} />
    </AppShellProvider>,
  );
  return backend;
}

/** A server that stores no view choice at all, so the Guided default applies. */
const noSavedView = async (path: string, _init: Init | undefined, next: () => Promise<unknown>) =>
  path === "/lesson-settings" ? {} : next();

const tutorIsOpen = () => screen.queryByRole("log");
const lessonIsOpen = () => screen.queryByRole("button", { name: "Mark lesson read" });

describe("which view opens", () => {
  it("opens the lesson page when the saved choice is the lesson", async () => {
    mount({ view: "lesson" });

    // Guided is the face at mount; the saved Read view takes over as soon as the
    // settings answer, before the learner has anything to do on the Guided face.
    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    // The switch is driven by the settings payload alone: one read, no save.
    expect(tutorIsOpen()).not.toBeInTheDocument();
  });

  it("opens the guided face when nothing is saved", async () => {
    mount({}, undefined, noSavedView);

    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
  });

  it("carries the chromeless activity entry on the guided face, opening the session-scoped drawer (item 273)", async () => {
    openActivity273.mockClear();
    mount({}, "tutor");

    const entry = await screen.findByRole("button", { name: "Open agent activity" });
    expect(entry).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(entry);
    expect(openActivity273).toHaveBeenCalledWith({ scope: "session", id: "" });
  });

  it("opens the tutor when the saved choice is the tutor", async () => {
    mount({ view: "tutor" });

    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
  });

  it("lets ?mode=lesson beat a saved tutor choice without saving anything", async () => {
    const backend = mount({ view: "tutor" }, "lesson");

    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    expect(tutorIsOpen()).not.toBeInTheDocument();
    await waitFor(() => expect(backend.callsTo("/lesson-settings", "GET")).toHaveLength(1));
    expect(backend.callsTo("/lesson-settings", "PUT")).toHaveLength(0);
  });

  it("lets ?mode=tutor beat a saved lesson choice without saving anything", async () => {
    const backend = mount({ view: "lesson" }, "tutor");

    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(backend.callsTo("/lesson-settings", "PUT")).toHaveLength(0);
  });

  it("saves the choice when the learner switches in the page, and keeps the URL in step", async () => {
    const backend = mount({ view: "lesson" });

    fireEvent.click(await screen.findByRole("radio", { name: "Guided" }));

    expect(await screen.findByRole("log")).toBeInTheDocument();
    await waitFor(() =>
      expect(backend.callsTo("/lesson-settings", "PUT")[0]?.init).toMatchObject({
        body: { view: "tutor" },
      }),
    );
    expect(window.location.search).toContain("mode=tutor");

    fireEvent.click(screen.getByRole("radio", { name: "Read" }));
    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    await waitFor(() => expect(backend.state.view).toBe("lesson"));
    expect(window.location.search).toContain("mode=lesson");
  });

  it("carries an explicit ?mode= on Guided outline links", async () => {
    mount({ view: "lesson" }, "tutor");
    await screen.findByRole("log");
    const links = screen.getAllByRole("link", { name: "Triangles" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/learn/courses/e1/lessons/l2?mode=tutor");
    }
  });

  it("leaves outline links bare when the saved view supplied the face", async () => {
    mount({ view: "tutor" });
    await screen.findByRole("log");
    const links = screen.getAllByRole("link", { name: "Triangles" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/learn/courses/e1/lessons/l2");
    }
  });

  it("leaves Read outline links bare when a saved Read view supplied the face", async () => {
    mount({ view: "lesson" });
    await screen.findByRole("button", { name: "Mark lesson read" });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Show lesson outline" }));
    const outline = document.getElementById("lesson-outline") as HTMLElement;
    expect(outline).not.toBeNull();
    expect(within(outline).getByRole("link", { name: "Triangles" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l2",
    );
  });

  it("keeps the explicit mode on outline links after switching in the page", async () => {
    mount({ view: "lesson" });
    fireEvent.click(await screen.findByRole("radio", { name: "Guided" }));
    await screen.findByRole("log");
    const links = screen.getAllByRole("link", { name: "Triangles" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/learn/courses/e1/lessons/l2?mode=tutor");
    }
  });

  it("carries an explicit ?mode=lesson on Read outline links", async () => {
    mount({ view: "tutor" }, "lesson");
    await screen.findByRole("button", { name: "Mark lesson read" });
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Show lesson outline" }));
    const outline = document.getElementById("lesson-outline") as HTMLElement;
    expect(outline).not.toBeNull();
    expect(within(outline).getByRole("link", { name: "Triangles" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l2?mode=lesson",
    );
  });

  it("draws no placeholder and no Read face while the saved choice loads", async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const backend = mount({ view: "lesson" }, undefined, async (path, init, next) => {
      if (path !== "/lesson-settings" || init?.method === "PUT") return next();
      const answer = await next();
      await gate;
      return answer;
    });

    // First paint is never held behind /lesson-settings: Guided is on screen at
    // once, with no blocking placeholder and nothing from the Read face.
    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    await waitFor(() => expect(backend.callsTo("/lesson-settings", "GET")).toHaveLength(1));
    expect(backend.callsTo("/lesson-settings", "PUT")).toHaveLength(0);

    release();
    // The saved view then takes over, because the learner has not chosen a face in this visit.
    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    expect(tutorIsOpen()).not.toBeInTheDocument();
  });

  it("keeps the Guided face when /lesson-settings never answers", async () => {
    mount({ view: "lesson" }, undefined, async (path, _init, next) => {
      if (path === "/lesson-settings") await new Promise(() => {});
      return next();
    });

    // Guided is the default face, and nothing about the pending read can withhold it.
    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("opens the explicit ?mode= without waiting for /lesson-settings", async () => {
    const backend = mount({ view: "tutor" }, "lesson", async (path, _init, next) => {
      if (path === "/lesson-settings") await new Promise(() => {});
      return next();
    });

    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    expect(tutorIsOpen()).not.toBeInTheDocument();
    expect(backend.callsTo("/lesson-settings", "PUT")).toHaveLength(0);
  });

  it("keeps the face the learner picked when the saved view arrives later", async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    // The saved Read view is held in flight; the learner looks at both faces and
    // settles on Guided before it answers.
    const backend = mount({ view: "lesson" }, undefined, async (path, init, next) => {
      if (path !== "/lesson-settings" || init?.method === "PUT") return next();
      const answer = await next();
      await gate;
      return answer;
    });

    await screen.findByRole("log");
    fireEvent.click(await screen.findByRole("radio", { name: "Read" }));
    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("radio", { name: "Guided" }));
    expect(await screen.findByRole("log")).toBeInTheDocument();

    // The held GET now answers with the saved Read view.
    await act(async () => {
      release();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    // The late saved Read view must not override the learner's own pick (Guided).
    expect(backend.callsTo("/lesson-settings", "GET")).toHaveLength(1);
    expect(tutorIsOpen()).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
  });

  it("opens the Guided default when the saved choice cannot be read", async () => {
    mount({ settingsFail: true });

    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
    // A settings outage leaves no error on the lesson itself.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the faces are split", () => {
  it("does not load the Read face or its Markdown renderer while Guided is on screen", async () => {
    mount({ view: "tutor" }, "tutor");

    expect(await screen.findByRole("log")).toBeInTheDocument();
    // The reading player is its own chunk: nothing in it has been imported, and
    // neither has the Markdown renderer it would use.
    expect(LessonLayoutProbe).not.toHaveBeenCalled();
    expect(MarkdownProbe).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Mark lesson read" })).not.toBeInTheDocument();
  });

  it("loads the Read face only when the learner opens it", async () => {
    mount({ view: "tutor" }, "tutor");
    await screen.findByRole("log");
    expect(LessonLayoutProbe).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("radio", { name: "Read" }));

    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
    expect(LessonLayoutProbe).toHaveBeenCalled();
    // The document draws Markdown blocks, so the renderer chunk loads with it.
    await waitFor(() => expect(MarkdownProbe).toHaveBeenCalled());
  });

  it("keeps keyboard focus on the view switch across a face switch", async () => {
    mount({ view: "tutor" }, "tutor");
    const guided = await screen.findByRole("radio", { name: "Guided" });
    guided.focus();

    fireEvent.click(await screen.findByRole("radio", { name: "Read" }));
    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();

    // The control that was used belongs to the face that just unmounted: focus
    // must land on the same switch in the new face instead of falling to <body>.
    await waitFor(() => expect(screen.getByRole("radio", { name: "Read" })).toHaveFocus());

    fireEvent.click(screen.getByRole("radio", { name: "Guided" }));
    expect(await screen.findByRole("log")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Guided" })).toHaveFocus());
  });
});
