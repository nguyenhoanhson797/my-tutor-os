import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import { LessonExperience } from "@/features/tutor/LessonExperience";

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

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function mount(
  options: BackendOptions,
  initialMode: "lesson" | "tutor",
  failLesson = false,
) {
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(async (path: string, init?: Init) => {
    if (failLesson && path.startsWith("/enrollments/e1/lessons/")) throw new Error("gone");
    return backend.respond(path, init) as never;
  });
  render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode={initialMode} />);
  return backend;
}

describe("tutor transcript shell", () => {
  it("names the course and the lesson in its header and links to the course map", async () => {
    mount({ lead: "only_when_asked" }, "tutor");

    expect(await screen.findByText("Geometry Start · Angles")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Course map" })).toHaveAttribute(
      "href",
      "/learn/courses/e1",
    );
    expect(screen.getByRole("log", { name: "Tutor conversation" })).toBeInTheDocument();
  });

  it("switches back to the thread from the lesson without reloading the lesson", async () => {
    const backend = mount({ lead: "only_when_asked" }, "lesson");
    await screen.findByText("Which pair is complementary?");
    const lessonCalls = () =>
      backend.calls.filter(call => /^\/(enrollments\/e1|releases\/rel1)/.test(call.path)).length;
    const before = lessonCalls();

    fireEvent.click(screen.getByRole("button", { name: "Tutor view" }));

    expect(await screen.findByText("Today: Angles")).toBeInTheDocument();
    expect(window.location.search).toContain("mode=tutor");
    // The provider sits above both layouts, so the switch reads the lesson already loaded.
    expect(lessonCalls()).toBe(before);
  });

  it("shows the lesson's own questions only once the thread reaches them", async () => {
    mount({ lead: "only_when_asked" }, "tutor");

    expect(await screen.findByText("Today: Angles")).toBeInTheDocument();
    expect(screen.queryByText("Which pair is complementary?")).not.toBeInTheDocument();
    expect(screen.queryByText("Supplementary angles add to 180 degrees.")).not.toBeInTheDocument();
  });

  it("says so when the lesson cannot be loaded", async () => {
    mount({ lead: "only_when_asked" }, "tutor", true);

    expect(await screen.findByText("Lesson could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
  });
});
