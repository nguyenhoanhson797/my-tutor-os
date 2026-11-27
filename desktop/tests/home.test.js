const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const homeModule = require("../src/home");
const secretsModule = require("../src/secrets");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sealingBox() {
  return {
    available: async () => true,
    encrypt: async value => Buffer.from(`sealed:${value}`).toString("base64"),
    decrypt: async value => {
      const text = Buffer.from(value, "base64").toString("utf8");
      if (!text.startsWith("sealed:")) throw new Error("not sealed by this box");
      return text.slice("sealed:".length);
    },
  };
}

test("a new home gets its layout, manifest and empty lifecycle authorities", () => {
  const root = path.join(tempDir("mtos-home-"), "home");
  const manifest = homeModule.initHome(root, { appVersion: "0.0.1" });
  assert.equal(manifest.kind, homeModule.KIND);
  assert.equal(manifest.created_with, "0.0.1");
  assert.deepEqual(homeModule.problems(root), []);
  assert.ok(fs.statSync(path.join(root, "assets")).isDirectory(), "the asset directory exists before first start");
  for (const relative of homeModule.LIFECYCLE_FILES) {
    assert.equal(fs.statSync(path.join(root, relative)).size, 0);
  }
});

test("initialising an existing home keeps its manifest and any ledger records", () => {
  const root = path.join(tempDir("mtos-home-"), "home");
  homeModule.initHome(root, { appVersion: "0.0.1" });
  const ledger = path.join(root, "state", "deletion-ledger.jsonl");
  fs.writeFileSync(ledger, '{"kept":true}\n');
  const again = homeModule.initHome(root, { appVersion: "0.0.2" });
  assert.equal(again.created_with, "0.0.1", "the original manifest is not rewritten");
  assert.equal(fs.readFileSync(ledger, "utf8"), '{"kept":true}\n', "existing records survive");
});

test("a folder that is not a desktop home is reported, not adopted", () => {
  const root = tempDir("mtos-home-");
  fs.writeFileSync(path.join(root, "home.json"), JSON.stringify({ schema: 1, kind: "mytutoros-device-home" }));
  assert.throws(() => homeModule.readManifest(root), /not a MyTutorOS desktop home/);
  assert.ok(homeModule.problems(root).length > 0);
});

test("secrets are created once and reused, and are never stored in clear when the box can encrypt", async () => {
  const root = path.join(tempDir("mtos-secrets-"), "home");
  homeModule.initHome(root);
  const first = await secretsModule.ensureSecrets(root, sealingBox());
  const second = await secretsModule.ensureSecrets(root, sealingBox());
  assert.equal(first.encrypted, true);
  assert.equal(first.secrets.postgresPassword, second.secrets.postgresPassword);
  assert.equal(first.secrets.postgresPassword.length, 48);
  assert.ok(first.secrets.signingKey.length >= 32, "the OAuth state key is generated with the store");
  const onDisk = fs.readFileSync(secretsModule.secretsFile(root), "utf8");
  assert.ok(!onDisk.includes(first.secrets.postgresPassword), "the password is not stored in clear");
});

test("a store written before Google sign-in gains a signing key and keeps its old secrets", async () => {
  const root = path.join(tempDir("mtos-secrets-"), "home");
  homeModule.initHome(root);
  const file = secretsModule.secretsFile(root);
  const box = sealingBox();
  const legacy = { postgresPassword: "d".repeat(48), agentKeyEncryptionKey: "e".repeat(43) };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ version: 1, encryption: "dpapi", data: await box.encrypt(JSON.stringify(legacy)) }),
    "utf8",
  );

  const upgraded = await secretsModule.ensureSecrets(root, box);
  assert.equal(upgraded.encrypted, true);
  assert.equal(upgraded.secrets.postgresPassword, legacy.postgresPassword);
  assert.ok(upgraded.secrets.signingKey.length >= 32);

  const reopened = await secretsModule.ensureSecrets(root, box);
  assert.equal(reopened.secrets.signingKey, upgraded.secrets.signingKey, "the key is stable");
});

test("when Windows cannot encrypt, the secret store is marked plain rather than failing silently", async () => {
  const root = path.join(tempDir("mtos-secrets-"), "home");
  homeModule.initHome(root);
  const result = await secretsModule.ensureSecrets(root, null);
  assert.equal(result.encrypted, false);
  assert.ok(result.secrets.agentKeyEncryptionKey.length >= 32);
});

test("an encrypted store cannot be opened without the same Windows user's key", async () => {
  const root = path.join(tempDir("mtos-secrets-"), "home");
  homeModule.initHome(root);
  await secretsModule.ensureSecrets(root, sealingBox());
  await assert.rejects(secretsModule.ensureSecrets(root, null), /cannot be opened now/);
});
