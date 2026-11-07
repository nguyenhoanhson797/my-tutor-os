import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Vitest runs from the web app root (application/web), where shared/ lives.
const CSS = readFileSync(path.resolve(process.cwd(), "shared/ui/antd-overrides.css"), "utf8");

/**
 * Declarations of every rule whose selector list contains `selector` exactly.
 * Throws when no rule matches, so an assertion can never pass against nothing.
 */
function declarationsFor(selector: string): string {
  const source = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const bodies: string[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].split(",").map(part => part.trim());
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  if (bodies.length === 0) throw new Error(`no antd override rule has the selector ${selector}`);
  return bodies.join("\n");
}

describe("antd overrides draw theme shape and brand roles", () => {
  it("shapes antd buttons, inputs, cards and popups from the theme roles", () => {
    expect(declarationsFor(".ant-btn")).toMatch(/border-radius:\s*var\(--radius-control\)/);
    expect(declarationsFor(".ant-btn:not(.ant-btn-text):not(.ant-btn-link)")).toMatch(
      /box-shadow:\s*var\(--shadow-control\)/,
    );
    expect(declarationsFor(".ant-card")).toMatch(/border-radius:\s*var\(--radius-card\)/);
    expect(declarationsFor(".ant-card")).toMatch(/border-color:\s*var\(--color-border-panel\)/);
    expect(declarationsFor(".ant-input:not(.ant-input-affix-wrapper .ant-input)")).toMatch(
      /border-radius:\s*var\(--radius-control\)/,
    );
    expect(declarationsFor(".ant-modal-content")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
    expect(declarationsFor(".ant-dropdown-menu")).toMatch(/box-shadow:\s*var\(--shadow-popover\)/);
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
    expect(declarationsFor(".ant-radio-group-solid")).toMatch(
      /--ant-radio-button-solid-checked-color:\s*var\(--color-brand-foreground\)/,
    );
  });

  it("colours antd brand text with the text role, in every mode", () => {
    const brandTextSelectors = [
      ".ant-anchor-link-active > .ant-anchor-link-title",
      ".ant-dropdown-menu-item-selected",
      ".ant-picker-cell-selected .ant-picker-calendar-date .ant-picker-calendar-date-value",
      ".ant-card-actions > li > span:hover",
      ".ant-list-item-meta-title > a:hover",
      ".ant-tree-treenode:not(.ant-tree-treenode-disabled).filter-node .ant-tree-title",
      ".ant-tag.ant-tag-checkable:not(.ant-tag-checkable-checked):hover",
      ".ant-radio-group:not(.ant-radio-group-solid) .ant-radio-button-wrapper:hover",
      ".ant-radio-group:not(.ant-radio-group-solid) .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled)",
    ];
    for (const selector of brandTextSelectors) {
      expect(declarationsFor(selector), selector).toMatch(
        /color:\s*var\(--color-brand-text\)/,
      );
    }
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
