const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const desktop = path.resolve(__dirname, "..");
const repo = path.resolve(desktop, "..");
const noticesPath = path.join(repo, "monolith", "application", "THIRD_PARTY_NOTICES.md");

/**
 * The third-party components the desktop stages into the installer payload. The list is explicit
 * on purpose: this guards that a staged binary has a notice row, not that every file in the
 * repository is classified. Adding a component here without a row fails the first test.
 */
const STAGED = [
  { name: "Mailpit", files: ["mailpit.exe", "LICENSE"] },
  {
    name: "Microsoft Visual C++ 2015-2022 runtime (x64)",
    files: ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"],
  },
];

const read = file => fs.readFileSync(file, "utf8");
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rowFor = (name, text) => (text.match(new RegExp(`^\\|\\s*${escape(name)}\\s*\\|[^\\n]*$`, "m")) || [""])[0];

test("every staged third-party binary has a row in THIRD_PARTY_NOTICES.md that names it", () => {
  const notices = read(noticesPath);
  const problems = [];
  for (const item of STAGED) {
    const row = rowFor(item.name, notices);
    if (!row) {
      problems.push(`${item.name}: no row`);
      continue;
    }
    for (const file of item.files) if (!row.includes(file)) problems.push(`${item.name}: row does not name ${file}`);
  }
  assert.deepEqual(problems, [], `THIRD_PARTY_NOTICES.md:\n  ${problems.join("\n  ")}`);
});

test("the mailpit payload carries its licence, and a zip without one fails loudly", async () => {
  const { stageMailpitPayload } = await import("../scripts/stage-notices.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-mailpit-"));
  const extract = path.join(root, "extract");
  const target = path.join(root, "target");
  fs.mkdirSync(extract, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  try {
    fs.writeFileSync(path.join(extract, "mailpit.exe"), "binary");
    assert.throws(
      () => stageMailpitPayload(extract, target, "1.22.3"),
      /missing LICENSE/,
      "a zip without the licence must fail the build, not ship the binary alone",
    );
    fs.writeFileSync(path.join(extract, "LICENSE"), "MIT");
    stageMailpitPayload(extract, target, "1.22.3");
    assert.equal(read(path.join(target, "LICENSE")), "MIT");
    assert.equal(read(path.join(target, "mailpit.exe")), "binary");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the VC++ runtime notice ships beside the DLLs it names", async () => {
  const { stageMsvcNotice } = await import("../scripts/stage-notices.mjs");
  const vendor = path.join(desktop, "vendor", "msvc-runtime");
  const notice = read(path.join(vendor, "NOTICE.md"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-msvc-"));
  try {
    for (const dll of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]) {
      assert.ok(fs.existsSync(path.join(vendor, "x64", dll)), `${dll} is pinned in vendor/msvc-runtime/x64`);
      assert.match(notice, new RegExp(dll.replace(".", "\\.")), `NOTICE.md names ${dll}`);
    }
    stageMsvcNotice(path.join(vendor, "NOTICE.md"), root);
    assert.equal(read(path.join(root, "NOTICE.md")), notice);
    assert.throws(
      () => stageMsvcNotice(path.join(root, "absent.md"), root),
      /refusing to ship the DLLs/,
      "a missing notice must fail the build",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
