import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileShapeVars } from "@/shared/design/source/theme-compile.mjs";
import { themes } from "@/shared/design/source/themes.mjs";
import { filledEdge } from "@/shared/ui/styles";

// Hand-rolled brand controls (task 12e, S-3, S-4): a solid brand fill takes the theme's filled edge
// and filled shadow; a pale selected state takes the filled edge only. MyTutorOS and High contrast
// keep their current shadows, so their filled shadow is their card shadow and their edge is transparent.

const CARD = "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)";

function builtin(id: string) {
  const theme = themes.find(t => t.id === id);
  if (!theme) throw new Error(`no built-in ${id}`);
  return compileShapeVars(theme as never);
}

function tailwindBoxShadow(): Record<string, string> {
  const text = fs.readFileSync(path.join(process.cwd(), "shared/design/generated/tailwind-theme.cjs"), "utf8");
  const json = JSON.parse(text.slice(text.indexOf("module.exports = ") + "module.exports = ".length).replace(/;\s*$/, ""));
  return json.boxShadow;
}

function tailwindColors(): Record<string, unknown> {
  const text = fs.readFileSync(path.join(process.cwd(), "shared/design/generated/tailwind-theme.cjs"), "utf8");
  const json = JSON.parse(text.slice(text.indexOf("module.exports = ") + "module.exports = ".length).replace(/;\s*$/, ""));
  return json.colors;
}

describe("filled edge recipe (task 12e, S-3)", () => {
  it("is an inset 2px ring in the filled-edge colour, not a border (no box size change, no focus clash)", () => {
    expect(filledEdge).toBe("ring-2 ring-inset ring-control-filled");
    expect(filledEdge).not.toMatch(/(^|\s)border/);
    expect(filledEdge).not.toMatch(/focus/);
  });

  it("the Tailwind colour control-filled reads the filled-edge variable with a transparent fallback", () => {
    expect(tailwindColors()["control-filled"]).toBe("var(--color-border-control-filled, transparent)");
  });
});

describe("filled edge and filled shadow per theme (task 12e)", () => {
  it("Pop draws its ink edge and its hard control shadow under a solid fill", () => {
    const vars = builtin("pop");
    expect(vars["--color-border-control-filled"]).toBe("var(--color-ink)");
    expect(vars["--shadow-filled"]).toBe("3px 3px 0 var(--color-ink)");
  });

  it("MyTutorOS and High contrast keep their edge transparent and their card shadow under a solid fill", () => {
    for (const id of ["mytutor", "mytutor-contrast"]) {
      const vars = builtin(id);
      expect(vars["--color-border-control-filled"], id).toBe("initial");
      expect(vars["--shadow-filled"], id).toBe(CARD);
      expect(vars["--shadow-filled"], id).toBe(vars["--shadow-card"]);
    }
  });

  it("Friendly has no filled edge and no filled shadow (its card shadow is none)", () => {
    const vars = builtin("friendly");
    expect(vars["--color-border-control-filled"]).toBe("initial");
    expect(vars["--shadow-filled"]).toBe("0 0 #0000");
  });

  it("no filled shadow is the bare keyword none, and the Tailwind map exposes shadow-filled", () => {
    for (const theme of themes) {
      expect(builtin(theme.id)["--shadow-filled"], theme.id).not.toBe("none");
    }
    expect(tailwindBoxShadow().filled).toBe("var(--shadow-filled)");
  });
});
