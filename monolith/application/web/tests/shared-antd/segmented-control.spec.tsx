import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SegmentedControl } from "@/shared/ui/controls";

afterEach(() => cleanup());

describe("SegmentedControl", () => {
  it("renders a labelled native radio group and reports the picked option", () => {
    const onChange = vi.fn();
    render(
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

    const group = screen.getByRole("radiogroup", { name: "Mode" });
    expect(group).toHaveClass("ant-segmented");
    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
    const dark = screen.getByRole("radio", { name: "Dark" });
    expect(dark).not.toBeChecked();

    fireEvent.click(dark);
    expect(onChange).toHaveBeenCalledWith("dark");
  });

  it("paints the selected item with design tokens instead of antd CSS variables", () => {
    for (const style of document.querySelectorAll("style")) style.remove();
    render(
      <SegmentedControl
        label="Mode"
        value="dark"
        onChange={() => {}}
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />,
    );

    const selected = document.querySelector(".ant-segmented-item-selected");
    expect(selected).not.toBeNull();
    expect(selected).toHaveClass("bg-card", "text-foreground");
    expect(document.querySelector(".ant-segmented")?.className).toContain("bg-muted");
    expect(document.querySelectorAll("style")).toHaveLength(0);
  });

  // The failure this pins: the control must not drag antd's runtime into everyday routes.
  it("is implemented without antd or the antd compatibility barrel", () => {
    const source = readFileSync(path.resolve(process.cwd(), "shared/ui/controls.tsx"), "utf8");
    expect(source).not.toMatch(/from\s+["'](?:antd|@\/shared\/ui\/antd|@\/shared\/antd)/);
    expect(source).not.toContain("--ant-");
  });
});
