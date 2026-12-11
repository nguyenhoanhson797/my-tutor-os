const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const desktop = path.resolve(__dirname, "..");
const script = path.join(desktop, "scripts", "prepare-runtime.mjs");

/**
 * The staging helpers the pre-merge gate loads when a diff touches desktop/. A build is a
 * seven-minute job the gate does not run, so the script must be importable without starting one:
 * this file fails when a helper is renamed or the file stops parsing, before a release build does.
 */
const STAGING_HELPERS = [
  "stageWeb",
  "stagePostgres",
  "stageMailpit",
  "stagePython",
  "stageAppSource",
  "stageArchive",
  "migrationHead",
  "googleClientId",
];

test("prepare-runtime.mjs parses", () => {
  const checked = spawnSync(process.execPath, ["--check", script], { encoding: "utf8", windowsHide: true });
  assert.equal(checked.status, 0, checked.stderr);
});

test("the staging helpers load on import, without building", async () => {
  const module = await import(pathToFileURL(script).href);
  const missing = STAGING_HELPERS.filter(name => typeof module[name] !== "function");
  assert.deepEqual(missing, [], `missing staging helpers: ${missing.join(", ")}`);
});

test("the build's marketplace address: unset is off, https or loopback http is kept, anything else stops the build", async () => {
  const module = await import(pathToFileURL(script).href);
  assert.equal(module.buildMarketplace({}), "", "unset: the build has the marketplace off");
  assert.equal(module.buildMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: "   " }), "", "blank is unset");
  assert.equal(module.buildMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: "http://127.0.0.1:8000" }), "http://127.0.0.1:8000");
  assert.equal(module.buildMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: "https://market.example/api/v1/" }), "https://market.example");
  for (const [raw, problem] of [["http://market.example", "insecure"], ["ftp://market.example", "invalid"], ["not a url", "invalid"]]) {
    assert.throws(() => module.buildMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: raw }), new RegExp(`is ${problem}`), raw);
  }
});

test("--skip-web keeps the address the web build was made with, and refuses a different one", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-prepare-runtime-"));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ marketplace_url: "http://127.0.0.1:8000" }));
  const previous = process.env.MYTUTOROS_RUNTIME_DIR;
  process.env.MYTUTOROS_RUNTIME_DIR = dir;
  try {
    // A fresh module instance, so runtimeRoot is read from the variable set above.
    const module = await import(`${pathToFileURL(script).href}?reuse=${Date.now()}`);
    assert.equal(module.reusedMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: "http://127.0.0.1:8000" }), "http://127.0.0.1:8000");
    assert.throws(() => module.reusedMarketplace({}), /rerun without --skip-web/, "unset now, set when built: refused");
    assert.throws(() => module.reusedMarketplace({ NEXT_PUBLIC_MARKETPLACE_URL: "http://127.0.0.1:9000" }), /rerun without --skip-web/);
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_RUNTIME_DIR;
    else process.env.MYTUTOROS_RUNTIME_DIR = previous;
  }
});
