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
