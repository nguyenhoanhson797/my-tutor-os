import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// Task 1.5: the auth pages live under the (product) route group. Route groups do
// not change URLs, so each page keeps its path. The old copies under (platform)
// must be gone, or Next reports a duplicate route.
const app = path.resolve(process.cwd(), "app");
const AUTH_PAGES = ["signin", "signup", "verify-email", "invites/[token]"];

test("the auth pages live under the (product) route group", () => {
  for (const page of AUTH_PAGES) {
    assert.equal(existsSync(path.join(app, "(product)", page, "page.tsx")), true, `(product)/${page}`);
  }
});

test("the auth pages are no longer under (platform), so no route is duplicated", () => {
  for (const page of AUTH_PAGES) {
    assert.equal(existsSync(path.join(app, "(platform)", page, "page.tsx")), false, `(platform)/${page}`);
  }
});

test("the (product) layout composes the same shell as the (platform) layout", () => {
  const layout = readFileSync(path.join(app, "(product)", "layout.tsx"), "utf8");
  assert.match(layout, /import \{ ProductAppShell \} from "@\/features\/product-shell\/ProductAppShell"/);
  assert.match(layout, /import \{ AntdProvider \} from "@\/shared\/antd\/AntdProvider"/);
  assert.match(layout, /<ProductAppShell>\{children\}<\/ProductAppShell>/);
});
