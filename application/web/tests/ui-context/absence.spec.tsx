import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCard } from "@/features/market/CourseCard";
import { PathCard } from "@/features/market/PathCard";
import { railFromContext } from "@/features/app-shell/nav";
import type { ListingView } from "@/features/market/types";
import { uiContext } from "./fixtures";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/discover",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// A listing shape as the catalog compiles it: free-only, with commerce absent.
function listing(overrides: Partial<ListingView> = {}): ListingView {
  return {
    id: "listing-1",
    kind: "course",
    title: "Fullstack Web Development",
    description: "Build real products end to end.",
    category: "Web Development",
    language: "English",
    topic: "Web Development",
    level: "beginner",
    duration_minutes: 390,
    cover_url: null,
    rating_avg: 4.8,
    rating_count: 12,
    price: "free",
    module_count: 3,
    lesson_count: 9,
    assessment_count: 3,
    creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
    state: "approved",
    commerce_available: false,
    ...overrides,
  };
}

describe("absence — what the plan refuses to ship", () => {
  it("never shows a price on a course card, even the word Free", () => {
    render(
      <CourseCard
        listing={listing()}
        enrolled={false}
        signedIn={false}
        onEnroll={() => undefined}
      />,
    );
    expect(screen.queryByText("Free")).toBeNull();
    expect(screen.queryByText(/price/i)).toBeNull();
  });

  it("never shows a price on a path card", () => {
    render(<PathCard listing={listing({ kind: "path" })} />);
    expect(screen.queryByText("Free")).toBeNull();
    expect(screen.queryByText(/price/i)).toBeNull();
  });

  it("never renders a Companion row, whatever the agent's availability", () => {
    // The Companion surface is retired (Task 8): the rail has no agent row, and
    // the agent capability alone does not add one.
    for (const agentAvailable of [false, true]) {
      const rail = railFromContext(uiContext({ agentAvailable }), "/learn/today");
      expect(rail.sections.map(section => section.href)).not.toContain("/companion");
      expect(rail.modes.map(mode => mode.href)).not.toContain("/companion");
    }
    expect(uiContext().capabilities.agent.available).toBe(false);
  });

  it("renders exactly the compiled nav rows, nothing invented client-side", () => {
    const rail = railFromContext(uiContext(), "/learn/today");
    // Modes + sections only; the rail never adds a destination of its own.
    // Learn's rail is Today (the mode row), My Courses and Progress (Task 3).
    expect(rail.modes).toHaveLength(3);
    expect(rail.sections).toHaveLength(2);
    for (const row of [...rail.modes, ...rail.sections]) {
      expect(["/learn/today", "/discover", "/create", "/learn/courses", "/learn/progress"]).toContain(row.href);
    }
  });

  it("marks commerce and anonymous preview as unsupported, matching the UI's absence", () => {
    const context = uiContext();
    const unsupported = Object.fromEntries(context.unsupported.map(row => [row.key, row.reason]));
    expect(unsupported["commerce"]).toBe("not_implemented");
    expect(unsupported["anonymous_preview"]).toBe("not_compiled");
    expect(context.capabilities.commerce_available).toBe(false);
  });
});
