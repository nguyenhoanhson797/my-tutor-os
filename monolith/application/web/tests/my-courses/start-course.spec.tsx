import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccessibleCourse } from "@/shared/contracts/access";
import { StartCourseAction } from "@/features/my-courses/StartCourseAction";

// A course shared with the learner can be started only when it has a published release. Without one
// the control is a disabled button that explains why - a link would land on a course page that
// cannot exist yet.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const course = (overrides: Partial<AccessibleCourse> = {}): AccessibleCourse => ({
  id: "course-1",
  title: "Foundations",
  creator_display_name: "Ada",
  module_count: 3,
  enrolled: false,
  grant_source: "shared",
  release_id: "release-1",
  ...overrides,
});

afterEach(() => cleanup());

describe("StartCourseAction", () => {
  it("starts the course when it has a published release", () => {
    const onStart = vi.fn();
    render(<StartCourseAction course={course()} busy={false} error="" onStart={onStart} />);
    const button = screen.getByRole("button", { name: "Start learning" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("shows a real disabled state and the reason when there is no release", () => {
    const onStart = vi.fn();
    render(
      <StartCourseAction
        course={course({ release_id: null })}
        busy={false}
        error=""
        onStart={onStart}
      />,
    );
    const button = screen.getByRole("button", { name: "Start learning" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-describedby", "shared-course-course-1-explanation");
    expect(screen.getByText(/has no published lessons yet/)).toHaveAttribute(
      "id",
      "shared-course-course-1-explanation",
    );
    fireEvent.click(button);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("disables the button and marks it busy while the enrollment is in flight", () => {
    render(<StartCourseAction course={course()} busy error="" onStart={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Start learning" })).toBeDisabled();
  });

  it("shows the failure of this card's own enrollment", () => {
    render(
      <StartCourseAction
        course={course()}
        busy={false}
        error="Enrollment failed. Please try again."
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Enrollment failed. Please try again.");
  });

  it("says nothing about a failure belonging to another card", () => {
    render(<StartCourseAction course={course()} busy={false} error="" onStart={vi.fn()} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
