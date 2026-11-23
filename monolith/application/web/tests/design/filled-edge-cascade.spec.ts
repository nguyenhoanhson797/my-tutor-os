import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { themeFrameVars } from "@/shared/design/runtime";
import { declarationsFor, specificity, valueOf } from "./antd-css";

// The cascade the browser applies to generated tokens. A custom property reaches an element
// from the nearest element (itself or an ancestor) that declares it. `initial` is
// guaranteed-invalid, so a var() that reads it takes its fallback.
// jsdom's getComputedStyle reports an `initial` custom property as empty, the same as one
// nothing declares, so the declarations are read directly from the inline style and the
// stylesheet rules that match each element, ranked by specificity (later rules win ties).

const TOKENS = readFileSync(path.resolve(process.cwd(), "shared/design/generated/tokens.css"), "utf8");
const FILLED = "--color-border-control-filled";
const THEMES = ["mytutor", "mytutor-contrast", "friendly", "pop"] as const;
const MODES = ["light", "dark"] as const;

/** The antd primary edges (rest, and dangerous rest), read from the real override rules. */
const EDGES = [
  valueOf(declarationsFor(".ant-btn-primary:not(.ant-btn-dangerous):not(:disabled)"), "border-color"),
  valueOf(declarationsFor(".ant-btn-primary.ant-btn-dangerous:not(:disabled)"), "border-color"),
];

interface StyleRule {
  selectorText?: string;
  style?: CSSStyleDeclaration;
}

/** The declared value of `name` on one element after the cascade. "" when nothing declares it. */
function declaredHere(node: HTMLElement, name: string): string {
  const inline = node.style.getPropertyValue(name).trim();
  if (inline !== "") return inline;
  let best: { spec: [number, number]; value: string } | null = null;
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules) as StyleRule[]) {
      if (!rule.selectorText || !rule.style) continue;
      const value = rule.style.getPropertyValue(name).trim();
      if (value === "") continue;
      // Selector lists in tokens.css carry no commas inside attribute values, so a plain split holds.
      for (const part of rule.selectorText.split(",").map(s => s.trim())) {
        if (!node.matches(part)) continue;
        const spec = specificity(part);
        const wins =
          best === null || spec[0] > best.spec[0] || (spec[0] === best.spec[0] && spec[1] >= best.spec[1]);
        if (wins) best = { spec, value };
      }
    }
  }
  return best?.value ?? "";
}

/** The nearest element that declares `name`, and what it declares (`initial` included). */
function declaredOn(el: HTMLElement, name: string): { value: string; from: HTMLElement } | null {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const value = declaredHere(node, name);
    if (value !== "") return { value, from: node };
  }
  return null;
}

/** Resolves a value for `el` the way var() does. Missing or `initial` takes the fallback. */
function resolve(el: HTMLElement, value: string): string {
  const match = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value.trim());
  if (!match) return value.trim();
  const [, name, fallback] = match;
  const found = declaredOn(el, name);
  if (!found || found.value === "initial") {
    if (fallback === undefined) throw new Error(`${name} is guaranteed-invalid and has no fallback`);
    return resolve(el, fallback);
  }
  return resolve(found.from, found.value);
}

let styleEl: HTMLStyleElement;
const frames: HTMLElement[] = [];

beforeAll(() => {
  styleEl = document.createElement("style");
  styleEl.textContent = TOKENS;
  document.head.appendChild(styleEl);
});

afterEach(() => {
  const root = document.documentElement;
  root.removeAttribute("data-theme");
  root.removeAttribute("data-mode");
  for (const frame of frames.splice(0)) frame.remove();
});

function setDocument(theme: string, mode: (typeof MODES)[number]) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  if (mode === "dark") root.setAttribute("data-mode", "dark");
  else root.removeAttribute("data-mode");
  return root;
}

/**
 * What an antd primary edge must resolve to: Pop's ink, else transparent. antd paints the fill
 * itself, and the background shows through a transparent border, so the edge equals the fill in
 * every mode. A brand-coloured fallback would differ from antd's dark-mode fill.
 */
function expectedEdge(theme: string): string {
  return theme === "pop" ? "var(--color-ink)" : "transparent";
}

describe("the filled-edge variable on <html data-theme>", () => {
  for (const theme of THEMES) {
    for (const mode of MODES) {
      it(`${theme} ${mode}: the antd primary edges resolve to ${theme === "pop" ? "ink" : "transparent"}`, () => {
        const root = setDocument(theme, mode);
        for (const edge of EDGES) expect(resolve(root, edge), edge).toBe(resolve(root, expectedEdge(theme)));
      });
    }
  }

  it("every theme declares the variable on its own block, so Pop's value cannot leak", () => {
    for (const theme of THEMES) {
      const root = setDocument(theme, "light");
      const declared = declaredOn(root, FILLED);
      expect(declared?.value, theme).toBe(theme === "pop" ? "var(--color-ink)" : "initial");
    }
  });
});

describe("the filled-edge variable in a gallery preview frame", () => {
  for (const theme of THEMES) {
    for (const mode of MODES) {
      it(`${theme} ${mode} frame inside a Pop document resolves its own edge`, () => {
        setDocument("pop", "light");
        const vars = themeFrameVars(theme, mode);
        if (!vars) throw new Error(`${theme} is not a built-in theme`);
        const frame = document.createElement("div");
        for (const [name, value] of Object.entries(vars)) frame.style.setProperty(name, value);
        document.body.appendChild(frame);
        frames.push(frame);
        for (const edge of EDGES) expect(resolve(frame, edge), edge).toBe(resolve(frame, expectedEdge(theme)));
      });
    }
  }

  it("every frame sets the variable itself, so it never reads the document's theme", () => {
    for (const theme of THEMES) {
      const vars = themeFrameVars(theme, "light");
      expect(vars?.[FILLED], theme).toBe(theme === "pop" ? "var(--color-ink)" : "initial");
    }
  });
});
