import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { Toggle } from "@/features/settings/components/Toggle";
import { ThemeProvider } from "@/shared/design/ThemeProvider";
import { THEME_STORAGE_KEY } from "@/shared/design/theme";
import { SegmentedControl } from "@/shared/ui/controls";

/**
 * Pop is the only theme that turns a switch or segmented track into a well:
 * a contained inset shadow on the track and inner depth on the moving part,
 * instead of the hard offset ink shadow that makes the part float outside it.
 * The theme comes from the same stored preference ThemeProvider reads.
 */
function renderInTheme(theme: string, node: ReactNode) {
  localStorage.setItem(THEME_STORAGE_KEY, theme);
  return render(<ThemeProvider>{node}</ThemeProvider>);
}

it("gives the switch a well in Pop and keeps the resting shadow in another theme", () => {
  const pop = renderInTheme("pop", <Toggle checked={true} label="Probe" onChange={vi.fn()} />);
  const popSwitch = screen.getByRole("switch", { name: "Probe" });
  const popHandle = popSwitch.querySelector(".ant-switch-handle") as HTMLElement;
  expect(popSwitch.className).toContain("shadow-[inset_0_1px_2px");
  expect(popHandle.className).toContain("shadow-[0_1px_1px");
  // The hard offset shadow is replaced, not stacked on.
  expect(popHandle).not.toHaveClass("shadow-control");
  pop.unmount();

  renderInTheme("mytutor", <Toggle checked={true} label="Probe" onChange={vi.fn()} />);
  const plainSwitch = screen.getByRole("switch", { name: "Probe" });
  const plainHandle = plainSwitch.querySelector(".ant-switch-handle") as HTMLElement;
  expect(plainSwitch.className).not.toContain("shadow-[inset");
  expect(plainHandle).toHaveClass("shadow-control");
  expect(plainHandle.className).not.toContain("shadow-[0_1px_1px");
});

it("gives the segmented tabs the same well in Pop and keeps the resting shadow elsewhere", () => {
  const options = [
    { value: "light" as const, label: "Light" },
    { value: "dark" as const, label: "Dark" },
  ];
  const pop = renderInTheme(
    "pop",
    <SegmentedControl label="Mode" value="light" onChange={vi.fn()} options={options} />,
  );
  const popTrack = screen.getByRole("radiogroup", { name: "Mode" });
  const popSelected = pop.container.querySelector(".ant-segmented-item-selected") as HTMLElement;
  expect(popTrack.className).toContain("shadow-[inset_0_1px_2px");
  expect(popSelected.className).toContain("shadow-[0_1px_1px");
  expect(popSelected).not.toHaveClass("shadow-control");
  pop.unmount();

  renderInTheme(
    "mytutor",
    <SegmentedControl label="Mode" value="light" onChange={vi.fn()} options={options} />,
  );
  const plainTrack = screen.getByRole("radiogroup", { name: "Mode" });
  const plainSelected = document.querySelector(".ant-segmented-item-selected") as HTMLElement;
  expect(plainTrack.className).not.toContain("shadow-[inset");
  expect(plainSelected).toHaveClass("shadow-control");
  expect(plainSelected.className).not.toContain("shadow-[0_1px_1px");
});

it("leaves the switch's role, name and reported value unchanged in Pop", () => {
  const onChange = vi.fn();
  renderInTheme("pop", <Toggle checked={true} label="Probe" onChange={onChange} />);

  const control = screen.getByRole("switch", { name: "Probe" });
  expect(control.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(control);
  expect(onChange).toHaveBeenCalledWith(false);
});

it("leaves the segmented tabs' roles, names and picking unchanged in Pop", () => {
  const onChange = vi.fn();
  renderInTheme(
    "pop",
    <SegmentedControl
      label="Mode"
      value="light"
      onChange={onChange}
      options={[
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ]}
    />,
  );

  expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
  expect(onChange).toHaveBeenCalledWith("dark");
});
