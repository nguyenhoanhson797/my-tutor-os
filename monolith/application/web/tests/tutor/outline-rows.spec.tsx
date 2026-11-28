import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
// Import the modules, not the `@/shared/ui` barrel: the barrel pulls antd and
// every kit component, which is far more than this spec needs to render a row.
import { LessonOutline } from "@/shared/ui/LessonOutline";
import { OutlineProgressMarker, OutlineRow } from "@/shared/ui/OutlineRow";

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
          <OutlineRow current marker={<span>1</span>}>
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
