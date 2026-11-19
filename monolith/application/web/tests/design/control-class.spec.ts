import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buttonClass, fieldClass, iconButtonClass } from "@/shared/ui/control-class";

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("buttonClass, fieldClass and iconButtonClass", () => {
  it("size a button from the theme's control heights, never a fixed height", () => {
    expect(buttonClass({ size: "sm" })).toContain("h-control-sm");
    expect(buttonClass()).toContain("h-control ");
    expect(buttonClass({ size: "lg" })).toContain("h-control-lg");
    for (const size of ["sm", "md", "lg"] as const) expect(buttonClass({ size })).not.toMatch(/(^|\s)h-(8|9|10|11)(\s|$)/);
  });

  it("gives every button the theme's control chrome, and a solid fill its filled edge", () => {
    expect(buttonClass()).toContain("mt-btn");
    for (const variant of ["primary", "success", "start", "danger"] as const) {
      expect(buttonClass({ variant }), variant).toContain("border-control-filled");
    }
    expect(buttonClass({ variant: "secondary" })).not.toContain("border-control-filled");
  });

  it("pairs each solid fill with the foreground role of that fill", () => {
    expect(buttonClass({ variant: "success" })).toContain("text-[color:var(--color-success-foreground)]");
    expect(buttonClass({ variant: "success" })).not.toContain("text-success-foreground");
    expect(buttonClass({ variant: "primary" })).toContain("text-primary-foreground");
    expect(buttonClass({ variant: "ink" })).toContain("text-ink-foreground");
    expect(buttonClass({ variant: "danger" })).toContain("text-destructive-foreground");
  });

  it("lets a caller's class replace the recipe's, whichever side the conflict is on", () => {
    expect(buttonClass({ size: "sm" }, "h-control")).toContain("h-control");
    expect(buttonClass({ size: "sm" }, "h-control")).not.toContain("h-control-sm");
    expect(buttonClass({ variant: "secondary" }, "text-brand-text")).toContain("text-brand-text");
    expect(buttonClass({ variant: "secondary" }, "text-brand-text")).toContain("text-size-sm");
    expect(buttonClass({ variant: "secondary" }, "font-strong")).not.toContain("font-label");
  });

  it("builds a field on the same chrome and scale", () => {
    expect(fieldClass()).toContain("mt-field");
    expect(fieldClass()).toContain("min-h-control ");
    expect(fieldClass("sm")).toContain("min-h-control-sm");
    expect(fieldClass("md", "bg-card")).toContain("bg-card");
    expect(fieldClass("md", "bg-card")).not.toContain("bg-background");
  });

  it("sizes an icon button square from the control scale", () => {
    expect(iconButtonClass("sm")).toContain("w-control-sm");
    expect(iconButtonClass()).toContain("h-control w-control");
  });
});

describe("control-chrome.css", () => {
  const css = read("shared/ui/control-chrome.css");
  const tokens = read("shared/design/generated/tokens.css");

  it("reads only variables the generated tokens define", () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]));
    expect(used.size).toBeGreaterThan(5);
    const missing = [...used].filter((name) => !tokens.includes(`${name}:`));
    expect(missing).toEqual([]);
  });

  it("is loaded after the antd overrides, so both read the same roles", () => {
    const globals = read("app/globals.css");
    expect(globals.indexOf("control-chrome.css")).toBeGreaterThan(globals.indexOf("antd-overrides.css"));
  });
});
