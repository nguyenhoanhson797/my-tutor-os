import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CourseCard } from "@/features/market/CourseCard";
import { PathCard } from "@/features/market/PathCard";
import { navFromContext } from "@/features/app-shell/nav";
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
    // The Companion surface is retired (Task 8): the nav has no agent row, and
    // the agent capability alone does not add one.
    for (const agentAvailable of [false, true]) {
      const nav = navFromContext(uiContext({ agentAvailable }), "/learn/today");
      const hrefs = [...nav.tabs, ...nav.learn, ...nav.teaching].map(link => link.href);
      expect(hrefs).not.toContain("/companion");
    }
    expect(uiContext().capabilities.agent.available).toBe(false);
  });

  it("renders exactly the compiled nav rows, nothing invented client-side", () => {
    const nav = navFromContext(uiContext(), "/learn/today");
    // Tabs, Learn sections and the Teaching group only; the nav never adds a
    // destination of its own.
    expect(nav.tabs).toHaveLength(2);
    expect(nav.learn).toHaveLength(4);
    expect(nav.teaching).toHaveLength(2);
    for (const row of [...nav.tabs, ...nav.learn, ...nav.teaching]) {
      expect([
        "/learn/today",
        "/discover",
        "/create",
        "/create/paths",
        "/learn/courses",
        "/learn/paths",
        "/learn/progress",
      ]).toContain(row.href);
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
