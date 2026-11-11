import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SettingsAntdScope } from "@/features/settings/components/SettingsAntdScope";
import { Switch } from "@/shared/ui/antd";
import { ROLES } from "@/shared/design/generated/tokens";

function injectedStyles(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((node) => node.textContent ?? "")
    .join("\n")
    .toLowerCase();
}

// Settings sits outside AntdProvider, so without the scope antd paints its own
// default blue on every kit Switch and Select in every theme.
describe("SettingsAntdScope", () => {
  it("gives an antd Switch the active theme's brand instead of antd's default blue", () => {
    render(
      <SettingsAntdScope>
        <Switch checked aria-label="Probe" />
      </SettingsAntdScope>,
    );

    // antd emits its whole default palette as variables, so only the resolved primary
    // tells a themed control from one that fell back to antd's default (#1677ff).
    const primary = /--ant-color-primary:\s*(#[0-9a-f]{3,8})/.exec(injectedStyles());
    expect(primary?.[1]).toBe(ROLES.brand.toLowerCase());
  });

  it("is mounted around the settings shell", () => {
    const shell = readFileSync(
      path.resolve(process.cwd(), "features/settings/components/SettingsMain.tsx"),
      "utf8",
    );
    expect(shell).toMatch(/<SettingsAntdScope>\s*<SettingsShell>/);
  });
});
