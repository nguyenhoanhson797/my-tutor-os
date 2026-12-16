import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { LessonLayout } from "@/features/player/LessonLayout";
import { LessonPlayer } from "@/features/player/LessonPlayer";
import { LessonSessionProvider } from "@/features/player/useLessonSession";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const openActivity = vi.hoisted(() => vi.fn());

vi.mock("@/shared/agent-activity/AgentActivityProvider", () => ({
  useOptionalAgentActivity: () => ({
    openActivity,
    closeActivity: vi.fn(),
    request: null,
    adapter: undefined,
  }),
}));

const blocks = [
  { id: "b1", type: "rich_text", schemaVersion: 1, data: { markdown: "Welcome to React." } },
  {
    id: "c1",
    type: "flashcards",
    schemaVersion: 1,
    data: { cards: [{ id: "card1", front: "Front 1", back: "Back 1" }] },
  },
];

const release = {
  id: "r1",
  course_id: "c1",
  title: "Fullstack Engineering",
  description: "",
  release_number: 2,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Foundations",
      position: 1,
      lessons: [
        { id: "l1", title: "React Components", position: 1, blocks },
        { id: "l2", title: "State Management", position: 2, blocks: [] },
      ],
    },
    {
      id: "m2",
      title: "Practice",
      position: 2,
      lessons: [{ id: "l3", title: "Build a form", position: 1, blocks: [] }],
    },
  ],
};

const lessonReader = {
  enrollment_id: "e1",
  release_id: "r1",
  lesson: { id: "l1", title: "React Components", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

function enrollment(overrides: { completed?: string[]; resume?: string | null } = {}) {
  return {
    id: "e1",
    release_id: "r1",
    course_id: "c1",
    learner_id: "u1",
    status: "active",
    resume_lesson_id: overrides.resume === undefined ? "l1" : overrides.resume,
    completed_lesson_ids: overrides.completed ?? [],
    progress_percent: 10,
  };
}

function baseRespond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments/e1") {
    return enrollment();
  }
  if (base === "/releases/r1") return release;
  if (base === "/enrollments/e1/lessons/l1") return lessonReader;
  if (base === "/enrollments/e1/notes/b1") {
    return {
      enrollment_id: "e1",
      block_id: "b1",
      text: "",
      reflection: "",
      bookmarked: false,
      updated_at: null,
    };
  }
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  return {};
}

/** media queries answer per breakpoint so a test can be 390, 1024 or 1440. */
function stubViewport({ wide, xl }: { wide: boolean; xl: boolean }) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("1024")
        ? wide
        : query.includes("1440")
          ? xl
          : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

// The session starts a private-note read when the first block becomes visible.
// Flush its resolved promise inside act so a fast test cannot finish while the
// note state update is still pending.
async function flushPendingNote() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function renderPlayer() {
  render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
  expect(await screen.findByText("Welcome to React.", { selector: "p" })).toBeInTheDocument();
  await flushPendingNote();
}

async function renderPlayerWithMode(mode: "lesson" | "tutor") {
  render(
    <LessonSessionProvider enrollmentId="e1" lessonId="l1">
      <LessonLayout mode={mode} />
    </LessonSessionProvider>,
  );
  expect(await screen.findByText("Welcome to React.", { selector: "p" })).toBeInTheDocument();
  await flushPendingNote();
}

function pressMenuItem(item: HTMLElement, key: "Enter" | "Space") {
  const isEnter = key === "Enter";
  return fireEvent.keyDown(item, {
    key: isEnter ? "Enter" : " ",
    code: isEnter ? "Enter" : "Space",
    keyCode: isEnter ? 13 : 32,
    which: isEnter ? 13 : 32,
  });
}

function outlinePanel() {
  return document.getElementById("lesson-outline");
}

function chatPanel() {
  return document.getElementById("lesson-chat");
}

beforeEach(() => {
  openActivity.mockClear();
  vi.mocked(platformFetch).mockImplementation(async (path: string) => baseRespond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("lesson player at 1440 and above", () => {
  beforeEach(() => stubViewport({ wide: true, xl: true }));

  it("draws one compact bar with the course, lesson, progress, lesson nav and toggles", async () => {
    await renderPlayer();

    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    const bar = crumb.closest("header");
    expect(bar).not.toBeNull();
    expect(within(bar as HTMLElement).getByText("Fullstack Engineering")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByText("React Components")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByText("0 of 2 blocks completed")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByLabelText("Lesson progress")).toBeInTheDocument();

    // The first lesson has no previous; the next one is a real link.
    expect(within(bar as HTMLElement).getByRole("button", { name: "Previous lesson" })).toBeDisabled();
    expect(within(bar as HTMLElement).getByRole("link", { name: "Next lesson" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l2",
    );

    expect(within(bar as HTMLElement).getByRole("button", { name: "Lesson outline" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(bar as HTMLElement).getByRole("button", { name: "Tutor panel" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(bar as HTMLElement).getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("carries the chromeless activity entry in its bar, opening the session-scoped drawer", async () => {
    await renderPlayer();

    const bar = screen.getByRole("navigation", { name: "Breadcrumb" }).closest("header");
    expect(bar).not.toBeNull();
    const entry = within(bar as HTMLElement).getByRole("button", {
      name: "Open agent activity",
    });
    expect(entry).toHaveAttribute("aria-haspopup", "dialog");
    expect(entry).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(entry);
    expect(openActivity).toHaveBeenCalledWith({ scope: "session", id: "" });
  });

  it("lists modules and lessons, marks the open lesson and links every visitable lesson", async () => {
    await renderPlayer();

    const outline = within(outlinePanel() as HTMLElement);
    const nav = outline.getByRole("navigation", { name: "Course outline" });
    expect(within(nav).getByText("Foundations")).toBeInTheDocument();
    expect(within(nav).getByText("Practice")).toBeInTheDocument();

    const current = within(nav).getByRole("link", { name: "React Components" });
    expect(current).toHaveAttribute("aria-current", "page");
    expect(current).toHaveAttribute("href", "/learn/courses/e1/lessons/l1");

    const next = within(nav).getByRole("link", { name: "State Management" });
    expect(next).not.toHaveAttribute("aria-current");
    expect(next).toHaveAttribute("href", "/learn/courses/e1/lessons/l2");
    expect(within(nav).getByRole("link", { name: "Build a form" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l3",
    );
    expect(outline.getByRole("link", { name: "Course map" })).toHaveClass(
      "min-h-control",
      "lg:min-h-0",
    );
  });

  it("carries an explicit view mode on outline lesson links", async () => {
    await renderPlayerWithMode("lesson");
    const outline = within(outlinePanel() as HTMLElement);
    expect(outline.getByRole("link", { name: "State Management" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l2?mode=lesson",
    );
    expect(outline.getByRole("link", { name: "Build a form" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l3?mode=lesson",
    );
  });

  it("shows the lesson ordinal against the whole course, across modules", async () => {
    await renderPlayer();

    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    const bar = crumb.closest("header") as HTMLElement;
    // l1 is the first of the course's three lessons, not the first of its module.
    expect(within(bar).getByText("Lesson 1 of 3")).toBeInTheDocument();
    // The block progress the bar already carried is still there beside it.
    expect(within(bar).getByText("0 of 2 blocks completed")).toBeInTheDocument();
    // The lesson's own header carries the same ordinal, so a phone that has no
    // room for the chip in the 48px bar still reads the place in the course.
    const article = screen.getByRole("heading", { name: "React Components" });
    expect(within(article.closest("header") as HTMLElement).getByText("Lesson 1 of 3")).toBeInTheDocument();
  });

  it("gives the ordinal the middle and last lessons, and a single-lesson course says 1 of 1", async () => {
    // The fixture is l1 (module 1), l2 (module 1), l3 (module 2): first, middle, last.
    // Each lesson is opened in turn and must read its own place in the course.
    const lessonTitles: Record<string, string> = {
      l1: "React Components",
      l2: "State Management",
      l3: "Build a form",
    };
    const readerFor = (lessonId: string) => ({
      ...lessonReader,
      lesson: {
        id: lessonId,
        title: lessonTitles[lessonId],
        position: 1,
        blocks: lessonId === "l1" ? blocks : [],
      },
    });

    for (const [index, lessonId] of ["l1", "l2", "l3"].entries()) {
      vi.mocked(platformFetch).mockImplementation(async (path: string) => {
        const base = path.split("?")[0];
        if (base === `/enrollments/e1/lessons/${lessonId}`) return readerFor(lessonId) as never;
        return baseRespond(path) as never;
      });
      const rendered = render(<LessonPlayer enrollmentId="e1" lessonId={lessonId} />);
      const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
      const bar = crumb.closest("header") as HTMLElement;
      // The bar and the lesson's own header both carry it, so one lesson's
      // string appears once in each.
      expect(within(bar).getByText(`Lesson ${index + 1} of 3`)).toBeInTheDocument();
      rendered.unmount();
    }

    // A course with one lesson still reads honestly rather than dropping the count.
    const singleRelease = {
      ...release,
      modules: [
        { ...release.modules[0], lessons: [release.modules[0].lessons[0]] },
      ],
    };
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/releases/r1") return singleRelease as never;
      return baseRespond(path) as never;
    });
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(crumb.closest("header") as HTMLElement).getByText("Lesson 1 of 1"),
    ).toBeInTheDocument();
  });

  it("marks not-started lessons Upcoming and never labels a completed or current one that way", async () => {
    const readerForLesson = (lessonId: string, title: string) => ({
      ...lessonReader,
      lesson: { id: lessonId, title, position: 1, blocks: [] },
    });
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/enrollments/e1") {
        return enrollment({ completed: ["l1"], resume: "l2" }) as never;
      }
      if (base === "/enrollments/e1/lessons/l2") {
        return readerForLesson("l2", "State Management") as never;
      }
      return baseRespond(path) as never;
    });

    render(<LessonPlayer enrollmentId="e1" lessonId="l2" />);
    await screen.findByRole("navigation", { name: "Course outline" });

    const nav = within(outlinePanel() as HTMLElement).getByRole("navigation", {
      name: "Course outline",
    });
    // l1 is done, l2 is where the learner left off, l3 has not been started.
    expect(within(nav).getByText("Completed").closest("li")).toHaveTextContent(
      "React Components",
    );
    expect(within(nav).getByText("Current lesson").closest("li")).toHaveTextContent(
      "State Management",
    );
    expect(within(nav).getAllByText("Upcoming")).toHaveLength(1);
    expect(within(nav).getByText("Upcoming").closest("li")).toHaveTextContent("Build a form");
  });

  it("keeps a re-opened finished lesson marked Completed instead of Upcoming", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/enrollments/e1") {
        return enrollment({ completed: ["l1"], resume: "l1" }) as never;
      }
      return baseRespond(path) as never;
    });
    await renderPlayer();

    const nav = within(outlinePanel() as HTMLElement).getByRole("navigation", {
      name: "Course outline",
    });
    // Opening a lesson does not erase the fact that it was finished.
    expect(within(nav).getByText("Completed").closest("li")).toHaveTextContent(
      "React Components",
    );
    expect(within(nav).queryByText("Current lesson")).toBeNull();
    expect(within(nav).getAllByText("Upcoming")).toHaveLength(2);
  });

  it("opens and closes the tutor column without turning it into a dialog", async () => {
    await renderPlayer();

    expect(chatPanel()).not.toBeNull();
    expect(chatPanel()).toHaveClass("2xl:w-tutor-drawer");
    expect(screen.queryByRole("dialog")).toBeNull();

    // The lesson keeps its own scroller, so a panel toggle never loses the place.
    const main = screen.getByRole("main");
    main.scrollTop = 240;

    fireEvent.click(screen.getByRole("button", { name: "Tutor panel" }));
    expect(chatPanel()).toBeNull();
    expect(screen.getByRole("button", { name: "Tutor panel" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("main")).toBe(main);
    expect(main.scrollTop).toBe(240);

    fireEvent.click(screen.getByRole("button", { name: "Tutor panel" }));
    expect(chatPanel()).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("focus mode hides both panels, and Ctrl+. brings them back", async () => {
    await renderPlayer();
    expect(outlinePanel()).not.toBeNull();
    expect(chatPanel()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Focus mode" }));
    expect(outlinePanel()).toBeNull();
    expect(chatPanel()).toBeNull();
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    expect(outlinePanel()).not.toBeNull();
    expect(chatPanel()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("uses the wide content beam while prose keeps the reading measure", async () => {
    await renderPlayer();

    const heading = screen.getByRole("heading", { name: "React Components" });
    const article = heading.closest(".max-w-content-feature");
    expect(article).not.toBeNull();
    expect(article).toHaveClass("w-full");

    const prose = screen.getByText("Welcome to React.", { selector: "p" }).closest(".max-w-reading");
    expect(prose).not.toBeNull();

    const media = screen.getByText("Front 1").closest(".max-w-content-feature");
    expect(media).not.toBeNull();
    expect(media).not.toBe(article);
  });
});

describe("lesson player below 1024", () => {
  beforeEach(() => stubViewport({ wide: false, xl: false }));

  // The failure these pin: on a phone the bar wrapped to two rows, and the
  // panel and lesson toggles crowded the title instead of folding away.
  it("keeps one 48px bar and folds the secondary controls into the overflow menu", async () => {
    await renderPlayer();

    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    const bar = crumb.closest("header") as HTMLElement;
    expect(bar).not.toBeNull();
    const row = bar.querySelector("div");
    expect(row?.className).toContain("h-12");
    expect(row?.className).not.toContain("flex-wrap");

    // Compact progress stays in the bar; the sentence is the wide form.
    expect(within(bar).getByText("0/2")).toBeInTheDocument();

    // The inline panel toggles are the wide form, hidden below lg.
    let inline = screen.getByRole("button", { name: "Lesson outline" }).parentElement;
    while (inline && !inline.className.includes("lg:flex")) inline = inline.parentElement;
    expect(inline).not.toBeNull();
    expect(inline?.className).toContain("hidden");
    expect(inline?.className).toContain("lg:flex");

    const menuButton = screen.getByRole("button", { name: "More actions" });
    expect(menuButton.className).toContain("lg:hidden");

    fireEvent.click(menuButton);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Previous lesson" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(menu).getByRole("menuitem", { name: "Next lesson" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Show tutor" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Focus mode" })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Show lesson outline" }));

    expect(outlinePanel()).not.toBeNull();
    expect(outlinePanel()).toHaveAttribute("role", "dialog");
  });

  it("starts with both panels closed and opens the outline as a focus-trapped drawer", async () => {
    await renderPlayer();
    expect(outlinePanel()).toBeNull();
    expect(chatPanel()).toBeNull();
    expect(screen.getByRole("button", { name: "Lesson outline" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    fireEvent.click(screen.getByRole("button", { name: "Lesson outline" }));
    const panel = outlinePanel() as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel).toHaveAttribute("role", "dialog");
    expect(panel).toHaveAttribute("aria-modal", "true");
    expect(panel).toHaveClass("w-block-drawer");
    expect(panel).toHaveClass("lg:static");
    expect(panel.contains(document.activeElement)).toBe(true);

    // Shift+Tab on the first control wraps to the last one inside the drawer.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab", shiftKey: true });
    const courseMap = within(panel).getByRole("link", { name: "Course map" });
    expect(document.activeElement).toBe(courseMap);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
    });
    expect(outlinePanel()).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Lesson outline" }),
    );
  });

  it("opens the tutor as a drawer and keeps the chat working there", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: { method?: string }) => {
        const base = path.split("?")[0];
        if (base === "/agent/tasks" && options?.method === "POST") return { id: "t1" } as never;
        if (base === "/agent/tasks/t1/events") {
          return {
            events: [
              { seq: 1, type: "content", payload: { text: "A hook lets state follow a component." } },
              { seq: 2, type: "done", payload: {} },
            ],
            next_seq: 2,
            done: true,
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    await renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Tutor panel" }));
    const drawer = await screen.findByRole("dialog");
    expect(drawer).toHaveClass("w-tutor-drawer");
    expect(drawer).toHaveClass("2xl:static");

    const input = within(drawer).getByRole("textbox");
    fireEvent.change(input, { target: { value: "What is a hook?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    expect(await screen.findByText("A hook lets state follow a component.")).toBeInTheDocument();
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(([path]) => String(path) === "/agent/tasks");
    expect(call?.[1]).toMatchObject({
      body: {
        task_type: "learner_chat",
        inputs: { message: "What is a hook?", enrollment_id: "e1", lesson_id: "l1" },
      },
    });

    fireEvent.click(within(drawer).getByRole("button", { name: "Hide tutor" }));
    expect(chatPanel()).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Tutor panel" })).toHaveAttribute(
        "aria-expanded",
        "false",
      ),
    );
  });

  it("opens the Read outline drawer from the keyboard with Enter and Space", async () => {
    await renderPlayer();

    for (const key of ["Enter", "Space"] as const) {
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      const item = await screen.findByRole("menuitem", { name: "Show lesson outline" });
      act(() => item.focus());
      expect(pressMenuItem(item, key)).toBe(false);

      await waitFor(() => expect(outlinePanel()).not.toBeNull());
      const panel = outlinePanel() as HTMLElement;
      expect(panel).toHaveAttribute("role", "dialog");
      expect(panel.contains(document.activeElement)).toBe(true);

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
      });
      await waitFor(() => expect(outlinePanel()).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "More actions" }));
    }
  });

  it("runs Show tutor from the keyboard with Enter and Space", async () => {
    await renderPlayer();

    for (const key of ["Enter", "Space"] as const) {
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      const item = await screen.findByRole("menuitem", { name: "Show tutor" });
      act(() => item.focus());
      expect(pressMenuItem(item, key)).toBe(false);

      await waitFor(() => {
        expect(chatPanel()).not.toBeNull();
        expect(chatPanel()).toHaveAttribute("role", "dialog");
      });

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
      });
      await waitFor(() => expect(chatPanel()).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "More actions" }));
    }
  });

  it("runs Focus mode and Exit focus mode from the keyboard with Enter and Space", async () => {
    await renderPlayer();

    for (const key of ["Enter", "Space"] as const) {
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      const item = await screen.findByRole("menuitem", { name: "Focus mode" });
      act(() => item.focus());
      expect(pressMenuItem(item, key)).toBe(false);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
      });
      expect(outlinePanel()).toBeNull();
      expect(chatPanel()).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      const exit = await screen.findByRole("menuitem", { name: "Exit focus mode" });
      act(() => exit.focus());
      expect(pressMenuItem(exit, key)).toBe(false);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      });
    }
  });

  it("keeps the lesson full width at 390 and closes an open drawer with Escape", async () => {
    await renderPlayer();

    const main = screen.getByRole("main");
    expect(main).toHaveClass("min-w-0", "flex-1");
    const article = screen.getByRole("heading", { name: "React Components" }).closest(".w-full");
    expect(article).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Lesson outline" }));
    expect(outlinePanel()).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
    });
    expect(outlinePanel()).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    expect(screen.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
