import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { LessonExperience, type LessonMode } from "@/features/tutor/LessonExperience";
import { AppShellProvider } from "@/context/AppShellContext";

import { createBackend, type BackendOptions, type Init } from "./fixtures";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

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

    expect(await screen.findByRole("button", { name: "Mark lesson read" })).toBeInTheDocument();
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

  it("draws neither view while the saved choice loads", async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    mount({ view: "tutor" }, undefined, async (path, _init, next) => {
      if (path === "/lesson-settings") await gate;
      return next();
    });

    expect(await screen.findByRole("status")).toHaveTextContent("Loading…");
    expect(tutorIsOpen()).not.toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();

    release();
    expect(await screen.findByRole("log")).toBeInTheDocument();
  });

  it("opens the Guided default when the saved choice cannot be read", async () => {
    mount({ settingsFail: true });

    expect(await screen.findByRole("log")).toBeInTheDocument();
    expect(lessonIsOpen()).not.toBeInTheDocument();
  });
});
