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
  assert.doesNotMatch(layout, /ProductAppShell|SessionProvider|AntdProvider/);
  assert.doesNotMatch(layout, /from ["']antd["']/);
  assert.match(layout, /<main[^>]*id="platform-main"/);
});

test("the (product) layout composes the same shell as the (platform) layout", () => {
  const layout = readFileSync(path.join(app, "(product)", "layout.tsx"), "utf8");
  assert.match(layout, /import \{ ProductAppShell \} from "@\/features\/product-shell\/ProductAppShell"/);
  assert.match(layout, /import \{ AntdProvider \} from "@\/shared\/antd\/AntdProvider"/);
  assert.match(layout, /<ProductAppShell>\{children\}<\/ProductAppShell>/);
});
