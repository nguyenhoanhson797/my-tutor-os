import { createRequire } from "node:module";
import path from "node:path";
import postcss from "postcss";
import tailwindcss, { type Config } from "tailwindcss";
import { describe, expect, it } from "vitest";

// The colour-mode runtime (lib/theme.ts, components/ThemeScript.tsx) writes <html data-mode="dark">
// and never adds a `dark` class, so `dark:` variants must key off that attribute.
// The web root is the working directory (vitest and the node lane both run there).
const requireFromWebRoot = createRequire(path.join(process.cwd(), "package.json"));
const config = requireFromWebRoot("./tailwind.config.js") as Config;

describe("dark: variants follow the colour-mode attribute", () => {
  it("configures the selector strategy on data-mode", () => {
    expect(config.darkMode).toEqual(["selector", '[data-mode="dark"]']);
  });

  it("compiles dark: utilities against [data-mode=\"dark\"] and not a .dark class", async () => {
    const result = await postcss([
      tailwindcss({
        ...config,
        content: [{ raw: '<i class="dark:hidden dark:invert dark:block"></i>', extension: "html" }],
      }),
    ]).process("@tailwind utilities;", { from: undefined });

    // Tailwind 3.4 compiles the selector strategy to the attribute holder or any descendant.
    expect(result.css).toContain('.dark\\:hidden:where([data-mode="dark"], [data-mode="dark"] *)');
    expect(result.css).toContain('.dark\\:block:where([data-mode="dark"], [data-mode="dark"] *)');
    expect(result.css).toContain('.dark\\:invert:where([data-mode="dark"], [data-mode="dark"] *)');
    expect(result.css).not.toContain(".dark *");
  });
});
