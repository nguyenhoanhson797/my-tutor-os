import "./setup";
import { App } from "antd";
import { render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioCourseShell } from "@/features/studio/StudioCourseShell";
import { BuilderTab } from "@/features/studio/tabs/BuilderTab";
import { contentOf, lesson, module } from "./helpers";
import { canvasSettled, stubViewport, warmBuilderChunks } from "./lazy-canvas";

/**
 * The builder tab's own bar controls — the lesson picker and the panel/focus
 * buttons — are fetched with the builder instead of riding in the frame every
 * studio tab mounts (item 474 PR-B). This spec pins that they still arrive on
 * the builder surface and nowhere else, and that a non-builder tab keeps the
 * same bar without them.
 */

const api = vi.hoisted(() => vi.fn());
let pathname = "/create/courses/course/builder";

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
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const COURSE = "course";

function draft() {
  return {
    id: COURSE,
    tenant_id: "tenant",
    title: "Course title",
    description: "",
    revision: 4,
    modules: contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [
          { id: "b1", type: "heading", schemaVersion: 1, visibility: "learner", data: { text: "A heading", level: 2 } },
        ]),
      ]),
    ]).modules,
  };
}

beforeAll(async () => {
  // The builder tab, its workspace and the bar controls are next/dynamic
  // chunks; warm them outside the per-test timeout (item 474 PR-B).
  await warmBuilderChunks();
}, 120_000);

beforeEach(() => {
  stubViewport();
  pathname = "/create/courses/course/builder";
  api.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path === `/courses/${COURSE}`) return draft();
    if (path === `/agent/courses/${COURSE}/build`) return { build: null };
    if (path === "/agent/status") return { available: false, reason: "off", message: "Off" };
    if (path.startsWith(`/courses/${COURSE}/proposals`)) return { items: [] };
    return null;
  });
});

describe("the builder's bar controls", () => {
  it("arrive on the builder tab once its chunk loads", async () => {
    render(
      <App>
        <StudioCourseShell courseId={COURSE}>
          <BuilderTab />
        </StudioCourseShell>
      </App>,
    );
    await canvasSettled();
    const bar = screen.getAllByRole("banner")[0];
    // The lesson picker replaces the crumb trail on the builder.
    expect(await screen.findByRole("combobox", { name: "Lesson" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Focus mode" })).toBeInTheDocument();
    expect(bar).toBeInTheDocument();
  });

  it("stay off a non-builder tab's bar", async () => {
    pathname = "/create/courses/course/course";
    render(
      <App>
        <StudioCourseShell courseId={COURSE}>
          <p>course body</p>
        </StudioCourseShell>
      </App>,
    );
    expect(await screen.findByText("course body")).toBeInTheDocument();
    expect(await screen.findByRole("navigation", { name: "Course sections" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Lesson" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Focus mode" })).toBeNull();
    // The tab still names the course in the bar's crumb.
    expect(screen.getByRole("link", { name: "Course title" })).toBeInTheDocument();
  });
});
