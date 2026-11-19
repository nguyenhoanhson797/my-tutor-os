import "./setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LessonHero } from "@/features/studio/builder/LessonHero";
import type { OutlineLesson } from "@/features/studio/model";
import { block, lesson, module } from "./helpers";

function outline(
  overrides: {
    objectives?: string[];
    blocks?: number;
    index?: number;
    minutes?: number;
    difficulty?: "beginner" | "intermediate" | "advanced";
  } = {},
): OutlineLesson {
  const blocks = Array.from({ length: overrides.blocks ?? 0 }, (_, i) =>
    block(`b${i}`, "heading", { text: `Heading ${i}`, level: 2 }),
  );
  const draft = {
    ...lesson("l1", "Vectors", 0, blocks),
    objectives: overrides.objectives ?? [],
    ...(overrides.minutes !== undefined ? { estimated_minutes: overrides.minutes } : {}),
    ...(overrides.difficulty ? { difficulty: overrides.difficulty } : {}),
  };
  return {
    lesson: draft,
    module: module("m1", "Module 1", 0, [draft]),
    moduleIndex: 0,
    index: overrides.index ?? 0,
  };
}

describe("LessonHero", () => {
  it("shows the lesson pill, the title and the first objective as the intro", () => {
    render(
      <LessonHero
        lesson={outline({ index: 1, objectives: ["Explain vectors", "Add vectors"] })}
        courseDescription="Course summary"
        lessonTotal={5}
      />,
    );
    expect(screen.getByText("Lesson 2 of 5")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Vectors" })).toBeInTheDocument();
    expect(screen.getByText("Explain vectors")).toBeInTheDocument();
    expect(screen.queryByText("Course summary")).toBeNull();
  });

  it("falls back to the course description when the lesson has no objectives", () => {
    render(<LessonHero lesson={outline()} courseDescription="Course summary" lessonTotal={3} />);
    expect(screen.getByText("Course summary")).toBeInTheDocument();
  });

  it("shows estimated time, difficulty and the objective count the author set", () => {
    render(
      <LessonHero
        lesson={outline({ minutes: 15, difficulty: "beginner", objectives: ["A", "B"] })}
        lessonTotal={3}
      />,
    );
    expect(screen.getByText("15 min")).toBeInTheDocument();
    expect(screen.getByText("Beginner")).toBeInTheDocument();
    expect(screen.getByText("2 objectives")).toBeInTheDocument();
  });

  it("uses the singular for one objective", () => {
    render(<LessonHero lesson={outline({ objectives: ["A"] })} lessonTotal={3} />);
    expect(screen.getByText("1 objective")).toBeInTheDocument();
  });

  it("does not repeat the block count the canvas footer already shows", () => {
    render(<LessonHero lesson={outline({ blocks: 3, objectives: ["A"] })} lessonTotal={3} />);
    expect(screen.queryByText(/\d+ blocks?/)).toBeNull();
  });

  it("shows no meta for an empty lesson with no description", () => {
    render(<LessonHero lesson={outline()} />);
    expect(screen.getByText("Lesson 1")).toBeInTheDocument();
    expect(screen.queryByText(/\d+ min/)).toBeNull();
    expect(screen.queryByText("Beginner")).toBeNull();
    expect(screen.queryByText(/\d+ objectives?/)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("is a purple gradient card with a decorative illustration", () => {
    const { container } = render(<LessonHero lesson={outline()} lessonTotal={3} />);
    expect(container.querySelector("header")?.className).toContain("bg-gradient-brand");
    expect(container.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  });
});
