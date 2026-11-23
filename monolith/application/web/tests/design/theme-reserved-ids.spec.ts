import { describe, expect, it } from "vitest";
import { normalizeTheme } from "@/shared/design/theme";
import {
  getThemeDefinition,
  isKnownThemeId,
  listThemes,
  registerTheme,
  themeHasDark,
} from "@/shared/design/runtime";

// Names that resolve through Object.prototype on a plain object. None may act as a theme.
const INHERITED = ["constructor", "toString", "valueOf", "hasOwnProperty", "prototype", "__proto__"];

describe("inherited object names are never theme ids", () => {
  it.each(INHERITED)("normalizeTheme resolves %s to the default theme", name => {
    expect(normalizeTheme(name)).toBe("pop");
  });

  it.each(INHERITED)("%s is not a known theme id", name => {
    expect(isKnownThemeId(name)).toBe(false);
    expect(getThemeDefinition(name)).toBeNull();
    expect(themeHasDark(name)).toBe(false);
  });

  it.each(INHERITED)("registerTheme refuses %s and registers nothing", name => {
    const result = registerTheme({
      schemaVersion: 1,
      id: name,
      label: "Probe",
      description: "d",
      extends: "pop",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      `id: "${name}" is an inherited object property name and cannot be a theme id`,
    ]);
    expect(isKnownThemeId(name)).toBe(false);
    expect(listThemes().map(theme => theme.id)).not.toContain(name);
  });
});
