import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { loadLocaleBundle } from "./helpers/locale-files";

const readWebFile = (...parts: string[]) =>
  readFileSync(path.join(process.cwd(), ...parts), "utf8");

test("runtime RAM and long-term memory use distinct Chinese labels", () => {
  const usage = readWebFile("features", "settings", "components", "MemoryUsageItem.tsx");
  // The runtime merges the core settings catalog and the surface catalogs into app.
  const zh = loadLocaleBundle(process.cwd(), "zh");

  assert.match(usage, /t\("System memory"\)/);
  assert.doesNotMatch(usage, /t\("Memory"\)/);
  assert.equal(zh["System memory"], "内存");
  assert.equal(zh.Memory, "记忆");
});
