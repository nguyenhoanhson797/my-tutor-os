import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { Switch as AntdSwitch } from "antd";
import { describe, expect, it } from "vitest";
import { AntdProvider } from "@/shared/antd/AntdProvider";
import { Switch } from "@/shared/ui/antd";
import { ROLES } from "@/shared/design/generated/tokens";

function injectedStyles(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((node) => node.textContent ?? "")
    .join("\n")
    .toLowerCase();
}

// Daily routes render the antd-free compat controls, which take their colours
// from design tokens. The real AntdProvider stays for heavy admin surfaces and
// these probes; it must still bridge the active theme's brand to real antd.
describe("settings antd scope", () => {
  it("gives a real antd Switch the active theme's brand instead of antd's default blue", async () => {
    render(
      <AntdProvider>
        <AntdSwitch checked aria-label="Probe" />
      </AntdProvider>,
    );

    expect(await screen.findByRole("switch", { name: "Probe" })).toBeInTheDocument();
    // antd emits its whole default palette as variables, so only the resolved primary
    // tells a themed control from one that fell back to antd's default (#1677ff).
    await waitFor(() => {
      const primary = /--ant-color-primary:\s*(#[0-9a-f]{3,8})/.exec(injectedStyles());
      expect(primary?.[1]).toBe(ROLES.brand.toLowerCase());
    });
  });

  it("renders the settings compat Switch with design tokens instead of antd", () => {
    // Real antd's stylesheet survives unmount in the document head; isolate the
    // token-only assertion from any styles another test injected.
    for (const style of document.querySelectorAll("style")) style.remove();

    const { container } = render(<Switch checked aria-label="Probe" />);
    const control = screen.getByRole("switch", { name: "Probe" });
    expect(control).toBeChecked();
    expect(control).toHaveClass("ant-switch-checked", "bg-primary");
    expect(container.querySelector(".ant-switch-handle")).toHaveClass("bg-card");
    expect(document.querySelectorAll("style")).toHaveLength(0);
  });

  it("does not compose AntdProvider around the settings routes", () => {
    const layout = readFileSync(
      path.resolve(process.cwd(), "app/(settings)/layout.tsx"),
      "utf8",
    );
    expect(layout).not.toContain("AntdProvider");
    expect(layout).toContain("<ProductAppShell>");
    const shell = readFileSync(
      path.resolve(process.cwd(), "features/settings/components/SettingsMain.tsx"),
      "utf8",
    );
    expect(shell).not.toMatch(/SettingsAntdScope/);
  });
});
