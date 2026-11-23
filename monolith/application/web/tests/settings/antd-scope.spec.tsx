import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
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

// Settings now lives inside the product shell's AntdProvider. Without that
// composition antd paints its own default blue on every kit Switch and Select
// in every theme — the failure the old local SettingsAntdScope guarded against.
describe("settings antd scope", () => {
  it("gives an antd Switch the active theme's brand instead of antd's default blue", () => {
    render(
      <AntdProvider>
        <Switch checked aria-label="Probe" />
      </AntdProvider>,
    );

    // antd emits its whole default palette as variables, so only the resolved primary
    // tells a themed control from one that fell back to antd's default (#1677ff).
    const primary = /--ant-color-primary:\s*(#[0-9a-f]{3,8})/.exec(injectedStyles());
    expect(primary?.[1]).toBe(ROLES.brand.toLowerCase());
  });

  it("composes the shell's AntdProvider around the settings routes", () => {
    const layout = readFileSync(
      path.resolve(process.cwd(), "app/(settings)/layout.tsx"),
      "utf8",
    );
    expect(layout).toMatch(/<AntdProvider>\s*<ProductAppShell>/);
    const shell = readFileSync(
      path.resolve(process.cwd(), "features/settings/components/SettingsMain.tsx"),
      "utf8",
    );
    expect(shell).not.toMatch(/SettingsAntdScope/);
  });
});