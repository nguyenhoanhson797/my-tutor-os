import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select } from "@/shared/ui/Select";

afterEach(() => cleanup());

const options = [
  { value: "beginner", label: "Beginner" },
  { value: "advanced", label: "Advanced" },
];

describe("Select", () => {
  it("is one combobox with the given accessible name, and reports the picked value", () => {
    const onChange = vi.fn();
    render(<Select label="Level" value="beginner" onChange={onChange} options={options} />);
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Level" }));
    fireEvent.click(screen.getByTitle("Advanced"));
    expect(onChange).toHaveBeenCalledWith("advanced");
  });

  it("moves through options with the keyboard and chooses the active one", () => {
    const onChange = vi.fn();
    render(<Select label="Level" value="beginner" onChange={onChange} options={options} />);
    const trigger = screen.getByRole("combobox", { name: "Level" });

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("advanced");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  // The failure this pins: a field mounted outside AntdProvider painting antd's light
  // defaults (or injecting antd tokens) instead of using the active theme's design tokens.
  it("uses design-token classes and never injects antd tokens", () => {
    for (const style of document.querySelectorAll("style")) style.remove();
    render(<Select label="Level" value="beginner" onChange={() => {}} options={options} />);
    const trigger = screen.getByRole("combobox", { name: "Level" });
    expect(trigger.closest(".ant-select")).not.toBeNull();
    expect(document.querySelectorAll("style")).toHaveLength(0);
    const css = Array.from(document.querySelectorAll("style"))
      .map((style) => style.textContent ?? "")
      .join("\n");
    expect(css).not.toContain("--ant-");
  });

  // The shared control and compat select must not drag antd's runtime into everyday routes.
  it("is implemented on the antd-free compat bridge", () => {
    const source = readFileSync(path.resolve(process.cwd(), "shared/ui/Select.tsx"), "utf8");
    expect(source).toContain('from "./antd-compat/select"');
    expect(source).not.toMatch(/from\s+["'](?:antd|@\/shared\/antd)/);
    const compat = readFileSync(
      path.resolve(process.cwd(), "shared/ui/antd-compat/select.tsx"),
      "utf8",
    );
    expect(compat).not.toMatch(/from\s+["'](?:antd|@\/shared\/antd)/);
  });
});
