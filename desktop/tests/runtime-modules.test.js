const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const desktop = path.resolve(__dirname, "..");
const checker = path.join(desktop, "scripts", "check-runtime-modules.mjs");
const listFile = path.join(desktop, "scripts", "runtime-entry-modules.txt");

let loaded;
const load = () => (loaded ??= import(pathToFileURL(checker).href));

/**
 * The release gate for item 130: a runtime whose lock dropped a lazily imported
 * package (deepagents, reached only when a course build runs) shipped twice
 * because nothing imported it at build time. These tests pin the module list,
 * the missing-runtime failure, and the wiring into both release paths, so
 * removing the gate or an entry fails here instead of on the owner's machine.
 */
test("the entry list names the desktop entries, the course-build path and deepagents itself", async () => {
  const { readModuleList } = await load();
  const modules = readModuleList(listFile);
  for (const expected of [
    "mtos_desktop.api",
    "mtos_desktop.database",
    "mytutoros.app.platform_agent",
    "mytutoros.platform.worker",
    "mytutoros.platform.agent.course_build",
    "mytutoros.platform.agent.deepagents_runner",
    "deepagents",
    "langgraph",
  ]) {
    assert.ok(modules.includes(expected), `${expected} is listed`);
  }
  assert.equal(new Set(modules).size, modules.length, "no duplicate entries");
  for (const name of modules) {
    assert.match(name, /^[A-Za-z_][\w.]*$/, `${name} is a module path, not a comment or value`);
  }
});

test("the list parser ignores comments and blank lines", async () => {
  const { readModuleList } = await load();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-modules-"));
  const file = path.join(tmp, "modules.txt");
  fs.writeFileSync(file, "# comment\n\n  alpha.beta  \n#another\ngamma\n", "utf8");
  assert.deepEqual(readModuleList(file), ["alpha.beta", "gamma"]);
});

test("a runtime without the staged interpreter fails the check instead of passing silently", async () => {
  const { checkRuntimeModules } = await load();
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-noruntime-"));
  assert.throws(() => checkRuntimeModules(empty, listFile), /staged runtime python is missing/);
});

test("both release paths run the checker: after prepare-runtime, and before archiving", () => {
  const release = fs.readFileSync(path.join(desktop, "scripts", "release.ps1"), "utf8");
  const prepareAt = release.indexOf("prepare-runtime");
  const checkAt = release.indexOf("check-runtime-modules.mjs");
  const installerAt = release.indexOf("building the installer");
  assert.ok(prepareAt >= 0 && checkAt > prepareAt, "release.ps1 checks after staging the runtime");
  assert.ok(installerAt > checkAt, "release.ps1 checks before building the installer");
  // Step 2b goes through the helper that decides between a staged tree and an already-staged
  // archive; an unconditional call is what made a fresh full build fail after prepare-runtime
  // had deleted the tree it checked.
  assert.equal(release.match(/check-runtime-modules\.mjs/g)?.length, 1, "the checker is named once, as the helper's argument");
  assert.match(release, /Invoke-StagedRuntimeGate -RuntimeRoot \$runtimeRoot/, "step 2b runs the staged-runtime gate helper");

  const prepare = fs.readFileSync(path.join(desktop, "scripts", "prepare-runtime.mjs"), "utf8");
  assert.match(prepare, /checkRuntimeModules\(runtimeRoot\)/, "prepare-runtime imports the entry modules");
  const checkCall = prepare.indexOf("checkRuntimeModules(runtimeRoot)");
  const archive = prepare.indexOf("await stageArchive()");
  assert.ok(checkCall >= 0 && archive > checkCall, "prepare-runtime checks before stageArchive");
});

const gateHelper = path.join(desktop, "scripts", "staged-runtime-gate.ps1");

/** Run the step 2b helper against a scratch runtime root; returns spawnSync's result. */
function runGate(runtimeRoot, checker) {
  const command = [
    `. '${gateHelper.replace(/'/g, "''")}'`,
    `Invoke-StagedRuntimeGate -RuntimeRoot '${runtimeRoot.replace(/'/g, "''")}' -Desktop '${desktop.replace(/'/g, "''")}' -Checker '${checker.replace(/'/g, "''")}'`,
  ].join("; ");
  return spawnSync("pwsh", ["-NoProfile", "-Command", command], {
    cwd: desktop,
    encoding: "utf8",
    timeout: 60_000,
  });
}

test("step 2b passes a fresh full build whose staged trees were already archived into runtime.7z", () => {
  // prepare-runtime gates the loose tree, writes runtime.7z and deletes python/ and app-src/.
  // Before this fix, release.ps1 ran check-runtime-modules.mjs against runtime/python/python.exe
  // afterwards, which no fresh build can have; the gate must instead accept the archive and say
  // that prepare-runtime gated it before archiving.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-gate-archive-"));
  try {
    fs.writeFileSync(path.join(root, "runtime.7z"), "archive placeholder");
    const result = runGate(root, path.join(desktop, "scripts", "check-runtime-modules.mjs"));
    assert.equal(result.error, undefined, `pwsh could not run: ${result.error}`);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    const output = `${result.stdout}${result.stderr}`;
    assert.match(output, /runtime\.7z is already staged/i);
    assert.match(output, /prepare-runtime gated the entry modules before archiving/i);
    assert.match(output, /skipped/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("step 2b still runs the entry-module gate on a reused extracted runtime tree", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-gate-extracted-"));
  try {
    fs.mkdirSync(path.join(root, "python"), { recursive: true });
    fs.writeFileSync(path.join(root, "python", "python.exe"), "placeholder");
    const marker = path.join(root, "checker-ran.txt");
    const checker = path.join(root, "fake-checker.mjs");
    // Stands in for check-runtime-modules.mjs: records that it ran and fails, so the refusal
    // path is proven too without a staged Python interpreter.
    fs.writeFileSync(
      checker,
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, process.argv[2] || "");\nprocess.exit(1);\n`,
    );
    const result = runGate(root, checker);
    assert.equal(result.error, undefined, `pwsh could not run: ${result.error}`);
    assert.notEqual(result.status, 0, "a failing import check blocks the release");
    assert.match(`${result.stdout}${result.stderr}`, /cannot import a product entry module/);
    assert.equal(fs.readFileSync(marker, "utf8"), root, "the checker ran against the staged runtime root");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("step 2b refuses a runtime that has neither a python tree nor an archive", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-gate-missing-"));
  try {
    const result = runGate(root, path.join(desktop, "scripts", "check-runtime-modules.mjs"));
    assert.equal(result.error, undefined, `pwsh could not run: ${result.error}`);
    assert.notEqual(result.status, 0, "an empty runtime root must not pass silently");
    assert.match(`${result.stdout}${result.stderr}`, /staged runtime is missing/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
