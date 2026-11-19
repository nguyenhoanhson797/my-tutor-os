import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The /studio/[courseId]/[tab] route is a Server Component. Next serves every
// export of a "use client" module to the server as a client-reference proxy,
// so importing STUDIO_TABS from product-shell/StudioShell.tsx made
// `STUDIO_TABS.find(...)` throw "is not a function" and crashed every tab
// page. The tab list must come from a plain module with no "use client"
// directive; these tests pin that contract and the route's behavior.

const webRoot = path.resolve(__dirname, "../..");
const PAGE_PATH = "app/(create)/create/courses/[courseId]/[tab]/page.tsx";

function source(relativePath: string): string {
  // Alias specifiers arrive without an extension; a same-named directory may
  // sit next to the module file (features/studio/tabs.ts vs tabs/), so try the
  // module extensions before the bare path.
  const base = path.join(webRoot, relativePath);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, base]) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error(`Module source not found for ${relativePath}`);
}

function hasUseClientDirective(sourceText: string): boolean {
  // A "use client" directive counts only when it leads the file (comments and
  // whitespace may precede it).
  return /^(\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/.test(sourceText);
}

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/features/studio/tabs/StudioTabView", () => ({
  StudioTabView: ({ tab }: { tab: string }) => <p data-testid="studio-tab-view">{tab}</p>,
}));

import { STUDIO_TABS, type StudioTab } from "@/features/studio/tabs";
import StudioTabPage from "../../app/(create)/create/courses/[courseId]/[tab]/page";

describe("studio tab route server dependencies", () => {
  it("imports STUDIO_TABS from a module without the use client directive", () => {
    const pageSource = source(PAGE_PATH);
    const specifier = /import\s*\{[^}]*\bSTUDIO_TABS\b[^}]*\}\s*from\s*"([^"]+)"/.exec(pageSource)?.[1];
    expect(specifier).toBeDefined();
    expect(specifier).toMatch(/^@\//);
    const moduleSource = source(specifier!.slice(2));
    expect(hasUseClientDirective(moduleSource)).toBe(false);
  });

  it("keeps STUDIO_TABS a real array the server can call .find on", () => {
    expect(Array.isArray(STUDIO_TABS)).toBe(true);
    expect(STUDIO_TABS.map(tab => tab.key as StudioTab)).toEqual([
      "course",
      "builder",
      "settings",
      "preview",
    ]);
  });

  it("renders the matched tab and 404s an unknown tab", async () => {
    render(await StudioTabPage({ params: Promise.resolve({ courseId: "c1", tab: "builder" }) }));
    expect(screen.getByTestId("studio-tab-view")).toHaveTextContent("builder");

    await expect(
      StudioTabPage({ params: Promise.resolve({ courseId: "c1", tab: "not-a-tab" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
