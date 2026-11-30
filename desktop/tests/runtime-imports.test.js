const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const desktop = path.resolve(__dirname, "..");
const checker = path.join(desktop, "scripts", "check-runtime-imports.mjs");
const pinnedPostgres = path.join(desktop, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin");

let loaded;
const load = () => (loaded ??= import(pathToFileURL(checker).href));
const lower = values => values.map(value => value.toLowerCase());

/**
 * This is the check that would have caught the 0.0.6 defect: the PostgreSQL package is not
 * self-contained, and a build machine hides that because it has the VC++ redistributable in
 * System32. These tests read the real pinned binaries, not a fixture, so a package update that
 * changes the missing set fails here instead of on a user's clean machine.
 */
test("the PE reader sees the VC++ imports in the pinned PostgreSQL binaries", async () => {
  const { peImports } = await load();
  for (const exe of ["initdb.exe", "pg_ctl.exe", "postgres.exe"]) {
    const imports = lower(peImports(path.join(pinnedPostgres, exe)));
    assert.ok(imports.includes("vcruntime140.dll"), `${exe} imports vcruntime140.dll`);
  }
  // initdb.exe imports icuuc67.dll, and that is where MSVCP140.dll enters the startup path.
  assert.ok(lower(peImports(path.join(pinnedPostgres, "icuuc67.dll"))).includes("msvcp140.dll"));
});

test("the pinned package needs exactly the three VC++ files the app ships", async () => {
  const { findMissingImports } = await load();
  const report = findMissingImports(pinnedPostgres);
  const byFile = new Map(report.map(entry => [entry.file.toLowerCase(), lower(entry.missing)]));

  for (const exe of ["initdb.exe", "pg_ctl.exe", "postgres.exe"]) {
    assert.ok(byFile.get(exe)?.includes("vcruntime140.dll"), `${exe} is missing vcruntime140.dll`);
  }
  assert.ok(byFile.get("icuuc67.dll")?.includes("msvcp140.dll"), "icuuc67.dll is missing msvcp140.dll");

  // prepare-runtime copies msvcp140.dll, vcruntime140.dll and vcruntime140_1.dll beside these
  // binaries. If the package starts importing anything else, this is the line that says so.
  const missing = [...new Set(report.flatMap(entry => lower(entry.missing)))].sort();
  assert.deepEqual(missing, ["msvcp140.dll", "vcruntime140.dll"]);
});

test("an import is satisfied by the file beside it, never by this machine's System32", async () => {
  const { findMissingImports, isSystemDll } = await load();
  assert.equal(isSystemDll("KERNEL32.dll"), true);
  assert.equal(isSystemDll("api-ms-win-crt-runtime-l1-1-0.dll"), true);
  assert.equal(isSystemDll("vcruntime140.dll"), false);
  assert.equal(isSystemDll("msvcp140.dll"), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-imports-"));
  try {
    fs.copyFileSync(path.join(pinnedPostgres, "initdb.exe"), path.join(dir, "initdb.exe"));
    const before = findMissingImports(dir).find(entry => entry.file === "initdb.exe");
    assert.ok(lower(before.missing).includes("vcruntime140.dll"));

    // The real pinned file, not a placeholder: it is a PE image and has to satisfy the import.
    fs.copyFileSync(path.join(desktop, "vendor", "msvc-runtime", "x64", "vcruntime140.dll"), path.join(dir, "VCRUNTIME140.dll"));
    const after = findMissingImports(dir).find(entry => entry.file === "initdb.exe");
    assert.ok(!lower(after.missing).includes("vcruntime140.dll"), "a local copy satisfies the import");
    assert.ok(after.missing.length > 0, "the package DLLs initdb also loads are still missing here");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the build guard exits 1 and names the missing DLL", () => {
  const result = spawnSync(process.execPath, [checker, pinnedPostgres], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /initdb\.exe: missing VCRUNTIME140\.dll/i);
});
