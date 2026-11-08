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
