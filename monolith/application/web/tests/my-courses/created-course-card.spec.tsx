import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreatedCourseCard } from "@/features/my-courses/CreatedCourseCard";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

// The card carries exactly one action for its state — Edit while it is a draft;
// Start learning, Resume or Review once it has a published release — and the
// card itself opens that same destination. Deletion lives only in the studio
// editor's settings, so no state offers it here.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? "")),
    i18n: { language: "en" },
  }),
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
  const view = render(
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
  return { onStart, container: view.container };
};

afterEach(() => cleanup());

describe("CreatedCourseCard", () => {
  it("a draft card offers Edit only and opens the editor from the card", () => {
    const { onStart } = renderCard({ item: authored({ latestRelease: null }) });
    expect(screen.getByRole("link", { name: /^Edit/ })).toHaveAttribute(
      "href",
      "/create/courses/course-1/builder",
    );
    expect(screen.queryByRole("button", { name: "Start learning" })).not.toBeInTheDocument();
    expect(screen.queryByText("Publish this course to start learning it.")).not.toBeInTheDocument();
    // The card itself is the target: it opens the same editor.
    expect(screen.getByRole("link", { name: "Open Foundations" })).toHaveAttribute(
      "href",
      "/create/courses/course-1/builder",
    );
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("a published card offers Start learning only, and the card starts it", () => {
    const { onStart } = renderCard();
    const button = screen.getByRole("button", { name: "Start learning" });
    expect(button).toBeEnabled();
    expect(screen.queryByRole("link", { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.getByText("Published")).toBeInTheDocument();
    // No published destination exists before the creator enrolls, so the card
    // target starts the course exactly like the button.
    const target = screen.getByRole("button", { name: "Open Foundations" });
    fireEvent.click(target);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("an enrolled card offers Resume and opens it from the card", () => {
    renderCard({ enrollment: { href: "/learn/courses/enr-1/lessons/lesson-2", completed: false } });
    expect(screen.queryByRole("button", { name: "Start learning" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Resume" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1/lessons/lesson-2",
    );
    expect(screen.getByRole("link", { name: "Open Foundations" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1/lessons/lesson-2",
    );
  });

  it("says Review course for a completed enrollment, on the action and on the card", () => {
    renderCard({ enrollment: { href: "/learn/courses/enr-1", completed: true } });
    expect(screen.getByRole("link", { name: "Review course" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1",
    );
    expect(screen.getByRole("link", { name: "Open Foundations" })).toHaveAttribute(
      "href",
      "/learn/courses/enr-1",
    );
  });

  it("is busy and not clickable while its own enrollment is in flight", () => {
    renderCard({ busy: true });
    expect(screen.getByRole("button", { name: "Start learning" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open Foundations" })).toBeDisabled();
  });

  it("shows the failure of this card's own enrollment", () => {
    renderCard({ error: "Enrollment failed. Please try again." });
    expect(screen.getByRole("alert")).toHaveTextContent("Enrollment failed. Please try again.");
  });

  it("hovers and focuses from tokens only, with the lift honouring reduced motion", () => {
    const { container } = renderCard();
    const card = container.querySelector(".ant-card");
    expect(card?.className).toContain("hover:border-border-strong");
    expect(card?.className).toContain("hover:shadow-raised");
    expect(card?.className).toContain("hover:-translate-y-[var(--control-lift)]");
    expect(card?.className).toContain("motion-reduce:hover:translate-y-0");
    // The stretched target keeps the visible focus ring for keyboard users.
    expect(screen.getByRole("button", { name: "Open Foundations" }).className).toContain(
      "focus-visible:outline",
    );
  });
});
