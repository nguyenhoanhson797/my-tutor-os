import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Vitest runs from the web app root (application/web), where shared/ lives.
const CSS = readFileSync(path.resolve(process.cwd(), "shared/ui/antd-overrides.css"), "utf8");
const SOURCE = CSS.replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * Declarations of every rule whose selector list contains `selector` exactly.
 * Throws when no rule matches, so an assertion can never pass against nothing.
 */
function declarationsFor(selector: string): string {
  const bodies: string[] = [];
  for (const match of SOURCE.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].split(",").map(part => part.trim());
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  if (bodies.length === 0) throw new Error(`no antd override rule has the selector ${selector}`);
  return bodies.join("\n");
}

/**
 * Selector specificity as [ids, classes], where classes count attributes and pseudo-classes
 * too. `:where()` adds nothing; `:not()` and `:is()` add their argument. An escaped colon
 * (as in a Tailwind variant class) is part of a class name, not a pseudo-class.
 */
function specificity(selector: string): [number, number] {
  const flat = selector
    .replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/\\:/g, "_")
    .replace(/:not\(|:is\(/g, "(");
  const ids = (flat.match(/#[\w-]+/g) ?? []).length;
  const classes =
    (flat.match(/\.[\w-]+/g) ?? []).length +
    (flat.match(/\[[^\]]*\]/g) ?? []).length +
    (flat.match(/(?<!:):[\w-]+/g) ?? []).length;
  return [ids, classes];
}

function compareSpecificity(a: [number, number], b: [number, number]): number {
  for (let i = 0; i < 2; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

describe("antd overrides draw theme shape and brand roles", () => {
  it("shapes antd buttons, inputs, cards and popups from the theme roles", () => {
    expect(declarationsFor(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))")).toMatch(
      /box-shadow:\s*var\(--shadow-control\)/,
    );
    expect(declarationsFor(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))")).toMatch(
      /border-color:\s*var\(--color-border-control\)/,
    );
    expect(declarationsFor(".ant-card")).toMatch(/border-radius:\s*var\(--radius-card\)/);
    expect(declarationsFor(".ant-card")).toMatch(/border-color:\s*var\(--color-border-panel\)/);
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input)")).toMatch(
      /border-radius:\s*var\(--radius-control\)/,
    );
    expect(declarationsFor(".ant-modal-container")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
    expect(declarationsFor(".ant-dropdown-menu")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
  });

  it("leaves antd button radius to antd's size tokens", () => {
    expect(declarationsFor(".ant-btn")).not.toMatch(/border-radius/);
    expect(declarationsFor(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))")).not.toMatch(
      /border-radius/,
    );
  });

  it("draws checkbox, radio, and switch glyphs in the brand foreground", () => {
    expect(declarationsFor(".ant-checkbox.ant-checkbox-checked::after")).toMatch(
      /border-color:\s*var\(--color-brand-foreground\)/,
    );
    expect(declarationsFor(".ant-radio-wrapper .ant-radio.ant-radio-checked::after")).toMatch(
      /background-color:\s*var\(--color-brand-foreground\)/,
    );
    expect(declarationsFor(".ant-switch.ant-switch-checked .ant-switch-handle::before")).toMatch(
      /background-color:\s*var\(--color-brand-foreground\)/,
    );
  });

  it("colours the live antd brand text with the text role, in every mode", () => {
    expect(
      declarationsFor(".ant-picker-cell-selected .ant-picker-calendar-date .ant-picker-calendar-date-value"),
    ).toMatch(/color:\s*var\(--color-brand-text\)/);
  });

  it("gives each solid product button its own foreground role, not a raw hex", () => {
    const solidButtons: Array<[string, string]> = [
      ["mt-btn-start", "teal"],
      ["mt-btn-success", "success"],
      ["mt-btn-danger", "danger"],
    ];
    for (const [name, fill] of solidButtons) {
      for (const state of [":not(:disabled)", ":not(:disabled):hover"]) {
        const selector = `.${name}.ant-btn${state}`;
        const body = declarationsFor(selector);
        expect(body, selector).not.toMatch(/#[0-9a-f]{3,6}\b/i);
        expect(body, selector).toMatch(
          new RegExp(`(?<![-\\w])color:\\s*var\\(--color-${fill}-foreground\\)`),
        );
      }
    }
  });
});

describe("focus stays visible on antd buttons", () => {
  it("the resting edge and shadow lose to a focus ring utility", () => {
    const resting = specificity(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))");
    const focusRing = specificity(".focus-visible\\:ring-2:focus-visible");
    expect(compareSpecificity(resting, focusRing)).toBeLessThan(0);
  });

  it("the specificity helper reads the selectors it is meant to", () => {
    expect(specificity(".ant-btn:not(.ant-btn-text):not(.ant-btn-link)")).toEqual([0, 3]);
    expect(specificity(".focus-visible\\:ring-2:focus-visible")).toEqual([0, 2]);
    expect(specificity(":where(.a:not(.b))")).toEqual([0, 0]);
  });

  it("hover and press shadows skip :focus-visible, so the ring is never replaced", () => {
    expect(SOURCE).toMatch(/:not\(:disabled\):not\(:focus-visible\):hover\s*\{/);
    expect(SOURCE).toMatch(/:not\(:disabled\):not\(:focus-visible\):active\s*\{/);
  });
});

describe("control chrome lifts and presses by the theme's lift", () => {
  it("hover takes the hover shadow and lifts by --control-lift", () => {
    const body = declarationsFor(
      ".ant-btn:not(.ant-btn-text):not(.ant-btn-link):not(:disabled):not(:focus-visible):hover",
    );
    expect(body).toMatch(/box-shadow:\s*var\(--shadow-control-hover\)/);
    expect(body).toMatch(/translate\(calc\(var\(--control-lift\) \* -1\)/);
  });

  it("press takes the active shadow and drops onto it by --control-lift", () => {
    const body = declarationsFor(
      ".ant-btn:not(.ant-btn-text):not(.ant-btn-link):not(:disabled):not(:focus-visible):active",
    );
    expect(body).toMatch(/box-shadow:\s*var\(--shadow-control-active\)/);
    expect(body).toMatch(/translate\(var\(--control-lift\), var\(--control-lift\)\)/);
  });
});

describe("filled buttons take the theme's filled edge", () => {
  it("antd primary and the solid product fills read --color-border-control-filled", () => {
    expect(declarationsFor(".ant-btn-primary:not(.ant-btn-dangerous):not(:disabled)")).toMatch(
      /border-color:\s*var\(--color-border-control-filled,/,
    );
    expect(declarationsFor(".ant-btn-primary.ant-btn-dangerous:not(:disabled)")).toMatch(
      /border-color:\s*var\(--color-border-control-filled,/,
    );
    for (const name of ["mt-btn-start", "mt-btn-success", "mt-btn-danger"]) {
      expect(declarationsFor(`.${name}.ant-btn:not(:disabled)`)).toMatch(
        /border-color:\s*var\(--color-border-control-filled,/,
      );
    }
  });
});

describe("dead antd selectors are gone", () => {
  it("drops selectors for antd components the app never renders", () => {
    for (const dead of [
      ".ant-anchor-link-active",
      ".ant-tree-treenode",
      ".ant-list-item-meta-title",
      ".ant-pagination",
      ".ant-card-actions",
      ".ant-table-thead",
      ".ant-popover-inner",
      ".ant-tag-checkable",
      ".ant-radio-group-solid",
      ".ant-picker {",
    ]) {
      expect(SOURCE.includes(dead), dead).toBe(false);
    }
  });
});

describe("filled and outline hovers follow antd's variant rules", () => {
  it("a filled primary button's hover edge follows its hover fill, unless the theme names a filled edge", () => {
    expect(declarationsFor(".ant-btn-primary:not(.ant-btn-dangerous):not(:disabled):hover")).toMatch(
      /border-color:\s*var\(--color-border-control-filled, var\(--color-brand-hover\)\)/,
    );
    expect(declarationsFor(".ant-btn-primary.ant-btn-dangerous:not(:disabled):hover")).toMatch(
      /border-color:\s*var\(--color-border-control-filled, color-mix\(in srgb, var\(--color-danger\) 88%, black\)\)/,
    );
  });

  it("the outline primary hover edge is brand-hover, and its text is the derived hover-text role", () => {
    const body = declarationsFor(".mt-btn-outline-primary.ant-btn:not(:disabled):hover");
    expect(body).toMatch(/border-color:\s*var\(--color-brand-hover\)/);
    expect(body).toMatch(/color:\s*var\(--color-brand-hover-text\)/);
  });
});

describe("control transitions keep antd's colour fades", () => {
  it("the resting button and input transitions cover background, border, colour, shadow and lift", () => {
    // Whitespace-tolerant: the declaration is wrapped across lines in the stylesheet.
    const expected =
      /transition:\s*background-color var\(--motion-fast\),\s*border-color var\(--motion-fast\),\s*color var\(--motion-fast\),\s*box-shadow var\(--motion-fast\),\s*transform var\(--motion-fast\)/;
    expect(declarationsFor(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))")).toMatch(expected);
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input)")).toMatch(expected);
  });
});
