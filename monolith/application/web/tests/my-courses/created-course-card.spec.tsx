import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreatedCourseCard } from "@/features/my-courses/CreatedCourseCard";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

// A course the user authored can be started by its creator once it has a published release. Without
// one the button is disabled and says why. Once the creator is enrolled, the card offers to resume.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const authored = (overrides: Partial<AuthoredCourse> = {}): AuthoredCourse => ({
  course: {
    id: "course-1",
    title: "Foundations",
    description: "",
    modules: [],
  } as unknown as AuthoredCourse["course"],
  latestRelease: {
    id: "release-1",
    course_id: "course-1",
    release_number: 1,
    content_hash: "hash",
    published_at: "2026-01-01T00:00:00Z",
  },
  listing: null,
  ...overrides,
});

const renderCard = (props: Partial<Parameters<typeof CreatedCourseCard>[0]> = {}) => {
  const onStart = vi.fn();
  render(
    <CreatedCourseCard
      item={authored()}
      editHref="/create/courses/course-1/builder"
      enrollment={null}
      busy={false}
      error=""
      onStart={onStart}
      {...props}
    />,
  );
  return { onStart };
};

afterEach(() => cleanup());

describe("CreatedCourseCard", () => {
  it("starts a published course the creator has not enrolled in yet", () => {
    const { onStart } = renderCard();
    const button = screen.getByRole("button", { name: "Start learning" });
    expect(button).toBeEnabled();
    expect(screen.getByText("Published")).toBeInTheDocument();
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("keeps Edit next to the start action", () => {
    renderCard();
    expect(screen.getByRole("link", { name: /^Edit/ })).toHaveAttribute(
      "href",
      "/create/courses/course-1/builder",
    );
  });

  it("disables start for an unpublished course and explains why", () => {
    const onStart = vi.fn();
    renderCard({ item: authored({ latestRelease: null }), onStart });
    const button = screen.getByRole("button", { name: "Start learning" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-describedby", "created-course-course-1-explanation");
    expect(screen.getByText("Publish this course to start learning it.")).toHaveAttribute(
      "id",
      "created-course-course-1-explanation",
    );
    expect(screen.getByText("Draft")).toBeInTheDocument();
    fireEvent.click(button);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("offers to resume instead of starting once the creator is enrolled", () => {
    renderCard({ enrollment: { href: "/learn/courses/enr-1/lessons/lesson-2", completed: false } });
    expect(screen.queryByRole("button", { name: "Start learning" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Resume" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1/lessons/lesson-2",
    );
  });

  it("says Review course for a completed enrollment", () => {
    renderCard({ enrollment: { href: "/learn/courses/enr-1", completed: true } });
    expect(screen.getByRole("link", { name: "Review course" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1",
    );
  });

  it("is busy and not clickable while its own enrollment is in flight", () => {
    renderCard({ busy: true });
    expect(screen.getByRole("button", { name: "Start learning" })).toBeDisabled();
  });

  it("shows the failure of this card's own enrollment", () => {
    renderCard({ error: "Enrollment failed. Please try again." });
    expect(screen.getByRole("alert")).toHaveTextContent("Enrollment failed. Please try again.");
  });
});
