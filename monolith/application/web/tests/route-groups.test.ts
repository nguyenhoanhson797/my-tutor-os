import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// The auth and legal pages live under the bare (public) route group. Route groups
// do not change URLs, so each page keeps its path. Those routes must paint without
// the product shell, a session gate or antd, so they cannot sit under (product).
const app = path.resolve(process.cwd(), "app");
const PUBLIC_PAGES = ["signin", "signup", "verify-email", "privacy", "terms", "licenses"];
const INVITE_PAGE = "invites/[token]";

test("the auth and legal pages live under the bare (public) route group", () => {
  for (const page of PUBLIC_PAGES) {
    assert.equal(existsSync(path.join(app, "(public)", page, "page.tsx")), true, `(public)/${page}`);
  }
  assert.equal(
    existsSync(path.join(app, "(product)", INVITE_PAGE, "page.tsx")),
    true,
    `(product)/${INVITE_PAGE}`,
  );
});

test("the public pages are no longer under (platform) or (product), so no route is duplicated", () => {
  for (const page of PUBLIC_PAGES) {
    assert.equal(existsSync(path.join(app, "(platform)", page, "page.tsx")), false, `(platform)/${page}`);
    assert.equal(existsSync(path.join(app, "(product)", page, "page.tsx")), false, `(product)/${page}`);
  }
  assert.equal(
    existsSync(path.join(app, "(public)", INVITE_PAGE, "page.tsx")),
    false,
    `(public)/${INVITE_PAGE}`,
  );
});

test("the (public) layout is a bare main landmark without shell, session or antd", () => {
  const layout = readFileSync(path.join(app, "(public)", "layout.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  // Comments explain the bare contract and may name AntdProvider; only code matters.
  assert.doesNotMatch(layout, /ProductAppShell|SessionProvider|AntdProvider/);
  assert.doesNotMatch(layout, /from ["']antd["']/);
  assert.match(layout, /<main[^>]*id="platform-main"/);
});

test("every everyday route group composes ProductAppShell without mounting AntdProvider", () => {
  for (const group of ["(product)", "(platform)", "(create)", "(settings)"]) {
    const layout = readFileSync(path.join(app, group, "layout.tsx"), "utf8");
    assert.match(
      layout,
      /import \{ ProductAppShell \} from "@\/features\/product-shell\/ProductAppShell"/,
      group,
    );
    assert.match(layout, /<ProductAppShell>\{children\}<\/ProductAppShell>/, group);
    assert.doesNotMatch(layout, /AntdProvider/, group);
    assert.doesNotMatch(layout, /DiscoverShell/, group);
  }
});

test("the market layout mounts the lightweight DiscoverShell", () => {
  const layout = readFileSync(path.join(app, "(market)", "layout.tsx"), "utf8");
  assert.match(
    layout,
    /import \{ DiscoverShell \} from "@\/features\/product-shell\/ProductAppShell"/,
  );
  assert.match(layout, /<DiscoverShell>\{children\}<\/DiscoverShell>/);
  assert.doesNotMatch(layout, /AntdProvider|SessionProvider/);
});

test("the (admin) layout keeps mounting the lazy AntdProvider for real antd surfaces", () => {
  const layout = readFileSync(path.join(app, "(admin)", "layout.tsx"), "utf8");
  assert.match(layout, /import \{ AntdProvider \} from "@\/shared\/antd\/AntdProvider"/);
  assert.match(layout, /<AntdProvider>/);
});

test("route budgets stay at the published constants", () => {
  const source = readFileSync(path.resolve(process.cwd(), "scripts/route_budgets.mjs"), "utf8");
  const rows = new Map<string, number>();
  for (const match of source.matchAll(
    /\{\s*route:\s*"([^"]+)",[^}]*?budgetKb:\s*([0-9_]+)\s*\}/g,
  )) {
    rows.set(match[1], Number(match[2].replaceAll("_", "")));
  }
  assert.deepEqual(
    [...rows.entries()],
    [
      ["/learn/today", 214],
      ["/learn/courses/[enrollmentId]/lessons/[lessonId]", 321],
      ["/settings/[section]", 117],
      ["/discover", 45],
      ["/create/courses/[courseId]/[tab]", 1230],
      ["/learn/courses", 37],
      ["/learn/progress", 15],
      ["/learn/planner", 65],
    ],
  );
  const shell = /const ROOT_SHELL_BUDGET_KB\s*=\s*([0-9_]+)\s*;/.exec(source);
  assert.equal(Number(shell?.[1]?.replaceAll("_", "")), 1369);
});
