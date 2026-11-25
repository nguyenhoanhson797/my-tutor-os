import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { CourseCard } from "@/features/market/CourseCard";
import { PathCard } from "@/features/market/PathCard";
import type { ListingView } from "@/features/market/types";

initI18n("en");

const course: ListingView = {
  id: "l1",
  kind: "course",
  title: "Linear Algebra for Engineers",
  description: "Vectors, matrices and linear maps from first principles.",
  category: "mathematics",
  language: "en",
  topic: "Mathematics",
  level: "intermediate",
  duration_minutes: 540,
  cover_url: null,
  rating_avg: 4.7,
  rating_count: 48,
  price: "free",
  module_count: 6,
  lesson_count: 24,
  assessment_count: 1,
  creator: { id: "creator-1", display_name: "Mira Okafor", avatar_url: null },
  state: "approved",
  commerce_available: false,
};

afterEach(() => cleanup());

function renderCourse(listing: ListingView = course) {
  render(<CourseCard listing={listing} enrolled={false} signedIn={false} onEnroll={vi.fn()} />);
  return screen.getByRole("article");
}

describe("Course card", () => {
  it("clamps the title to two lines and the description to three, at readable sizes", () => {
    const card = renderCourse();
    expect(within(card).getByRole("heading", { level: 2 })).toHaveClass("line-clamp-2", "text-size-lg");
    expect(within(card).getByText(course.description)).toHaveClass("line-clamp-3", "text-size-sm");
  });

  it("shows the level, lesson and module counts and the duration as visible values", () => {
    const card = renderCourse();
    for (const text of ["Intermediate", "24 lessons", "6 modules", "9 h"]) {
      // A visible value sits outside the screen-reader-only label that names it.
      expect(within(card).getByText(text).closest(".sr-only")).toBeNull();
    }
  });

  it("puts the review count in brackets beside the rating", () => {
    const card = renderCourse();
    expect(within(card).getByText("4.7")).toBeInTheDocument();
    expect(within(card).getByText("(48 reviews)")).toBeInTheDocument();
  });

  it("gives the one action the full card width", () => {
    const card = renderCourse();
    expect(within(card).getByRole("link", { name: "Enroll now" })).toHaveClass("w-full");
  });
});

describe("Learning path card", () => {
  it("gives its one action the full card width too", () => {
    render(<PathCard listing={{ ...course, id: "pl1", kind: "path", title: "Data Basics" }} />);
    const card = screen.getByRole("article");
    expect(within(card).getByRole("link", { name: "View path" })).toHaveClass("w-full");
  });
});
