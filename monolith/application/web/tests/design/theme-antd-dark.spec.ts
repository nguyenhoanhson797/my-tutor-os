import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileAntd } from "@/shared/design/source/theme-compile.mjs";
import { themes } from "@/shared/design/source/themes.mjs";
import { contrastRatio } from "@/shared/design/source/theme-validate.mjs";

type Segmented = Record<string, string>;

function segmentedDark(id: string): Segmented {
  const theme = themes.find(candidate => candidate.id === id);
  if (!theme?.dark) throw new Error(`${id} has no dark set`);
  const config = compileAntd(theme as never, "dark") as { components: { Segmented: Segmented } };
  return config.components.Segmented;
}

const DARK_IDS = themes.filter(theme => theme.dark).map(theme => theme.id);

/** Every theme and mode whose antd badge count is painted from the danger role. */
function badgeModes(): { id: string; mode: "light" | "dark"; roles: Record<string, string> }[] {
  const modes: { id: string; mode: "light" | "dark"; roles: Record<string, string> }[] = [];
  for (const theme of themes) {
    modes.push({ id: theme.id, mode: "light", roles: theme.roles as Record<string, string> });
    if (theme.dark) modes.push({ id: theme.id, mode: "dark", roles: theme.dark.roles as Record<string, string> });
  }
  return modes;
}

describe("antd Badge count contrast", () => {
  it.each(badgeModes().map(entry => [`${entry.id} ${entry.mode}`, entry] as const))(
    "%s: the count reads the danger foreground, which passes 4.5:1 on the danger fill",
    (_, entry) => {
      expect(contrastRatio(entry.roles.dangerForeground, entry.roles.danger)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("the overrides paint the count with the danger foreground role", () => {
    const css = readFileSync(path.join(process.cwd(), "shared", "ui", "antd-overrides.css"), "utf8");
    expect(css).toMatch(/\.ant-badge-count\s*\{\s*color:\s*var\(--color-danger-foreground\)/);
  });
});

describe("antd Segmented in dark modes", () => {
  it.each(DARK_IDS)("%s: the selected item is at least 3:1 against the track", id => {
    const segmented = segmentedDark(id);
    expect(contrastRatio(segmented.itemSelectedBg, segmented.trackBg)).toBeGreaterThanOrEqual(3);
  });

  it.each(DARK_IDS)("%s: item labels pass 4.5:1 on the track, and the selected label on the selected item", id => {
    const segmented = segmentedDark(id);
    expect(contrastRatio(segmented.itemColor, segmented.trackBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(segmented.itemSelectedColor, segmented.itemSelectedBg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(DARK_IDS)("%s: the track and selected item come from the dark roles, not the light ones", id => {
    const theme = themes.find(candidate => candidate.id === id)!;
    const segmented = segmentedDark(id);
    expect(segmented.trackBg).toBe(theme.dark!.roles.surfaceMuted);
    expect(segmented.itemSelectedBg).toBe(theme.dark!.roles.surfaceInverse);
    expect(segmented.itemSelectedColor).toBe(theme.dark!.roles.textInverse);
  });
});
