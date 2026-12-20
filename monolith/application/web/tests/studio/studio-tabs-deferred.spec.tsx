import "./setup";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { contentOf, lesson, module, renderWorkspace } from "./helpers";

/**
 * The builder is a chunk of its own now (item 474 PR-B), so the non-builder
 * surfaces must still paint exactly what they painted when every studio tab
 * shared one import graph: the Course details card, the Settings sections and
 * the learner preview, with the Markdown path the preview always used.
 */

const requested: string[] = [];

vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({
    context: { capabilities: { publish: true, agent: { available: false } } },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/course/course",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const course = {
  id: "course",
  tenant_id: "tenant",
  title: "Course title",
  description: "A short description",
  revision: 3,
  modules: [],
  topic: "",
  level: "beginner",
  language: "en",
  visibility: "private",
  objectives: [],
  prerequisites: [],
};

const previewBlock = {
  id: "p1",
  type: "rich_text",
  schemaVersion: 1,
  visibility: "learner",
  data: { markdown: "First lesson body" },
};

function answer(pathname: string): unknown {
  requested.push(pathname);
  if (pathname === "/courses/course") return course;
  if (pathname === "/courses/course/preview") {
    return {
      ...course,
      modules: [
        {
          id: "m1",
          title: "Module 1",
          position: 0,
          lessons: [{ id: "l1", title: "Lesson 1", position: 0, blocks: [previewBlock] }],
        },
      ],
    };
  }
  if (pathname.startsWith("/courses/course/releases")) return { items: [], next_cursor: null };
  if (pathname.startsWith("/courses/course/grants")) return { items: [], next_cursor: null };
  if (pathname.startsWith("/catalog/my-listings")) return { items: [], next_cursor: null };
  if (pathname.startsWith("/assets")) return { items: [], next_cursor: null };
  return null;
}

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: vi.fn(async (pathname: string) => answer(pathname)),
}));

const content = contentOf([module("m1", "Module 1", 0, [lesson("l1", "Lesson 1", 0)])]);

describe("the tabs that do not run the builder", () => {
  it("paints the Course details card", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="course" />, { content });
    expect(await screen.findByRole("heading", { name: "Course details" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Course title" })).toHaveValue("Course title");
  });

  it("paints the Settings sections", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="settings" />, { content });
    expect(await screen.findByText("Release history")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Visibility" })).toBeInTheDocument();
  });

  it("paints the learner preview through the Markdown path, not BlockNote", async () => {
    requested.length = 0;
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="preview" />, { content });
    expect(await screen.findByText("First lesson body")).toBeInTheDocument();
    expect(requested).toContain("/courses/course/preview");
    // The preview renders the learner view of a block; there is no editor here.
    expect(screen.queryByLabelText("Rich text editor")).toBeNull();
  });

  it("keeps the tab switch's unknown-tab sentence", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab={"nope" as never} />, { content });
    expect(screen.getByText("This tab is not available.")).toBeInTheDocument();
  });
});
