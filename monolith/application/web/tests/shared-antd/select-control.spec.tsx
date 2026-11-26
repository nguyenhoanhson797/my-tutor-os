import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select } from "@/shared/ui/Select";

const theme = vi.hoisted(() => ({ themeId: "pop", resolvedMode: "light" as "light" | "dark" }));
vi.mock("@/shared/design", () => ({ useTheme: () => theme }));

afterEach(() => cleanup());

const options = [
  { value: "beginner", label: "Beginner" },
  { value: "advanced", label: "Advanced" },
];

function emittedCss(): string {
  return Array.from(document.querySelectorAll("style"))
    .map(style => style.textContent ?? "")
    .join("\n");
}

describe("Select", () => {
  it("is one combobox with the given accessible name, and reports the picked value", () => {
    theme.resolvedMode = "light";
    const onChange = vi.fn();
    render(<Select label="Level" value="beginner" onChange={onChange} options={options} />);
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Level" }));
    fireEvent.click(screen.getByTitle("Advanced"));
    expect(onChange).toHaveBeenCalledWith("advanced");
  });

  // The failure this pins: a field mounted outside AntdProvider painting antd's light defaults on a dark surface.
  it("takes the active theme's dark antd tokens in dark modes, and leaves light output alone", () => {
    theme.themeId = "pop";
    theme.resolvedMode = "light";
    const { unmount } = render(<Select label="Level" value="beginner" onChange={() => {}} options={options} />);
    const light = emittedCss();
    // Guards the dark assertion below: antd's light default must be visible in this format first.
    expect(light).toContain("--ant-color-bg-container:#ffffff");
    unmount();
    cleanup();
    for (const style of document.querySelectorAll("style")) style.remove();

    theme.resolvedMode = "dark";
    render(<Select label="Level" value="beginner" onChange={() => {}} options={options} />);
    const dark = emittedCss();
    expect(dark).not.toBe(light);
    expect(dark).not.toContain("--ant-color-bg-container:#ffffff");
  });
});
