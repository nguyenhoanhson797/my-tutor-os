import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_THEME_ID,
  LAYOUT,
  ROLE_VARS,
  SHARED_TOKENS,
  THEMES,
  THEME_IDS,
} from "@/shared/design/generated/tokens";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.resolve(root, file), "utf8");

const css = read("shared/design/generated/tokens.css");
const tokensTs = read("shared/design/generated/tokens.ts");
const antdTs = read("shared/design/generated/antd-themes.ts");
const tailwindTs = read("shared/design/generated/tailwind-theme.cjs");
const tokensJson = JSON.parse(read("shared/design/generated/tokens.json")) as {
  defaultTheme: string;
  themes: Record<
    string,
    {
      id: string;
      roles: Record<string, string>;
      cssVars: Record<string, string>;
      dark: { roles: Record<string, string>; cssVars: Record<string, string> } | null;
    }
  >;
  contrastPairs: Array<{ kind?: string; fg: string; bg?: string; gradient?: string; min: number; role: string }>;
  shared: typeof SHARED_TOKENS;
};
const globals = read("app/globals.css");

function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(match, `expected a 6-digit hex colour, got "${hex}"`);
  const channels = [0, 2, 4].map(offset => {
    const value = parseInt(match[1].slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return (light + 0.05) / (dark + 0.05);
}

function cssBlock(selectorPattern: RegExp): string {
  const start = css.search(selectorPattern);
  assert.ok(start >= 0, `missing CSS block for ${selectorPattern}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

test("the default theme is the generated default", () => {
  assert.equal(tokensJson.defaultTheme, DEFAULT_THEME_ID);
  assert.equal(DEFAULT_THEME_ID, "pop");
  assert.deepEqual([...THEME_IDS], Object.keys(THEMES));
});

test("the CSS default theme is pop: bare :root plus its own data-theme, other themes are not defaults", () => {
  // The first selector that names data-theme opens the theme section; it must be the default block.
  const firstThemed = /^[^\n{}]*data-theme[^\n{}]*\{/m.exec(css)?.[0].trim();
  assert.equal(firstThemed, ':root, :root[data-theme="pop"] {');
  assert.ok(
    css.includes(':root[data-mode="dark"]:not([data-theme]), :root[data-theme="pop"][data-mode="dark"] {'),
    "the default dark block selector is missing",
  );
  // mytutor selects by data-theme only; it must not take the bare :root default.
  assert.ok(css.includes(':root[data-theme="mytutor"] {'), "mytutor block must select by data-theme");
  assert.doesNotMatch(css, /:root, :root\[data-theme="mytutor"\]/);
  assert.doesNotMatch(
    css,
    /:root\[data-mode="dark"\]:not\(\[data-theme\]\), :root\[data-theme="mytutor"\]/,
  );
});

test("every built-in theme ships a dark set", () => {
  for (const id of THEME_IDS) {
    const typed = THEMES[id] as unknown as { hasDark: boolean; dark: unknown };
    assert.equal(typed.hasDark, true, `${id} hasDark`);
    assert.ok(typed.dark, `${id} typed dark set`);
    assert.ok(tokensJson.themes[id].dark, `${id} generated dark set`);
  }
});

test("every theme publishes every semantic role in CSS and in the typed record", () => {
  for (const [id, theme] of Object.entries(tokensJson.themes)) {
    const typed = THEMES[id as keyof typeof THEMES] as unknown as {
      roles: Record<string, string>;
      dark: { roles: Record<string, string> } | null;
    };
    assert.ok(theme.dark, `${id} has no dark set`);
    const modes = [
      { mode: "light", roles: theme.roles, typedRoles: typed.roles, selector: `\\[data-theme="${id}"\\] \\{` },
      {
        mode: "dark",
        roles: theme.dark.roles,
        typedRoles: typed.dark?.roles ?? {},
        selector: `\\[data-theme="${id}"\\]\\[data-mode="dark"\\] \\{`,
      },
    ];
    for (const { mode, roles, typedRoles, selector } of modes) {
      const block = cssBlock(new RegExp(selector));
      for (const [role, value] of Object.entries(roles)) {
        const cssVar = ROLE_VARS[role as keyof typeof ROLE_VARS];
        assert.ok(cssVar, `${id}.${role} has no CSS variable`);
        assert.match(
          block,
          new RegExp(
            `${cssVar.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
          ),
          `${id}/${mode} CSS is missing ${role}=${value}`,
        );
        assert.equal(
          typedRoles[role],
          value,
          `${id}/${mode} typed role ${role} differs from the generated JSON`,
        );
      }
    }
  }
});

test("generated artifacts are consistently stamped with every theme id", () => {
  for (const id of THEME_IDS) {
    assert.match(tokensTs, new RegExp(`"${id}"`));
    assert.match(antdTs, new RegExp(`"${id}"`));
    assert.match(css, new RegExp(`data-theme="${id}"`));
  }
});

test("legacy aliases exist and never self-reference", () => {
  const aliases = [
    "--background",
    "--foreground",
    "--card",
    "--primary",
    "--muted",
    "--accent",
    "--border",
    "--success",
    "--warning",
    "--violet",
    "--teal",
    "--gradient-hero",
  ];
  for (const alias of aliases) {
    assert.match(css, new RegExp(`${alias}:`), `missing legacy alias ${alias}`);
  }
  assert.doesNotMatch(css, /(--[\w-]+):\s*var\(\1\)/, "self-referential CSS variable");
});

test("each theme block defines the shape variables that left the shared scale", () => {
  for (const id of THEME_IDS) {
    const block = cssBlock(new RegExp(`\\[data-theme="${id}"\\]`));
    for (const name of ["--radius-card", "--radius-control", "--shadow-card", "--shadow-raised"]) {
      assert.match(block, new RegExp(`${name}:`), `${id} is missing ${name}`);
    }
  }
});

test("every contrast pair passes in every theme, in light and dark", () => {
  for (const [id, theme] of Object.entries(tokensJson.themes)) {
    assert.ok(theme.dark, `${id} has no dark set`);
    const modes = { light: theme.roles, dark: theme.dark.roles };
    for (const [mode, roles] of Object.entries(modes)) {
      for (const pair of tokensJson.contrastPairs) {
        const fg = roles[pair.fg];
        if (pair.kind === "gradient") {
          // Gradient pairs are sampled against the gradient stops by theme-validate, which runs in
          // tokens:build and in the vitest suite. The stops are not in tokens.json, so here only the
          // text role's presence per mode is checked.
          assert.ok(fg, `${id}/${mode}: missing role for ${pair.role}`);
          continue;
        }
        const bg = roles[pair.bg ?? ""];
        assert.ok(fg && bg, `${id}/${mode}: missing role for ${pair.role}`);
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= pair.min,
          `${id}/${mode}: ${pair.role} is ${ratio.toFixed(2)}:1, below ${pair.min}:1 (${fg} on ${bg})`,
        );
      }
    }
  }
});

test("layout landmarks match the mockups", () => {
  assert.equal(LAYOUT.topbarHeight, "64px");
  assert.equal(LAYOUT.subnavHeight, "44px");
  assert.equal(LAYOUT.railWidth, "320px");
  assert.equal(LAYOUT.gutter, "24px");
  assert.equal(LAYOUT.marketFiltersWidth, "220px");
  assert.equal(LAYOUT.marketRailWidth, "300px");
  assert.equal(LAYOUT.studioOutlineWidth, "260px");
  assert.equal(LAYOUT.studioCanvasWidth, "760px");
  assert.equal(LAYOUT.studioInspectorWidth, "320px");
});

test("radii and type scale match the mockups", () => {
  assert.deepEqual(THEMES.mytutor.shape.radius, { chip: 8, control: 10, card: 16, panel: 20, nav: 10 });
  assert.deepEqual(SHARED_TOKENS.typography.fontSize["3xl"], [
    "30px",
    "36px",
    "-0.02em",
  ]);
});

test("the brand is violet in both themes", () => {
  assert.equal(tokensJson.themes.mytutor.roles.brand, "#7c3aed");
  assert.equal(tokensJson.themes["mytutor-contrast"].roles.brand, "#5b21b6");
});

test("tailwind consumes the generated theme", () => {
  assert.match(tailwindTs, /--color-brand/);
  assert.match(tailwindTs, /--radius-xl/);
  assert.match(tailwindTs, /--shadow-card/);
  assert.match(tailwindTs, /gradient-hero/);
  assert.match(tailwindTs, /gradient-brand/);
  assert.match(tailwindTs, /soft-border/);
});

test("tailwind exposes the theme-owned radius, shadow, font, pattern and text utilities", () => {
  const expected = [
    /"chip": "var\(--radius-chip\)"/,
    /"panel": "var\(--radius-panel\)"/,
    /"control-hover": "var\(--shadow-control-hover\)"/,
    /"control-active": "var\(--shadow-control-active\)"/,
    /"page-pattern": "var\(--page-pattern\)"/,
    /"pattern": "var\(--page-pattern-size\) var\(--page-pattern-size\)"/,
    /"brand-text": "color-mix/,
    /"display": \[\s*"var\(--font-display\)"/,
    /"reading": \[\s*"var\(--font-reading\)"/,
  ];
  for (const pattern of expected) assert.match(tailwindTs, pattern, `missing ${pattern}`);
});

test("globals imports the generated token stylesheet", () => {
  assert.match(globals, /@import "\.\.\/shared\/design\/generated\/tokens\.css"/);
});

test("reduced-motion and keyboard focus policies are global", () => {
  assert.match(globals, /prefers-reduced-motion:\s*reduce/);
  assert.match(globals, /:focus-visible/);
  assert.match(css, /--motion-fast:\s*120ms/);
  assert.match(css, /--motion-base:\s*180ms/);
  assert.match(css, /--motion-slow:\s*240ms/);
});
