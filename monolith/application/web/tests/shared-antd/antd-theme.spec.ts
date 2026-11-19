import { theme as antdTheme } from "antd";
import { describe, expect, it } from "vitest";
import { antdThemeFor, mytutorAntdTheme } from "@/shared/antd/theme";
import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import {
  MYTUTOR_TOKENS,
  SHARED_TOKENS,
} from "@/shared/design/generated/tokens";

function themeVar(name: keyof typeof MYTUTOR_TOKENS): string {
  const value = MYTUTOR_TOKENS[name];
  if (!value) throw new Error(`missing ${name} in generated tokens`);
  return value.toLowerCase();
}

describe("mytutorAntdTheme", () => {
  it("takes its colours from the mytutor CSS variables", () => {
    const tokens = mytutorAntdTheme.token ?? {};
    expect(String(tokens.colorPrimary).toLowerCase()).toBe(themeVar("--primary"));
    expect(String(tokens.colorText).toLowerCase()).toBe(themeVar("--foreground"));
    expect(String(tokens.colorTextSecondary).toLowerCase()).toBe(themeVar("--muted-foreground"));
    expect(String(tokens.colorBgLayout).toLowerCase()).toBe(themeVar("--background"));
    expect(String(tokens.colorBorder).toLowerCase()).toBe(themeVar("--border"));
    expect(String(tokens.colorSuccess).toLowerCase()).toBe(themeVar("--success"));
    expect(String(tokens.colorWarning).toLowerCase()).toBe(themeVar("--warning"));
  });

  it("uses the mockup radii and the app sans font", () => {
    const tokens = mytutorAntdTheme.token ?? {};
    expect(tokens.borderRadius).toBe(parseInt(SHARED_TOKENS.radii.md, 10));
    expect(tokens.borderRadiusLG).toBe(parseInt(SHARED_TOKENS.radii.xl, 10));
    expect(tokens.fontFamily).toContain("var(--font-body)");
  });

  it("sizes controls for the 36px mockup rhythm", () => {
    const tokens = mytutorAntdTheme.token ?? {};
    expect(tokens.controlHeight).toBe(36);
    expect((mytutorAntdTheme.components?.Button ?? {}).controlHeight).toBe(36);
  });

  it("sizes component tokens for Button, Card, Tabs, Menu and Tag", () => {
    const components = mytutorAntdTheme.components ?? {};
    for (const name of ["Button", "Card", "Tabs", "Menu", "Tag"] as const) {
      expect(components[name], `component token block ${name}`).toBeDefined();
    }
  });
});

describe("antdThemeFor", () => {
  it("uses the light tokens with no algorithm in light mode", () => {
    const config = antdThemeFor("mytutor", "light");
    expect(config.token).toBe(ANTD_THEMES.mytutor.light.token);
    expect(config.algorithm).toBeUndefined();
  });

  it("adds antd's dark algorithm to the dark tokens in dark mode", () => {
    const config = antdThemeFor("pop", "dark");
    expect(config.token).toEqual(ANTD_THEMES.pop.dark?.token);
    expect(config.algorithm).toBe(antdTheme.darkAlgorithm);
  });

  it("falls back to the default theme for an unknown id", () => {
    expect(antdThemeFor("no-such-theme", "light").token).toEqual(ANTD_THEMES.pop.light.token);
  });
});
