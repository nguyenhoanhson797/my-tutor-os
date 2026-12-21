import "./setup";
import { App } from "antd";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioCourseShell } from "@/features/studio/StudioCourseShell";
import { PreviewTab } from "@/features/studio/tabs/PreviewTab";
import { block, contentOf, lesson, module } from "./helpers";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({
    context: { capabilities: { publish: true, agent: { available: false } } },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/course/preview",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const COURSE = "course";

function draftContent() {
  return {
    id: COURSE,
    tenant_id: "tenant",
    revision: 4,
    ...contentOf([
      module("m1", "Getting started", 0, [
        lesson("l1", "First steps", 0, [block("b1", "rich_text", { markdown: "First body" })]),
      ]),
    ]),
  };
}

function previewContent() {
  return {
    id: COURSE,
    tenant_id: "tenant",
    title: "Course title",
    description: "A course that maps Create React App onto Next.js.",
    revision: 4,
    modules: [
      {
        id: "m1",
        title: "Getting started",
        position: 0,
        lessons: [
          {
            id: "l1",
            title: "First steps",
            position: 0,
            blocks: [
              {
                id: "b1",
                type: "rich_text",
                schemaVersion: 1,
                visibility: "learner",
                data: { markdown: "First body" },
              },
            ],
          },
        ],
      },
    ],
  };
}

beforeEach(() => {
  api.mockReset();
  api.mockImplementation((path: string) => {
    if (path === "/courses/course") return Promise.resolve(draftContent());
    if (path === "/courses/course/preview") return Promise.resolve(previewContent());
    if (path.startsWith("/assets?")) return Promise.resolve({ items: [], next_cursor: null });
    return Promise.resolve(null);
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
});

/** The shared lesson frame reads its breakpoints from matchMedia; jsdom has none. */
function stubViewport(wide: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: wide ? query.includes("1024") || query.includes("1440") : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

function renderShell() {
  return render(
    <App>
      <StudioCourseShell courseId={COURSE}>
        <PreviewTab />
      </StudioCourseShell>
    </App>,
  );
}

describe("the preview inside the studio shell", () => {
  // The failure this pins: on a phone the bar squeezed course, module and
  // lesson into three fragments of a few characters each, so none of them
  // named what was on screen.
  it("names the lesson in the one studio bar instead of a truncated crumb trail", async () => {
    stubViewport(true);
    renderShell();

    const breadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(await within(breadcrumb).findByText("First steps")).toBeInTheDocument();
    expect(within(breadcrumb).queryByText("Getting started")).toBeNull();
    // The preview surface adds no title row of its own under that bar.
    expect(screen.queryByRole("heading", { name: "Course title" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Show details" }),
    ).toBeInTheDocument();
    // The preview column outlines the module and its lessons, and marks the
    // lesson being read as the current one.
    const outline = await screen.findByRole("navigation", { name: "Course outline" });
    expect(within(outline).getByText("Getting started")).toBeInTheDocument();
    expect(within(outline).getByText("First steps")).toBeInTheDocument();
    expect(within(outline).getByRole("button", { name: "First steps" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });
});
