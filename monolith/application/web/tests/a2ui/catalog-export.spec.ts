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
  A2UI_REFUSED_FUNCTION_NAMES,
  MYTUTOROS_A2UI_CATALOG_ID,
} from "@/shared/a2ui/names";

/**
 * The catalog the agent receives must equal what the renderer can draw: every
 * name in the base minus the refusals, every override resolved to a component,
 * and the committed JSON regenerated from the same object.
 *
 * The omit list is the structural half of `docs/design/81-a2ui-threat-review.md`:
 * A2UI v1 is read-only, so no input, form, model HTML, model-chosen media or
 * misleading card may survive in the catalog.
 */
describe("mytutoros/ui@1", () => {
  const omitted = new Set<string>(A2UI_OMITTED_NAMES);
  const standardNames = [...standardUI.components.keys()].filter(name => !omitted.has(name)).sort();
  const catalog = exportA2UICatalog(MYTUTOROS_A2UI, {
    title: "MyTutorOS A2UI catalog",
    description:
      "The read-only A2UI v1 components a MyTutorOS surface can render (docs/design/81-a2ui-threat-review.md). No input, form, model HTML or model-chosen media: names in the override set are drawn by @/shared/ui; the rest by CopilotKit's standard catalog.",
  });

  it("refuses every name the threat review names", () => {
    expect(A2UI_OMITTED_NAMES).toHaveLength(23);
    for (const name of [
      "HtmlView",
      "Svg",
      "Form",
      "TextField",
      "TextArea",
      "Select",
      "CheckBox",
      "Radio",
      "RadioGroup",
      "Slider",
      "SegmentedControl",
      "ChoicePicker",
      "DateTimeInput",
      "Markdown",
      "Favicon",
      "LinkCard",
      "EntityCard",
      "ImageGrid",
      "Video",
      "AudioPlayer",
      "CarouselMediaItem",
      "Map",
      "Pressable",
    ]) {
      expect(omitted.has(name), name).toBe(true);
    }
  });

  it("exports exactly the standard names minus the refused ones", () => {
    expect(catalog.catalogId).toBe(MYTUTOROS_A2UI_CATALOG_ID);
    expect(Object.keys(catalog.components).sort()).toEqual(standardNames);
    expect(standardNames).toHaveLength(46);
    for (const name of A2UI_OMITTED_NAMES) {
      expect(Object.keys(catalog.components), name).not.toContain(name);
    }
  });

  it("resolves every override name to a component", () => {
    expect(new Set(A2UI_OVERRIDE_NAMES).size).toBe(14);
    for (const name of A2UI_OVERRIDE_NAMES) {
      expect(MYTUTOROS_A2UI.components.get(name), name).toBeDefined();
      expect(catalog.components[name], name).toBeDefined();
    }
  });

  it("keeps the kit adapters apart from the standard components they replace", () => {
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

  it("still exports the functions the library owns, and pins the one it cannot drop", () => {
    // exportA2UICatalog always adds GENERATIVE_UI_FUNCTIONS (16 built-ins) and
    // offers no omit for a function, so `openUrl` cannot leave the JSON. V11 of
    // the review refuses an action that calls it; the test records the gap
    // rather than pretending the function is gone.
    expect(A2UI_REFUSED_FUNCTION_NAMES).toEqual(["openUrl"]);
    for (const name of A2UI_REFUSED_FUNCTION_NAMES) {
      expect(Object.keys(catalog.functions)).toContain(name);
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
    for (const name of A2UI_OMITTED_NAMES) {
      expect(Object.keys(committed.components), name).not.toContain(name);
    }
    // The server reads the same export from inside the Python package, because the API image
    // does not copy docs/. A stale packaged copy would validate against a different catalog.
    const packaged = JSON.parse(
      readFileSync(
        path.resolve(
          process.cwd(),
          "../../../monolith/application/mytutoros/platform/agent/a2ui-standard-catalog.json",
        ),
        "utf8",
      ),
    );
    expect(packaged).toEqual(committed);
  });
});
