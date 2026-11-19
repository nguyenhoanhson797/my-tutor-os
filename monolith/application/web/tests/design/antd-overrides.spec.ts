import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "@/shared/ui/Button";
import { focusRing } from "@/shared/ui/styles";
import { ANTD_CSS as SOURCE, allSelectors, declarationsFor, specificity, staticSelector, valueOf } from "./antd-css";

// The override stylesheet is read from disk (SOURCE has its comments removed). Selectors come
// from that file and class names from the Button markup a feature renders, so a rename on
// either side fails here instead of passing against a copy.

function compareSpecificity(a: [number, number], b: [number, number]): number {
  for (let i = 0; i < 2; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** The class names on the Button that features render, from the real component's markup. */
function renderedButtonClasses(): string[] {
  const markup = renderToStaticMarkup(createElement(Button, null, "Save"));
  const match = /<button[^>]*\sclass="([^"]*)"/.exec(markup);
  if (!match) throw new Error(`no button class in ${markup}`);
  return match[1].split(/\s+/).filter(Boolean);
}

/** The CSS selector a focus-visible variant class produces: focus-visible:ring-2 -> .focus-visible\:ring-2:focus-visible. */
function focusVisibleSelector(className: string): string {
  return `.${className.replace(/:/g, "\\:")}:focus-visible`;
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
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input):not(.ant-input-borderless)")).toMatch(
      /border-radius:\s*var\(--radius-control\)/,
    );
    expect(declarationsFor(".ant-modal-container")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
    expect(declarationsFor(".ant-dropdown-menu")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
  });

  // The failure this pins: Pop fields wearing their buttons' hard shadow at rest, and disabled controls keeping their lift.
  it("rests fields on the field shadow and every disabled control flat, beating the resting rule", () => {
    const resting = [
      ".ant-input:not(.ant-input-affix-wrapper .ant-input):not(.ant-input-borderless)",
      ".ant-input-affix-wrapper",
      ".ant-input-number",
      ".ant-select",
    ];
    for (const selector of resting) {
      expect(valueOf(declarationsFor(selector), "box-shadow"), selector).toBe("var(--shadow-field)");
    }
    const disabled = [
      ".ant-input:not(.ant-input-affix-wrapper .ant-input):not(.ant-input-borderless).ant-input-disabled",
      ".ant-input-affix-wrapper.ant-input-affix-wrapper-disabled",
      ".ant-input-number.ant-input-number-disabled",
      ".ant-select.ant-select-disabled",
    ];
    disabled.forEach((selector, index) => {
      expect(valueOf(declarationsFor(selector), "box-shadow"), selector).toBe("none");
      expect(compareSpecificity(specificity(selector), specificity(resting[index])), selector).toBeGreaterThan(0);
    });
    // The button rule is zero-specificity like its resting rule and comes after it, so it wins by order.
    expect(valueOf(declarationsFor(":where(.ant-btn:disabled)"), "box-shadow")).toBe("none");
    expect(SOURCE.indexOf(":where(.ant-btn:disabled)")).toBeGreaterThan(
      SOURCE.indexOf(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))"),
    );
  });

  // The failure this pins: a disabled Pop button wearing the same full-ink edge as an enabled one, so the two read alike.
  it("mutes the edge of a disabled button, leaving text and link buttons borderless", () => {
    const selector = ":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link):disabled)";
    expect(valueOf(declarationsFor(selector), "border-color")).toBe("var(--color-border)");
    // Zero specificity like the resting edge, so it wins by coming after it.
    expect(SOURCE.indexOf(selector)).toBeGreaterThan(
      SOURCE.indexOf(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))"),
    );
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
  const classes = renderedButtonClasses();
  const ringClasses = focusRing.split(/\s+/).filter(name => name.startsWith("focus-visible:"));

  it("the rendered Button carries every focus-visible utility of the shared focus style", () => {
    expect(ringClasses.length).toBeGreaterThan(0);
    for (const name of ringClasses) expect(classes, name).toContain(name);
  });

  it("the focus ring beats the resting edge and shadow, as the stylesheet and markup give them", () => {
    const ring = ringClasses.find(name => name.endsWith(":ring-2"));
    if (!ring) throw new Error("the shared focus style has no focus-visible:ring-2");
    expect(classes).toContain("ant-btn");
    const resting = allSelectors().filter(s => s.startsWith(":where(") && staticSelector(s) === ".ant-btn");
    expect(resting.length, "resting edge rules").toBeGreaterThan(0);
    for (const rule of resting) {
      expect(compareSpecificity(specificity(rule), specificity(focusVisibleSelector(ring))), rule).toBeLessThan(0);
    }
  });

  it("the specificity helper reads the selectors it is meant to", () => {
    expect(specificity(".ant-btn:not(.ant-btn-text):not(.ant-btn-link)")).toEqual([0, 3]);
    expect(specificity(".focus-visible\\:ring-2:focus-visible")).toEqual([0, 2]);
    expect(specificity(":where(.a:not(.b))")).toEqual([0, 0]);
  });

  it("hover and press shadows skip :focus-visible, so the ring is never replaced", () => {
    const states = allSelectors().filter(s => staticSelector(s) === ".ant-btn" && /:(hover|active)$/.test(s));
    expect(states.map(s => s.slice(s.lastIndexOf(":"))).sort()).toEqual([":active", ":hover"]);
    for (const state of states) expect(state).toMatch(/:not\(:focus-visible\)/);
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
  it("antd primary edges read --color-border-control-filled and fall back to transparent", () => {
    // antd paints the fill itself, and the background shows through a transparent border, so the
    // edge equals the real fill in every mode. A colour fallback would differ in dark mode.
    for (const selector of [
      ".ant-btn-primary:not(.ant-btn-dangerous):not(:disabled)",
      ".ant-btn-primary.ant-btn-dangerous:not(:disabled)",
    ]) {
      expect(declarationsFor(selector), selector).toMatch(
        /border-color:\s*var\(--color-border-control-filled, transparent\)/,
      );
    }
  });

  it("the solid product fills read --color-border-control-filled", () => {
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
  it("an antd primary hover edge is transparent, so the painted hover fill shows through", () => {
    expect(declarationsFor(".ant-btn-primary:not(.ant-btn-dangerous):not(:disabled):hover")).toMatch(
      /border-color:\s*var\(--color-border-control-filled, transparent\)/,
    );
    // antd's solid variant gives every state a transparent edge (variant.js:20, 73). The hover
    // fill is antd's colorErrorHover, which is not the base danger colour and is not exposed
    // as a CSS variable, so the edge stays transparent and the background shows through it.
    expect(declarationsFor(".ant-btn-primary.ant-btn-dangerous:not(:disabled):hover")).toMatch(
      /border-color:\s*var\(--color-border-control-filled, transparent\)/,
    );
  });

  it("the outline primary hover edge is brand-hover, and its text is the derived hover-text role", () => {
    const body = declarationsFor(".mt-btn-outline-primary.ant-btn:not(:disabled):hover");
    expect(body).toMatch(/border-color:\s*var\(--color-brand-hover\)/);
    expect(body).toMatch(/color:\s*var\(--color-brand-hover-text\)/);
  });
});

describe("drawer panels round only the corners away from their edge", () => {
  // border-radius runs top-left, top-right, bottom-right, bottom-left. The side a drawer is
  // attached to stays square; the two corners on the far side take the card radius.
  const PLACEMENTS: Array<[string, string]> = [
    ["left", "0 var(--radius-card) var(--radius-card) 0"],
    ["right", "var(--radius-card) 0 0 var(--radius-card)"],
    ["top", "0 0 var(--radius-card) var(--radius-card)"],
    ["bottom", "var(--radius-card) var(--radius-card) 0 0"],
  ];
  for (const [placement, radius] of PLACEMENTS) {
    it(`.ant-drawer-${placement} rounds its inner corners and keeps the edge square`, () => {
      expect(valueOf(declarationsFor(`.ant-drawer-${placement} .ant-drawer-section`), "border-radius")).toBe(radius);
    });
  }

  it("no rule rounds all four corners of the drawer panel", () => {
    expect(allSelectors()).not.toContain(".ant-drawer-section");
  });
});

describe("antd select focus halo (task 12e)", () => {
  it("a focused select takes the per-mode select halo; antd inputs keep the soft halo", () => {
    expect(declarationsFor(".ant-select.ant-select-focused")).toMatch(
      /box-shadow:\s*var\(--shadow-focus-select\)/,
    );
    expect(declarationsFor(".ant-select.ant-select-focused")).toMatch(
      /border-color:\s*var\(--color-focus-ring\)/,
    );
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input):not(.ant-input-borderless):focus")).toMatch(
      /box-shadow:\s*var\(--shadow-focus\)/,
    );
    expect(declarationsFor(".ant-input-number.ant-input-number-focused")).toMatch(
      /box-shadow:\s*var\(--shadow-focus\)/,
    );
  });

  it("the select's focus rule beats its resting shadow", () => {
    expect(compareSpecificity(specificity(".ant-select.ant-select-focused"), specificity(".ant-select"))).toBeGreaterThan(0);
  });
});

describe("a borderless input keeps no control chrome", () => {
  it("every plain .ant-input rule excludes .ant-input-borderless (the Sender textarea)", () => {
    const plain = allSelectors().filter((selector) => selector.includes(".ant-input:not(.ant-input-affix-wrapper"));
    expect(plain.length).toBeGreaterThanOrEqual(4);
    for (const selector of plain) expect(selector).toContain(":not(.ant-input-borderless)");
  });
});

describe("control transitions keep antd's colour fades", () => {
  it("the resting button and input transitions cover background, border, colour, shadow and lift", () => {
    // Whitespace-tolerant: the declaration is wrapped across lines in the stylesheet.
    const expected =
      /transition:\s*background-color var\(--motion-fast\),\s*border-color var\(--motion-fast\),\s*color var\(--motion-fast\),\s*box-shadow var\(--motion-fast\),\s*transform var\(--motion-fast\)/;
    expect(declarationsFor(":where(.ant-btn:not(.ant-btn-text):not(.ant-btn-link))")).toMatch(expected);
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input):not(.ant-input-borderless)")).toMatch(expected);
  });
});
