import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const localRequire = createRequire(__filename);
const configPath = path.join(process.cwd(), "next.config.js");

function loadConfig(): {
  env: Record<string, string>;
} {
  delete localRequire.cache[localRequire.resolve(configPath)];
  return localRequire(configPath);
}

test("the web build carries a version, a commit and a build time", () => {
  delete process.env.MYTUTOROS_BUILD_COMMIT;
  delete process.env.GIT_COMMIT;
  delete process.env.SOURCE_VERSION;

  const config = loadConfig();

  assert.ok(config.env.NEXT_PUBLIC_APP_VERSION, "the product version is baked in");
  assert.match(config.env.NEXT_PUBLIC_BUILD_COMMIT, /^[0-9a-f]{7,40}$|^$/);
  assert.ok(
    !Number.isNaN(Date.parse(config.env.NEXT_PUBLIC_BUILD_TIME)),
    "the build time is an ISO timestamp",
  );
});

test("a packaged build can pass its commit without a .git folder", () => {
  process.env.MYTUTOROS_BUILD_COMMIT = "abc1234def56";

  try {
    const config = loadConfig();
    assert.equal(config.env.NEXT_PUBLIC_BUILD_COMMIT, "abc1234def56");
  } finally {
    delete process.env.MYTUTOROS_BUILD_COMMIT;
  }
});
