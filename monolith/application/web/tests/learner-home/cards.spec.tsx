import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContinueLearningCard } from "@/features/learner-home/ContinueLearningCard";
import { Greeting } from "@/features/learner-home/Greeting";
import { StreakCard } from "@/features/learner-home/StreakCard";
import type { EnrollmentSummaryView, StreakView } from "@/features/learner-home/types";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

const base: EnrollmentSummaryView = {
  id: "e1",
  release_id: "r1",
  course_id: "c1",
  learner_id: "u1",
  status: "active",
  resume_lesson_id: "l1",
  completed_lesson_ids: [],
  progress_percent: 38,
  current_lesson_id: "l1",
  current_lesson_title: "React Components",
  module_title: "Frontend Engineering",
  percent: 38,
  last_activity_at: "2026-04-28T10:00:00Z",
  counts: { modules: 1, lessons: 1, assessments: 1 },
};

afterEach(cleanup);

describe("continue learning card", () => {
  it("pluralizes single counts and heads the card with the course", () => {
    render(<ContinueLearningCard state={{ status: "ready", data: [base] }} courses={[]} />);

    expect(screen.getByRole("heading", { name: "Your course" })).toBeInTheDocument();
    expect(screen.getByText("Frontend Engineering")).toBeInTheDocument();
    expect(screen.getByText("1 module")).toBeInTheDocument();
    expect(screen.getByText("1 lesson")).toBeInTheDocument();
    expect(screen.getByText("1 assessment")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue lesson" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l1",
    );
  });

  it("keeps each count token on one line so the row cannot wrap mid-token", () => {
    render(<ContinueLearningCard state={{ status: "ready", data: [base] }} courses={[]} />);

    for (const text of ["1 module", "1 lesson", "1 assessment"]) {
      expect(screen.getByText(text)).toHaveClass("whitespace-nowrap");
    }
  });

  it("shows a completed-only enrollment honestly without Continue", () => {
    const completed: EnrollmentSummaryView = {
      ...base,
      status: "completed",
      completed_lesson_ids: ["l1"],
      progress_percent: 100,
      current_lesson_id: null,
      current_lesson_title: "React Components",
      percent: 100,
    };
    render(<ContinueLearningCard state={{ status: "ready", data: [completed] }} courses={[]} />);

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByText("In progress")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Continue lesson" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View completed course" })).toHaveAttribute(
      "href",
      "/learn/courses/e1",
    );
  });
});

describe("streak card copy", () => {
  const week = [{ date: "2026-04-30", active: false }];

  it("does not celebrate a zero-day streak and uses a singular day", () => {
    const state: StreakView = { current_days: 0, longest_days: 0, week };
    render(<StreakCard state={{ status: "ready", data: state }} />);

    expect(screen.getByText("0 days")).toBeInTheDocument();
    expect(screen.getByText("Start your streak today.")).toBeInTheDocument();
    expect(screen.queryByText("Keep it up! You're on a roll.")).not.toBeInTheDocument();
    expect(screen.getByText("Longest streak: 0 days")).toBeInTheDocument();
  });

  it("uses singular day labels for a one-day streak", () => {
    const state: StreakView = { current_days: 1, longest_days: 1, week };
    render(<StreakCard state={{ status: "ready", data: state }} />);

    expect(screen.getByText("1 day")).toBeInTheDocument();
    expect(screen.getByText("Longest streak: 1 day")).toBeInTheDocument();
    expect(screen.getByText("Keep it up! You're on a roll.")).toBeInTheDocument();
  });

  // The failure this pins: the viewport-based sm: row (and self-start width) ran
  // inside the 320px context rail, so the week list was clipped at the edge.
  it("stacks the week under the summary when the card sits in a narrow rail", () => {
    const state: StreakView = { current_days: 2, longest_days: 4, week };
    render(<StreakCard stacked state={{ status: "ready", data: state }} />);

    expect(screen.getByText("Learning streak").closest(".rounded-card")).not.toHaveClass(
      "self-start",
    );
    const weekList = screen.getByRole("list", { name: "This week" });
    expect(weekList.parentElement).toHaveClass("flex-col");
    expect(weekList.parentElement).not.toHaveClass("sm:flex-row");
  });
});

describe("greeting copy", () => {
  it("does not cheer a learner with no activity", () => {
    render(<Greeting name="Alex" currentDays={0} />);

    expect(
      screen.getByText("Ready to start learning? Pick a lesson when you're ready."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Keep going! You're making great progress on your learning journey."),
    ).not.toBeInTheDocument();
  });

  it("cheers a learner with an active streak", () => {
    render(<Greeting name="Alex" currentDays={3} />);

    expect(
      screen.getByText("Keep going! You're making great progress on your learning journey."),
    ).toBeInTheDocument();
  });
});
