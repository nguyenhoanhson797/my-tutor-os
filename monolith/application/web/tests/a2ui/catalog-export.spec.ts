import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { exportA2UICatalog, standardUI } from "@copilotkit/react-core/v2/generative-ui";

import { MYTUTOROS_A2UI } from "@/shared/a2ui/catalog";
import {
  A2UI_KIT_OVERRIDE_NAMES,
  A2UI_LIBRARY_OVERRIDE_NAMES,
  A2UI_OMITTED_NAMES,
  A2UI_OVERRIDE_NAMES,
  MYTUTOROS_A2UI_CATALOG_ID,
} from "@/shared/a2ui/names";

/**
 * The catalog the agent receives must equal what the renderer can draw: every
 * name in the base minus the omitted ones, every override resolved to a
 * component, and the committed JSON regenerated from the same object.
 */
describe("mytutoros/ui@1", () => {
  const omitted = new Set<string>(A2UI_OMITTED_NAMES);
  const standardNames = [...standardUI.components.keys()].filter(name => !omitted.has(name)).sort();
  const catalog = exportA2UICatalog(MYTUTOROS_A2UI, {
    title: "MyTutorOS A2UI catalog",
    description:
      "The A2UI components a MyTutorOS learner or creator surface can render. Names in the override set are drawn by @/shared/ui; the rest by CopilotKit's standard catalog; Map is omitted.",
  });

  it("exports exactly the standard names minus the omitted ones", () => {
    expect(catalog.catalogId).toBe(MYTUTOROS_A2UI_CATALOG_ID);
    expect(Object.keys(catalog.components).sort()).toEqual(standardNames);
    expect(Object.keys(catalog.components)).not.toContain("Map");
    // The 16 built-in functions always ship with a catalog; none are declared here.
    expect(Object.keys(catalog.functions)).toEqual(
      expect.arrayContaining(["required", "email", "formatCurrency", "openUrl"]),
    );
  });

  it("resolves every override name to a component", () => {
    expect(new Set(A2UI_OVERRIDE_NAMES).size).toBe(18);
    for (const name of A2UI_OVERRIDE_NAMES) {
      expect(MYTUTOROS_A2UI.components.get(name), name).toBeDefined();
      expect(catalog.components[name], name).toBeDefined();
    }
  });

  it("keeps the kit adapters apart from the standard components it replaces", () => {
    for (const name of A2UI_KIT_OVERRIDE_NAMES) {
      const ours = MYTUTOROS_A2UI.components.get(name)?.component;
      const library = standardUI.components.get(name)?.component;
      expect(ours, name).toBeDefined();
      expect(ours, name).not.toBe(library);
    }
    // These five are deliberately the library component: no kit primitive.
    for (const name of A2UI_LIBRARY_OVERRIDE_NAMES) {
      expect(MYTUTOROS_A2UI.components.get(name)?.component, name).toBe(
        standardUI.components.get(name)?.component,
      );
    }
  });

  it("ships a committed catalog with the same identity and names", () => {
    const file = path.resolve(
      process.cwd(),
      "../../../docs/contracts/a2ui-standard-catalog.json",
    );
    const committed = JSON.parse(readFileSync(file, "utf8")) as {
      catalogId: string;
      components: Record<string, unknown>;
    };
    expect(committed.catalogId).toBe(MYTUTOROS_A2UI_CATALOG_ID);
    expect(Object.keys(committed.components).sort()).toEqual(standardNames);
  });
});
