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
    expect(buttonClass()).toContain("disabled:pointer-events-none");
    expect(buttonClass()).toContain("aria-disabled:pointer-events-none");
    for (const variant of ["primary", "success", "start", "danger"] as const) {
      expect(buttonClass({ variant }), variant).toContain("border-control-filled");
    }
    const secondary = buttonClass({ variant: "secondary" });
    expect(secondary).not.toContain("border-control-filled");
    // A quiet button reads the same control edge as a filled one, so Pop draws its 2px ink edge
    // instead of the softer panel border on only some buttons. It is white at rest and takes the
    // theme's secondary role (Pop: light yellow) on hover, as the mockup does.
    expect(secondary).toContain("border-[color:var(--color-border-control)]");
    expect(secondary).toContain("bg-card");
    expect(secondary).toContain("hover:bg-secondary");
    expect(secondary).not.toMatch(/(^|\s)border-border(\s|$)/);
  });

  it("keeps the outline, ghost and link variants in the same recipe", () => {
    const outline = buttonClass({ variant: "outline" });
    expect(outline).toContain("border-brand-text");
    expect(outline).toContain("text-brand-text");
    expect(buttonClass({ variant: "ghost" })).toContain("hover:bg-muted");
    expect(buttonClass({ variant: "ghost" })).not.toContain("shadow-control");
    const link = buttonClass({ variant: "link" });
    expect(link).toContain("text-brand-text");
    expect(link).toContain("hover:underline");
    expect(link).not.toContain("h-control ");
  });

  it("keeps a quiet destructive action neutral until hover", () => {
    const quiet = buttonClass({ variant: "danger-soft" });
    expect(quiet).toContain("bg-card");
    expect(quiet).toContain("text-muted-foreground");
    expect(quiet).toContain("hover:bg-destructive-surface");
    expect(quiet.split(/\s+/)).not.toContain("bg-destructive");
  });

  it("uses one hover role per variant, never a per-implementation filter", () => {
    expect(buttonClass({ variant: "primary" })).toContain("hover:bg-brand-hover");
    expect(buttonClass({ variant: "secondary" })).toContain("hover:bg-secondary");
    expect(buttonClass({ variant: "soft" })).toContain("hover:bg-[color-mix");
  });

  it("keeps ghost, link and danger-text flat on hover", () => {
    for (const variant of ["ghost", "link", "danger-text"] as const) {
      expect(buttonClass({ variant }), variant).toContain("mt-btn-flat");
    }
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

  it("styles only the kit's own classes, leaving antd chrome to antd-overrides.css", () => {
    expect(css).not.toMatch(/\.ant-btn/);
  });

  it("keeps the resting edge at zero specificity so a focus-visible utility wins", () => {
    const resting = /:where\(\.mt-btn[^{]*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(resting).toMatch(/box-shadow:\s*var\(--shadow-control\)/);
    expect(resting).toMatch(/border-width:\s*var\(--border-width-control\)/);
  });

  it("excludes flat variants from the hover lift and shadow", () => {
    expect(css).toMatch(/\.mt-btn\.mt-btn-flat\s*\{[^}]*box-shadow:\s*none/);
    expect(css).toMatch(/\.mt-btn:not\(\.mt-btn-flat\)[^{]*:hover/);
    expect(css).toMatch(/\.mt-btn:not\(\.mt-btn-flat\)[^{]*:active/);
  });
});
