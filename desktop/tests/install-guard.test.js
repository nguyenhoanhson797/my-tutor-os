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

// Template-resolution mirror (electron-builder assistedInstaller.nsh initMultiUser +
// multiUser.nsh setInstallModePerUser/setInstallModePerAllUsers): the template resolves
// $INSTDIR before customInit runs - to the recorded InstallLocation in the selected
// scope (HKCU per-user, HKLM per-machine) when a record exists there, else the scope
// default - and an explicit /D= overrides both. Mode selection: /allusers forces
// per-machine, /currentuser forces per-user, a lone record selects its scope, and
// otherwise (no record, or both) the assisted default is per-user (this app sets no
// INSTALL_MODE_PER_ALL_USERS_DEFAULT). Consequence for the guard above, which compares
// the recorded location against resolved $INSTDIR: in single-record shapes they are
// equal by construction, so a silent install is a same-directory install and exits 0
// on success - the behaviour electron-updater same-dir updates and legitimate silent
// in-place installs rely on. The guard only refuses cross-scope shapes (e.g. an HKCU
// record with a silent /allusers install resolving per-machine). Packaged evidence
// (2026-12-12 Sandbox mini-runs on pin 461d4b4b): single-record /S shapes installed
// into the recorded directory (marker intact, app files alongside); the cross-scope
// /S /allusers shape refused with exit 1 and the recorded directory untouched. A
// future packaged refusal row must seed the cross-scope shape and assert the recorded
// directory's file count, since marker-contents checks alone cannot distinguish a
// refusal from a same-directory install into it.
function resolveTemplateInstDir({ recordedUserDir, recordedMachineDir, explicitDir, defaultUserDir, defaultMachineDir, forceAllUsers = false, forceCurrentUser = false }) {
  let mode;
  if (forceAllUsers) mode = "machine";
  else if (forceCurrentUser) mode = "user";
  else if (normalizeInstallPath(recordedUserDir) && !normalizeInstallPath(recordedMachineDir)) mode = "user";
  else if (!normalizeInstallPath(recordedUserDir) && normalizeInstallPath(recordedMachineDir)) mode = "machine";
  else mode = "user";
  const resolved = mode === "machine"
    ? (recordedMachineDir || defaultMachineDir)
    : (recordedUserDir || defaultUserDir);
  return explicitDir || resolved;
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

test("template resolution snaps $INSTDIR to the recorded dir in single-record shapes (same-directory allow)", () => {
  const defaults = {
    defaultUserDir: "C:\\Users\\x\\AppData\\Local\\Programs\\MyTutorOS",
    defaultMachineDir: "C:\\Program Files\\MyTutorOS",
    explicitDir: "",
  };
  const userResolved = resolveTemplateInstDir({ ...defaults, recordedUserDir: "D:\\mtos\\MyTutorOS", recordedMachineDir: "" });
  assert.equal(userResolved, "D:\\mtos\\MyTutorOS");
  assert.deepEqual(
    decideInstallGuard({ silent: true, existingLocation: "D:\\mtos\\MyTutorOS", targetDir: userResolved, explicitDir: "" }),
    { allow: true, reason: "same-directory" },
  );
  const machineResolved = resolveTemplateInstDir({ ...defaults, recordedUserDir: "", recordedMachineDir: "C:\\CanaryOld" });
  assert.equal(machineResolved, "C:\\CanaryOld");
  assert.deepEqual(
    decideInstallGuard({ silent: true, existingLocation: "C:\\CanaryOld", targetDir: machineResolved, explicitDir: "" }),
    { allow: true, reason: "same-directory" },
  );
});

test("cross-scope shape is the true refusal shape (HKCU record, silent /allusers, no /D)", () => {
  const resolved = resolveTemplateInstDir({
    recordedUserDir: "C:\\CanaryHKCU",
    recordedMachineDir: "",
    explicitDir: "",
    defaultUserDir: "C:\\Users\\x\\AppData\\Local\\Programs\\MyTutorOS",
    defaultMachineDir: "C:\\Program Files\\MyTutorOS",
    forceAllUsers: true,
  });
  assert.equal(resolved, "C:\\Program Files\\MyTutorOS");
  assert.deepEqual(
    decideInstallGuard({ silent: true, existingLocation: "C:\\CanaryHKCU", targetDir: resolved, explicitDir: "" }),
    { allow: false, reason: "silent-target-differs-without-explicit-dir" },
  );
});

test("the refusal branch sets a non-zero error level BEFORE Abort (packaged refusal exits 1)", () => {
  const nsh = fs.readFileSync(path.join(__dirname, "..", "assets", "installer.nsh"), "utf8");
  const guardIdx = nsh.indexOf("$0 != $INSTDIR");
  const setIdx = nsh.indexOf("SetErrorLevel 1");
  const abortIdx = nsh.indexOf("\n        Abort", setIdx);
  assert.ok(guardIdx > -1, "refusal condition ($0 != $INSTDIR) not found in installer.nsh");
  assert.ok(setIdx > guardIdx, "SetErrorLevel 1 must sit inside the refusal branch, after the $0 != $INSTDIR condition");
  assert.ok(abortIdx > setIdx, "the refusal Abort must come after SetErrorLevel 1 so the packaged refusal exits non-zero");
});
