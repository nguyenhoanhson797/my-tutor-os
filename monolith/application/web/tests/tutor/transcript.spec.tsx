import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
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

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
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

  it("keeps the title, the secondary actions and the view switch in separate header groups", async () => {
    mount({ lead: "only_when_asked" }, "tutor");
    await screen.findByText("Today: Angles");

    const title = screen.getByText("Geometry Start · Angles");
    const identity = title.parentElement as HTMLElement;
    const header = identity.parentElement as HTMLElement;
    expect(header.tagName).toBe("HEADER");

    // back, avatar, title block, secondary actions, primary actions.
    const [back, avatar, identitySlot, secondary, primary] = Array.from(
      header.children,
    ) as HTMLElement[];
    expect(back).toHaveAttribute("aria-label", "Back to course overview");
    expect(avatar).toHaveAttribute("aria-hidden", "true");
    expect(identitySlot).toBe(identity);

    // Tutor style and the narrow-screen context trigger are one group…
    expect(secondary).toContainElement(screen.getByText("Tutor style"));
    expect(secondary).toContainElement(screen.getByRole("button", { name: /Lesson context ·/ }));
    // …and the map toggle plus Read/Guided are the other, never inside it.
    expect(within(primary).getByRole("button", { name: "Hide lesson map" })).toBeInTheDocument();
    expect(within(primary).getByRole("radio", { name: "Guided" })).toBeInTheDocument();
    expect(secondary.contains(primary)).toBe(false);
    expect(primary.contains(secondary)).toBe(false);
  });

  it("gives the Guided face a lesson map column, the transcript, and a notes rail", async () => {
    mount({ lead: "only_when_asked" }, "tutor");
    await screen.findByText("Today: Angles");

    const map = await screen.findByRole("complementary", { name: "Lesson map" });
    expect(within(map).getByRole("heading", { name: "Lesson map" })).toBeInTheDocument();
    expect(within(map).getByRole("navigation", { name: "Course outline" })).toBeInTheDocument();
    // The map lists the course, the open lesson and its first group.
    expect(within(map).getAllByText("Angles").length).toBeGreaterThan(0);
    expect(within(map).getAllByText("Triangles").length).toBeGreaterThan(0);
    expect(within(map).getByRole("button", { name: /Angles/ })).toBeInTheDocument();

    // The centre keeps the conversation; the right rail is the notes context.
    expect(screen.getByRole("log", { name: "Tutor conversation" })).toBeInTheDocument();
    const context = screen.getByRole("complementary", { name: "Lesson context" });
    expect(within(context).getByRole("heading", { name: "Private notes" })).toBeInTheDocument();

    // The map collapses to a rail through its own control and the header toggle.
    fireEvent.click(within(map).getByRole("button", { name: "Hide lesson map" }));
    expect(screen.queryByRole("complementary", { name: "Lesson map" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Show lesson map" })[0]);
    expect(await screen.findByRole("complementary", { name: "Lesson map" })).toBeInTheDocument();
  });

  it("switches back to the thread from the lesson without reloading the lesson", async () => {
    const backend = mount({ lead: "only_when_asked" }, "lesson");
    await screen.findByText("Which pair is complementary?");
    const lessonCalls = () =>
      backend.calls.filter(call => /^\/(enrollments\/e1|releases\/rel1)/.test(call.path)).length;
    const before = lessonCalls();

    fireEvent.click(screen.getByRole("radio", { name: "Guided" }));

    expect(await screen.findByText("Today: Angles")).toBeInTheDocument();
    expect(window.location.search).toContain("mode=tutor");
    // The provider sits above both layouts, so the switch reads the lesson already loaded.
    expect(lessonCalls()).toBe(before);
  });

  it("shows the lesson's own questions only once the thread reaches them", async () => {
    mount({ lead: "only_when_asked" }, "tutor");

    const log = await screen.findByRole("log", { name: "Tutor conversation" });
    expect(await screen.findByText("Today: Angles")).toBeInTheDocument();
    expect(within(log).queryByText("Which pair is complementary?")).not.toBeInTheDocument();
    expect(within(log).queryByText("Supplementary angles add to 180 degrees.")).not.toBeInTheDocument();
  });

  it("says so when the lesson cannot be loaded", async () => {
    mount({ lead: "only_when_asked" }, "tutor", true);

    expect(await screen.findByText("Lesson could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
  });

  it("groups the lesson map under headings and opens only the group in view", async () => {
    mount({ lead: "only_when_asked", completed: ["r1"] }, "tutor");
    await screen.findByRole("log", { name: "Tutor conversation" });

    const map = await screen.findByRole("complementary", { name: "Lesson map" });

    // The lesson opens on its first heading, so that group starts open.
    expect(within(map).getByRole("button", { name: /Angles/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(map).getByText("Two angles add to 90 degrees.")).toBeInTheDocument();
    expect(within(map).getByText("Which pair is complementary?")).toBeInTheDocument();

    // Every other group starts collapsed.
    const triangles = within(map).getByRole("button", { name: /Triangles/ });
    expect(triangles).toHaveAttribute("aria-expanded", "false");
    expect(within(map).queryByText("Triangles have three sides.")).not.toBeInTheDocument();

    // The completion state is the real one: a done block, a pending one.
    expect(within(map).getByText("Completed")).toBeInTheDocument();
    expect(within(map).getAllByText("Not started").length).toBeGreaterThan(0);

    // A learner can open another group without losing the one in view.
    fireEvent.click(triangles);
    expect(triangles).toHaveAttribute("aria-expanded", "true");
    expect(within(map).getByText("Triangles have three sides.")).toBeInTheDocument();

    // Stepping to a block marks its row current, and the row says so.
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    const questionRow = within(map).getByText("Which pair is complementary?").closest("li");
    await waitFor(() => expect(questionRow).toHaveAttribute("aria-current", "step"));
    expect(within(questionRow as HTMLElement).getByText("In progress")).toBeInTheDocument();
  });

  it("docks the same lesson map in the context drawer with notes beside it", async () => {
    mount({ lead: "only_when_asked" }, "tutor");
    await screen.findByText("Today: Angles");

    await screen.findByRole("complementary", { name: "Lesson map" });

    // Below 1440 the same context opens as a sheet from the header trigger.
    fireEvent.click(screen.getByRole("button", { name: /Lesson context ·/ }));
    const sheet = await screen.findByRole("dialog", { name: "Lesson context" });
    // The drawer body is the same map component, so the course and the open
    // lesson's labelled blocks are there too.
    expect(within(sheet).getByRole("navigation", { name: "Course outline" })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Triangles" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l2?mode=tutor",
    );
    expect(within(sheet).getByText("Two angles add to 90 degrees.")).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("radio", { name: "Notes" }));
    // The drawer's notes follow the block in view; there is no block picker.
    expect(await within(sheet).findByDisplayValue("Private note on h1")).toBeInTheDocument();
    expect(within(sheet).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows the in-view block's note, named by its first words, with no block picker", async () => {
    mount({ lead: "only_when_asked" }, "tutor");
    await screen.findByText("Today: Angles");

    const context = screen.getByRole("complementary", { name: "Lesson context" });
    // The lesson opens on its first block, so the rail shows that block's note.
    expect(await within(context).findByDisplayValue("Private note on h1")).toBeInTheDocument();
    expect(within(context).getByText("Angles")).toBeInTheDocument();
    expect(within(context).getByText("Heading")).toBeInTheDocument();
    expect(within(context).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(context).queryByText("Choose a block")).not.toBeInTheDocument();
    expect(within(context).queryByLabelText("Lesson block")).not.toBeInTheDocument();
  });

  it("follows the block in view and saves its note through the notes API", async () => {
    const backend = mount({ lead: "only_when_asked" }, "tutor");
    await screen.findByText("Today: Angles");
    const context = screen.getByRole("complementary", { name: "Lesson context" });
    await within(context).findByDisplayValue("Private note on h1");

    fireEvent.click(await screen.findByRole("button", { name: "Start" }));

    // The rail follows the reader to the next block and its own note.
    expect(await within(context).findByText("Two angles add to 90 degrees.")).toBeInTheDocument();
    const note = await within(context).findByDisplayValue("Private note on r1");
    expect(within(context).queryByDisplayValue("Private note on h1")).not.toBeInTheDocument();

    fireEvent.change(note, { target: { value: "Complementary means 90." } });
    fireEvent.click(within(context).getByRole("button", { name: "Save private note" }));

    await waitFor(() => expect(backend.callsTo("/enrollments/e1/notes/r1", "PUT").length).toBe(1));
    expect(backend.callsTo("/enrollments/e1/notes/r1", "PUT")[0].init?.body).toMatchObject({
      text: "Complementary means 90.",
    });
    expect(await within(context).findByDisplayValue("Complementary means 90.")).toBeInTheDocument();
    // A note write never touches the lesson's blocks.
    expect(backend.callsTo("/enrollments/e1/lessons/l1", "PUT")).toHaveLength(0);
  });

  it("asks the reader to open a block instead of offering a picker when none is in view", async () => {
    mount({ lead: "only_when_asked", lessonBlocks: [] }, "tutor");
    await screen.findByText("Today: Angles");

    const context = screen.getByRole("complementary", { name: "Lesson context" });
    expect(within(context).getByText("Open a block to add a note")).toBeInTheDocument();
    expect(within(context).queryByRole("combobox")).not.toBeInTheDocument();
  });
});
