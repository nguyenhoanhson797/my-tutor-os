"use client";

import { useTheme } from "@/shared/design/ThemeProvider";

/**
 * Depth of a switch or a segmented control's parts, gated on the Pop theme.
 *
 * Pop rests a control on a hard offset ink shadow. On these two controls that
 * shadow lands on a small moving part (the switch handle, the selected pill),
 * which makes it look like it floats outside its track. In Pop the track
 * becomes a well instead: a contained inset shadow on the track, and inner
 * depth on the moving part so it reads as raised inside the track. Every other
 * theme keeps the shadow its own classes already draw.
 *
 * The class strings stay literal so Tailwind can see them.
 */
export function useControlDepth(): { track: string; part: string } {
  const { themeId } = useTheme();
  if (themeId !== "pop") return { track: "", part: "" };
  return {
    track: "shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--color-ink)_20%,transparent)]",
    part: "shadow-[0_1px_1px_color-mix(in_srgb,var(--color-ink)_22%,transparent),inset_0_-1px_1px_color-mix(in_srgb,var(--color-ink)_14%,transparent)]",
  };
}
