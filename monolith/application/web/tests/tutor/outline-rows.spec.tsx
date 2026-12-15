import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
// Import the modules, not the `@/shared/ui` barrel: the barrel pulls antd and
// every kit component, which is far more than this spec needs to render a row.
import { LessonOutline } from "@/shared/ui/LessonOutline";
import { LessonOrdinalChip } from "@/shared/ui/LessonOrdinalChip";
import {
  OutlineLessonStateChip,
  OutlineProgressMarker,
  OutlineRow,
} from "@/shared/ui/OutlineRow";

initI18n("en");

afterEach(() => cleanup());

const modules = [
  {
    id: "m1",
    title: "Module 1",
    lessons: [
      { id: "l1", title: "Intro" },
      { id: "l2", title: "Quiz", assessment: true },
    ],
  },
  { id: "m2", title: "Module 2", lessons: [{ id: "l3", title: "Deep dive" }] },
];

describe("the read outline and the edit outline share one row anatomy", () => {
  it("renders modules with their lessons and marks the current lesson alone", () => {
    render(<LessonOutline modules={modules} selectedLessonId="l1" onSelectLesson={() => {}} />);

    expect(screen.getByText("Module 1")).toBeInTheDocument();
    expect(screen.getByText("Deep dive")).toBeInTheDocument();

    const current = screen.getByRole("button", { name: /Intro/ });
    // A picker row is a button on this page, so it is "true" rather than
    // "page"; the link branch below keeps "page".
    expect(current).toHaveAttribute("aria-current", "true");
    expect(current.className).toContain("bg-accent");

    const other = screen.getByRole("button", { name: /Deep dive/ });
    expect(other).not.toHaveAttribute("aria-current");
    expect(other.className).not.toContain("bg-accent");
  });

  it("links a lesson when the caller supplies an href, and selects it otherwise", () => {
    const onSelect = vi.fn();
    const { unmount } = render(
      <LessonOutline
        modules={modules}
        selectedLessonId="l1"
        onSelectLesson={onSelect}
        hrefForLesson={id => `/learn/courses/e1/lessons/${id}`}
      />,
    );
    const link = screen.getByRole("link", { name: /Intro/ });
    expect(link).toHaveAttribute("href", "/learn/courses/e1/lessons/l1");
    expect(link).toHaveAttribute("aria-current", "page");
    unmount();

    render(<LessonOutline modules={modules} onSelectLesson={onSelect} />);
    screen.getByRole("button", { name: /Intro/ }).click();
    expect(onSelect).toHaveBeenCalledWith("l1");
  });

  it("marks an assessment lesson with the shared icon and label", () => {
    render(<LessonOutline modules={modules} />);
    expect(screen.getByRole("img", { name: "Assessment" })).toBeInTheDocument();
  });

  it("numbers only the lessons that are not assessments", () => {
    render(<LessonOutline modules={modules} />);
    // Module 1 holds Intro (1) and an assessment; module 2 restarts at 1.
    expect(screen.getAllByText("1")).toHaveLength(2);
    expect(screen.queryByText("2")).toBeNull();
  });

  it("nests caller content under the lesson it belongs to", () => {
    render(
      <LessonOutline
        modules={modules}
        detailForLesson={id => (id === "l3" ? <p>Blocks of the open lesson</p> : null)}
      />,
    );
    expect(screen.getByText("Blocks of the open lesson")).toBeInTheDocument();
    expect(screen.getAllByText("Blocks of the open lesson")).toHaveLength(1);
  });

  it("drops its own heading when the surrounding panel already has one", () => {
    const { rerender } = render(<LessonOutline modules={modules} />);
    expect(screen.getByRole("heading", { name: "Course outline" })).toBeInTheDocument();
    rerender(<LessonOutline modules={modules} showHeading={false} />);
    expect(screen.queryByRole("heading", { name: "Course outline" })).toBeNull();
  });
});

describe("OutlineRow", () => {
  it("is a plain container when the caller owns the interaction", () => {
    render(
      <ul>
        <li>
          <OutlineRow current ariaCurrent="true" marker={<span>1</span>}>
            <button type="button">Intro</button>
          </OutlineRow>
        </li>
      </ul>,
    );
    const button = screen.getByRole("button", { name: "Intro" });
    const row = button.closest('[class*="rounded-control"]');
    expect(row?.className).toContain("bg-accent");
    // The row itself is not focusable; the authoring row's title is.
    expect(row?.tagName).toBe("DIV");
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("carries the same row classes at every density", () => {
    const { container } = render(
      <div>
        <OutlineRow density="module" marker={null}>
          <span>Module</span>
        </OutlineRow>
        <OutlineRow density="lesson" marker={null}>
          <span>Lesson</span>
        </OutlineRow>
        <OutlineRow density="block" marker={null}>
          <span>Block</span>
        </OutlineRow>
      </div>,
    );
    const rows = [...container.querySelectorAll("div > div")].filter(row =>
      row.className.includes("rounded-control"),
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.className).toContain("px-1");
  });
});

describe("OutlineProgressMarker", () => {
  it("shows done, current and todo with the same sizes the map used", () => {
    const { container } = render(
      <div>
        <OutlineProgressMarker state="done" />
        <OutlineProgressMarker state="current" />
        <OutlineProgressMarker state="todo" />
      </div>,
    );
    expect(container.querySelector(".text-success")).not.toBeNull();
    expect(container.querySelector(".bg-brand")).not.toBeNull();
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });
});

describe("OutlineLessonStateChip", () => {
  it("names each state in words and draws a different icon for each", () => {
    const { container } = render(
      <div>
        <OutlineLessonStateChip state="completed" />
        <OutlineLessonStateChip state="current" />
        <OutlineLessonStateChip state="upcoming" />
      </div>,
    );
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Current lesson")).toBeInTheDocument();
    expect(screen.getByText("Upcoming")).toBeInTheDocument();
    // The word is not the only cue: every state carries its own glyph.
    expect(container.querySelectorAll("svg")).toHaveLength(3);
  });

  it("borrows the soft chip pairs, not bare colour, so text keeps its contrast", () => {
    render(<OutlineLessonStateChip state="upcoming" />);
    const chip = screen.getByText("Upcoming").closest("span");
    expect(chip?.className).toContain("bg-muted");
    expect(chip?.className).toContain("text-muted-foreground");
  });
});

describe("a lesson's state in the outline", () => {
  const stated = [
    {
      id: "m1",
      title: "Module 1",
      lessons: [
        { id: "l1", title: "Done", state: "completed" as const },
        { id: "l2", title: "Here", state: "current" as const },
        { id: "l3", title: "Later", state: "upcoming" as const },
      ],
    },
  ];

  it("shows the state tag beside a lesson and leaves the link named by its title", () => {
    render(<LessonOutline modules={stated} selectedLessonId="l2" hrefForLesson={id => `/l/${id}`} />);

    // The tag is a sibling of the link, so the link's accessible name stays the
    // title: a screen reader hears "Here", then "Current lesson", separately.
    expect(screen.getByRole("link", { name: "Done" })).toHaveAttribute("href", "/l/l1");
    expect(screen.getByRole("link", { name: "Here" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Later" })).toHaveAttribute("href", "/l/l3");
    expect(screen.getByText("Upcoming")).toBeInTheDocument();
  });

  it("shows no state tag when the caller does not supply one", () => {
    render(<LessonOutline modules={modules} />);
    expect(screen.queryByText("Upcoming")).toBeNull();
    expect(screen.queryByText("Completed")).toBeNull();
  });
});

describe("LessonOrdinalChip", () => {
  it("reads the position against the course total", () => {
    render(<LessonOrdinalChip number={2} total={5} />);
    expect(screen.getByText("Lesson 2 of 5")).toBeInTheDocument();
  });

  it("drops the total when the course size is unknown", () => {
    render(<LessonOrdinalChip number={4} total={0} />);
    expect(screen.getByText("Lesson 4")).toBeInTheDocument();
    expect(screen.queryByText(/of/)).toBeNull();
  });
});
