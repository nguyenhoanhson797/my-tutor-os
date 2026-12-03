import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The drawer's geometry, read from the token source rather than from the
 * components, so the numbers the memo pins (720 px drawer, 320 px detail, `lg`
 * as the two-pane breakpoint) cannot drift from the mocks silently:
 * `docs/evidence/agent-activity/mock-1440.html` draws a 720 px right-hand panel
 * with a 320 px detail column and collapses the second pane below `lg`.
 */

const root = process.cwd();
const primitives = fs.readFileSync(
  path.resolve(root, "shared/design/source/primitives.mjs"),
  "utf8",
);

function dimension(name: string): string | null {
  const match = new RegExp(`\\b${name}:\\s*"([^"]+)"`).exec(primitives);
  return match?.[1] ?? null;
}

describe("drawer geometry", () => {
  it("the drawer is 720 px on a wide screen, never wider than the viewport", () => {
    expect(dimension("activityDrawer")).toBe("min(720px, 100vw)");
  });

  it("the detail column is 320 px, the mock's second pane", () => {
    expect(dimension("activityDetail")).toBe("320px");
  });

  it("both are generated into the scale, so the components use named utilities", () => {
    const tailwind = fs.readFileSync(
      path.resolve(root, "shared/design/generated/tailwind-theme.cjs"),
      "utf8",
    );
    expect(tailwind).toContain('"activity-drawer": "var(--dimension-activity-drawer)"');
    expect(tailwind).toContain('"activity-detail": "var(--dimension-activity-detail)"');
  });

  it("the render window is the memo's 150 rows", async () => {
    const { WINDOW_SIZE, WINDOW_STEP } = await import("@/shared/agent-activity/window");
    expect(WINDOW_SIZE).toBe(150);
    expect(WINDOW_STEP).toBe(150);
  });
});
