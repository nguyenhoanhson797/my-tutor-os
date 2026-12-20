import "./setup";
import fs from "node:fs";
import path from "node:path";
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contentOf, lesson, module, renderWorkspace } from "./helpers";
import { stubViewport } from "./lazy-canvas";

/**
 * Item 474 PR-B: the builder is the only studio surface that runs BlockNote and
 * dnd-kit, so it loads on its own tab and nowhere else. This spec pins both
 * halves of that:
 *
 *   1. The source graph: Course, Settings, Preview and the frame every studio
 *      tab mounts reach no builder module statically, while the Builder tab
 *      still reaches BlockNote and dnd-kit once its own chunk resolves.
 *   2. The runtime: rendering a non-builder tab evaluates no builder module.
 *
 * The two other specs that share this environment (`server-tabs-module`,
 * `studio-one-bar`) stub `@/features/studio/tabs/StudioTabView` and the studio
 * frame; this one is the only spec that mounts the real tab switch, which is
 * also why the runtime half can see what each surface pulled in.
 */

const webRoot = path.resolve(__dirname, "../..");
const STUDIO = path.join(webRoot, "features/studio");
const ALIAS_EXTS = [".ts", ".tsx", ".js", ".mjs"];

function resolveModule(fromFile: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? path.join(webRoot, spec.slice(2))
    : spec.startsWith(".")
      ? path.resolve(path.dirname(fromFile), spec)
      : null;
  if (!base) return null;
  for (const ext of ALIAS_EXTS) {
    const candidate = `${base}${ext}`;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  for (const ext of ALIAS_EXTS) {
    const candidate = path.join(base, `index${ext}`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

interface Edge {
  spec: string;
  dynamic: boolean;
}

/**
 * Every specifier a module imports or re-exports; `dynamic` marks `import(...)`.
 * Type-only forms (`import type`, `export type`) are erased at build time, so
 * they put nothing in a bundle and are skipped.
 */
function importsOf(file: string): Edge[] {
  const source = fs.readFileSync(file, "utf8");
  const found: Edge[] = [];
  const patterns: [RegExp, boolean][] = [
    [/(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']/g, false],
    [/(?:^|\n)\s*import\s+["']([^"']+)["']/g, false],
    [/import\s*\(\s*["']([^"']+)["']\s*\)/g, true],
  ];
  for (const [pattern, dynamic] of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) found.push({ spec: match[1], dynamic });
  }
  return found;
}

const HEAVY = /^@(?:blocknote|dnd-kit)\//;

/**
 * The modules reachable from `entry`; dynamic `import()` edges are followed only
 * when `followDynamic` is set. A package import of BlockNote or dnd-kit is
 * reported against the file that names it.
 */
function graph(entry: string, followDynamic = false): { modules: Set<string>; heavy: string[] } {
  const modules = new Set<string>();
  const heavy = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (modules.has(file)) continue;
    modules.add(file);
    for (const { spec, dynamic } of importsOf(file)) {
      if (HEAVY.test(spec)) {
        heavy.add(`${path.relative(webRoot, file).replace(/\\/g, "/")} -> ${spec}`);
        continue;
      }
      if (dynamic && !followDynamic) continue;
      const resolved = resolveModule(file, spec);
      if (resolved) stack.push(resolved);
    }
  }
  return { modules, heavy: [...heavy] };
}

const studio = (relative: string) => path.join(STUDIO, relative);
const names = (modules: Set<string>) =>
  [...modules].map(file => path.relative(STUDIO, file).replace(/\\/g, "/"));

describe("the studio's source graph", () => {
  // `StudioTabView` with its dynamic() edges cut is exactly what a non-builder
  // tab's first render can reach; the frame page wraps every studio tab.
  it.each([
    "tabs/CourseTab.tsx",
    "tabs/SettingsTab.tsx",
    "tabs/PreviewTab.tsx",
    "tabs/StudioTabView.tsx",
    "StudioCourseShell.tsx",
  ])("%s never reaches BlockNote or dnd-kit statically", entryRelative => {
    const { modules, heavy } = graph(studio(entryRelative));
    expect(modules.size).toBeGreaterThan(1);
    expect(heavy).toEqual([]);
  });

  it("keeps every builder module out of the frame every studio tab mounts", () => {
    const reached = names(graph(studio("StudioCourseShell.tsx")).modules);
    for (const forbidden of [
      "canvas/CanvasDnd.tsx",
      "canvas/CanvasBlock.tsx",
      "canvas/DropZone.tsx",
      "builder/BlockLibrary.tsx",
      "builder/InspectorPanel.tsx",
      "builder/BuilderWorkspace.tsx",
      "outline/OutlineTree.tsx",
      "outline/OutlineRows.tsx",
      "editors/RichTextEditor.tsx",
      "editors/richText.ts",
      "editors/BlockEditor.tsx",
      "toolbar/FloatingFormatBar.tsx",
    ]) {
      expect(reached).not.toContain(forbidden);
    }
  });

  it("still reaches BlockNote and dnd-kit once the builder tab's own chunk loads", () => {
    const { modules, heavy } = graph(studio("tabs/BuilderTab.tsx"), true);
    expect(names(modules)).toContain("builder/BuilderWorkspace.tsx");
    expect(heavy.some(item => item.includes("@blocknote/"))).toBe(true);
    expect(heavy.some(item => item.includes("@dnd-kit/"))).toBe(true);
  });

  it("keeps the canvas module free of dnd-kit; the drag context is its own module", () => {
    // BlockCanvas.tsx exports paletteDropOp, resolveBlockDrag and the canvas
    // facade the studio specs import. Locally it must stay free of dnd-kit: the
    // drag context is only reached through the dynamic import in the facade.
    const canvas = graph(studio("canvas/BlockCanvas.tsx"));
    expect(canvas.heavy).toEqual([]);
    expect(names(canvas.modules)).not.toContain("canvas/CanvasDnd.tsx");
    // The builder workspace is already inside the deferred builder chunk, so it
    // imports CanvasDnd directly and paints the canvas in the same pass.
    expect(graph(studio("canvas/CanvasDnd.tsx"), true).heavy.some(item => item.includes("@dnd-kit/core"))).toBe(true);
  });
});

const loaded: string[] = [];
const requested: string[] = [];
const content = contentOf([module("m1", "Module 1", 0, [lesson("l1", "Lesson 1", 0)])]);

// These factories run only when a module is evaluated, so a tab that pulled a
// builder module in records it here.
vi.mock("@/features/studio/canvas/CanvasDnd", () => {
  loaded.push("canvas-dnd");
  return { CanvasDnd: () => null };
});
vi.mock("@/features/studio/builder/BlockLibrary", () => {
  loaded.push("block-library");
  return { BlockLibrary: () => null };
});
vi.mock("@/features/studio/builder/InspectorPanel", () => {
  loaded.push("inspector");
  return { InspectorPanel: () => null };
});
vi.mock("@/features/studio/outline/OutlineTree", () => {
  loaded.push("outline");
  return { OutlineTree: () => null };
});
vi.mock("@/features/studio/editors/RichTextEditor", () => {
  loaded.push("rich-text-editor");
  return { RichTextEditor: () => null };
});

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

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: vi.fn(async (pathname: string) => {
    requested.push(pathname);
    if (pathname === "/courses/course/preview") {
      return {
        id: "course",
        tenant_id: "tenant",
        title: "Course title",
        description: "",
        revision: 3,
        modules: [
          {
            id: "m1",
            title: "Module 1",
            position: 0,
            lessons: [
              {
                id: "l1",
                title: "Lesson 1",
                position: 0,
                blocks: [
                  {
                    id: "p1",
                    type: "rich_text",
                    schemaVersion: 1,
                    visibility: "learner",
                    data: { markdown: "First lesson body" },
                  },
                ],
              },
            ],
          },
        ],
      };
    }
    if (pathname.startsWith("/courses/course/releases")) return { items: [], next_cursor: null };
    if (pathname.startsWith("/courses/course/grants")) return { items: [], next_cursor: null };
    if (pathname.startsWith("/catalog/my-listings")) return { items: [], next_cursor: null };
    if (pathname.startsWith("/assets")) return { items: [], next_cursor: null };
    return null;
  }),
}));

describe("what a non-builder tab evaluates", () => {
  beforeEach(() => {
    loaded.length = 0;
    requested.length = 0;
    stubViewport();
  });

  afterEach(() => {
    expect(loaded).toEqual([]);
  });

  it("loads no builder module for the Course tab", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="course" />, { content });
    expect(await screen.findByRole("heading", { name: "Course details" })).toBeInTheDocument();
  });

  it("loads no builder module for the Settings tab", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="settings" />, { content });
    expect(await screen.findByText("Release history")).toBeInTheDocument();
  });

  it("loads no builder module for the Preview tab", async () => {
    const { StudioTabView } = await import("@/features/studio/tabs/StudioTabView");
    renderWorkspace(<StudioTabView tab="preview" />, { content });
    expect(await screen.findByText("First lesson body")).toBeInTheDocument();
    await waitFor(() =>
      expect(requested.some(request => request === "/courses/course/preview")).toBe(true),
    );
  });
});
