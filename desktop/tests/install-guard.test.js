const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Executable spec mirror of the Option A (CTO decision, item 232) guard in
// desktop/assets/installer.nsh: NSIS at install time is the source of truth;
// this table pins the agreed semantics, and the static checks below tie it to
// the shipped script. The packaged proof (item 233 build session) exercises
// the real installer in each row.

function normalizeInstallPath(value) {
  let result = String(value || "").trim();
  if (result.length >= 2 && result.startsWith('"') && result.endsWith('"')) {
    result = result.slice(1, -1).trim();
  }
  result = result.replaceAll("/", "\\");
  while (result.length > 1 && result.endsWith("\\")) result = result.slice(0, -1);
  return result.toLowerCase();
}

function decideInstallGuard({ silent, existingLocation, targetDir, explicitDir }) {
  if (!silent) return { allow: true, reason: "interactive" };
  if (!normalizeInstallPath(existingLocation)) return { allow: true, reason: "no-existing-install" };
  if (normalizeInstallPath(explicitDir)) return { allow: true, reason: "explicit-dir" };
  if (normalizeInstallPath(existingLocation) === normalizeInstallPath(targetDir)) {
    return { allow: true, reason: "same-directory" };
  }
  return { allow: false, reason: "silent-target-differs-without-explicit-dir" };
}

test("interactive installs are never refused by the guard", () => {
  assert.deepEqual(
    decideInstallGuard({ silent: false, existingLocation: "D:\\mtos\\MyTutorOS", targetDir: "C:\\Apps\\MyTutorOS", explicitDir: "" }),
    { allow: true, reason: "interactive" },
  );
});

test("a silent install with no existing installation is allowed", () => {
  assert.deepEqual(
    decideInstallGuard({ silent: true, existingLocation: "", targetDir: "D:\\mtos\\MyTutorOS", explicitDir: "" }),
    { allow: true, reason: "no-existing-install" },
  );
});

test("same-directory self-update/upgrade is allowed without /D (the auto-update path)", () => {
  assert.deepEqual(
    decideInstallGuard({ silent: true, existingLocation: "D:\\mtos\\MyTutorOS", targetDir: "D:\\mtos\\MyTutorOS", explicitDir: "" }),
    { allow: true, reason: "same-directory" },
  );
});

test("an explicit /D naming a different target is allowed (informed operator, Option A)", () => {
  assert.deepEqual(
    decideInstallGuard({
      silent: true,
      existingLocation: "D:\\mtos\\MyTutorOS",
      targetDir: "D:\\temp\\isolated\\app",
      explicitDir: "D:\\temp\\isolated\\app",
    }),
    { allow: true, reason: "explicit-dir" },
  );
});

test("a silent install to a different target with no /D is refused (item 184 run1 hazard)", () => {
  assert.deepEqual(
    decideInstallGuard({
      silent: true,
      existingLocation: "D:\\mtos\\MyTutorOS",
      targetDir: "C:\\Users\\x\\AppData\\Local\\Programs\\MyTutorOS",
      explicitDir: "",
    }),
    { allow: false, reason: "silent-target-differs-without-explicit-dir" },
  );
});

test("path comparison ignores case, slash direction, trailing separators and quote pairs", () => {
  assert.deepEqual(
    decideInstallGuard({
      silent: true,
      existingLocation: '"D:\\mtos\\MyTutorOS\\"',
      targetDir: "d:/mtos/mytutoros",
      explicitDir: "",
    }),
    { allow: true, reason: "same-directory" },
  );
});

test("blank or whitespace explicit-dir counts as no explicit /D", () => {
  const verdict = decideInstallGuard({
    silent: true,
    existingLocation: "D:\\mtos\\MyTutorOS",
    targetDir: "D:\\elsewhere\\MyTutorOS",
    explicitDir: "   ",
  });
  assert.equal(verdict.allow, false);
});

test("the shipped NSIS include implements the guard at the customInit hook", () => {
  const nsh = fs.readFileSync(path.join(__dirname, "..", "assets", "installer.nsh"), "utf8");
  for (const token of [
    "!macro customInit",
    "${Silent}",
    "HKCU",
    "HKLM",
    "InstallLocation",
    "GetDParameter",
    "$0 != $INSTDIR",
    "SetErrorLevel 1",
    "Abort",
  ]) {
    assert.ok(nsh.includes(token), `installer.nsh missing token: ${token}`);
  }
});

test("electron-builder wires the guard include and keeps it out of the shipped asar", () => {
  const yml = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  assert.ok(yml.includes("include: installer.nsh"), "nsis.include must name installer.nsh");
  assert.ok(yml.includes("!assets/installer.nsh"), "installer.nsh must be excluded from app files");
});
