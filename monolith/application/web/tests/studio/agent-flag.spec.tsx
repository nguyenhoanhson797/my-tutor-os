import "../studio/setup";
import { App } from "antd";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BuilderTab } from "@/features/studio/tabs/BuilderTab";
import { StudioProvider } from "@/features/studio/StudioContext";
import { BuilderLayoutProvider } from "@/features/studio/layout/BuilderLayout";
import { makeDraft } from "../studio/helpers";
import { contentOf, lesson, module } from "../studio/helpers";
import { canvasSettled, warmBuilderChunks } from "./lazy-canvas";

const api = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));
vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({
    context: { capabilities: { publish: true, agent: { available: true } } },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/course/builder",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search.params,
}));

const COURSE = "course";
const LESSON = "l1";

function content() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson(LESSON, "Angles", 0, [
        {
          id: "b1",
          type: "heading",
          schemaVersion: 1,
          data: { text: "Angles", level: 2 },
          visibility: "learner",
        },
      ]),
    ]),
  ]);
}

/** The inspector is a column only from 1440px; the stub reports a wide window. */
function stubWideViewport() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

function mountBuilder() {
  const draft = makeDraft(content());
  return render(
    <App>
      <BuilderLayoutProvider userId="u1" active>
        <StudioProvider
          courseId={COURSE}
          draft={draft}
          lessonId={LESSON}
          blockId={null}
          selectLesson={vi.fn()}
          selectBlock={vi.fn()}
          reload={vi.fn()}
          sync={vi.fn().mockResolvedValue(undefined)}
        >
          <BuilderTab />
        </StudioProvider>
      </BuilderLayoutProvider>
    </App>,
  );
}

beforeAll(async () => {
  // The builder tab, its workspace and the bar controls are next/dynamic
  // chunks; warm them outside the per-test timeout (item 474 PR-B).
  await warmBuilderChunks();
}, 120_000);

beforeEach(() => {
  stubWideViewport();
  api.mockReset();
  search.params = new URLSearchParams();
  api.mockImplementation(async (path: string) => {
    if (path === "/agent/status") {
      return { available: true, reason: null, message: "AI assistance is available.", model: "m" };
    }
    if (path === `/courses/${COURSE}/proposals?status=pending`) return { items: [] };
    if (path === `/agent/courses/${COURSE}/build`) return { build: null };
    throw new Error(`Unexpected request: ${path}`);
  });
});

describe("the builder's agent flag", () => {
  it("opens the inspector on AI Assist from ?agent=1", async () => {
    search.params = new URLSearchParams("agent=1");
    mountBuilder();
    await canvasSettled();
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    const assist = await within(inspector).findByRole("tab", { name: "AI Assist" });
    await waitFor(() => expect(assist).toHaveAttribute("aria-selected", "true"));
    expect(within(inspector).getByRole("heading", { name: "AI Assist" })).toBeInTheDocument();
  });

  it("opens on Settings without the flag", async () => {
    mountBuilder();
    await canvasSettled();
    const inspector = await screen.findByRole("complementary", { name: "Inspector" });
    await waitFor(() =>
      expect(within(inspector).getByRole("tab", { name: "AI Assist" })).toHaveAttribute(
        "aria-selected",
        "false",
      ),
    );
    expect(within(inspector).getByRole("heading", { name: "Lesson settings" })).toBeInTheDocument();
  });

  it("no longer renders the placeholder sentence the flag used to show", async () => {
    search.params = new URLSearchParams("agent=1");
    mountBuilder();
    await canvasSettled();
    await screen.findByRole("complementary", { name: "Inspector" });
    expect(
      screen.queryByText(/The agent panel arrives with the AI builder/),
    ).toBeNull();
  });
});
