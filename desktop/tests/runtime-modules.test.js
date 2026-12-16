const { test } = require("node:test");
const assert = require("node:assert/strict");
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

  const prepare = fs.readFileSync(path.join(desktop, "scripts", "prepare-runtime.mjs"), "utf8");
  assert.match(prepare, /checkRuntimeModules\(runtimeRoot\)/, "prepare-runtime imports the entry modules");
  const checkCall = prepare.indexOf("checkRuntimeModules(runtimeRoot)");
  const archive = prepare.indexOf("await stageArchive()");
  assert.ok(checkCall >= 0 && archive > checkCall, "prepare-runtime checks before stageArchive");
});
