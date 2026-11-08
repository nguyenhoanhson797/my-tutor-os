import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import postcss from "postcss";
import tailwindcss, { type Config } from "tailwindcss";
import { describe, expect, it } from "vitest";

// Scrims use the overlay token through a real colour key (`bg-overlay`), not an arbitrary var.
const requireFromWebRoot = createRequire(path.join(process.cwd(), "package.json"));
const config = requireFromWebRoot("./tailwind.config.js") as Config;

const SCRIM_FILES = [
  "components/ui/ConfirmDialog.tsx",
  "components/common/Modal.tsx",
  "components/settings/SettingsTourOverlay.tsx",
  "features/studio/canvas/BlockCanvas.tsx",
];

describe("overlay colour key", () => {
  it("bg-overlay compiles to the overlay token", async () => {
    const result = await postcss([
      tailwindcss({
        ...config,
        content: [{ raw: '<i class="bg-overlay"></i>', extension: "html" }],
      }),
    ]).process("@tailwind utilities;", { from: undefined });

    expect(result.css).toContain(".bg-overlay");
    expect(result.css).toContain("var(--color-overlay)");
  });

  for (const file of SCRIM_FILES) {
    it(`${file} paints its scrim with bg-overlay`, () => {
      const source = readFileSync(path.resolve(process.cwd(), file), "utf8");
      expect(source).toMatch(/\bbg-overlay\b/);
      expect(source).not.toMatch(/bg-\[var\(--(?:color-)?overlay\)\]/);
    });
  }
});
