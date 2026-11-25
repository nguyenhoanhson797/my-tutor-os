import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { LessonPlayer } from "@/features/player/LessonPlayer";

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

function baseRespond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments/e1") {
    return {
      id: "e1",
      release_id: "r1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l1",
      completed_lesson_ids: [],
      progress_percent: 10,
    };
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

async function renderPlayer() {
  render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
  expect(await screen.findByText("Welcome to React.", { selector: "p" })).toBeInTheDocument();
}

function outlinePanel() {
  return document.getElementById("lesson-outline");
}

function chatPanel() {
  return document.getElementById("lesson-chat");
}

beforeEach(() => {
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
