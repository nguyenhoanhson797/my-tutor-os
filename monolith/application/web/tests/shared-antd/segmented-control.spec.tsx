import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEMES } from "@/shared/design/generated/tokens";
import { SegmentedControl } from "@/shared/ui/controls";

const theme = vi.hoisted(() => ({ themeId: "pop", resolvedMode: "dark" as "light" | "dark" }));
vi.mock("@/shared/design", () => ({ useTheme: () => theme }));

afterEach(() => cleanup());

/** Every CSS custom property antd emitted into the document, as one string. */
function emittedCss(): string {
  return Array.from(document.querySelectorAll("style"))
    .map(style => style.textContent ?? "")
    .join("\n");
}

describe("SegmentedControl in dark modes", () => {
  it("paints the active theme's dark track and selected item, not antd's light defaults", () => {
    // Pop dark: surfaceMuted is the track, surfaceInverse the selected item (see theme-compile.mjs).
    theme.themeId = "pop";
    theme.resolvedMode = "dark";
    render(
      <SegmentedControl
        label="Mode"
        value="light"
        onChange={() => {}}
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />,
    );
    const css = emittedCss();
    const roles = THEMES.pop.dark!.roles;
    expect(css).toContain(`--ant-segmented-track-bg:${roles.surfaceMuted}`);
    expect(css).toContain(`--ant-segmented-item-selected-bg:${roles.surfaceInverse}`);
    expect(css).not.toContain("--ant-segmented-track-bg:#f5f5f5");
  });
});
