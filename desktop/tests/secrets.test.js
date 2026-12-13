const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const secretsModule = require("../src/secrets");

test("generate() includes a per-install desktop local secret", () => {
  const first = secretsModule.generate();
  const second = secretsModule.generate();
  assert.equal(typeof first.desktopLocalSecret, "string");
  assert.ok(first.desktopLocalSecret.length >= 32, "the desktop local secret is a full secret");
  assert.notEqual(first.desktopLocalSecret, second.desktopLocalSecret);
});

test("ensureSecrets creates the desktop local secret once", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-secrets-"));
  try {
    const first = await secretsModule.ensureSecrets(home, null);
    const second = await secretsModule.ensureSecrets(home, null);
    assert.ok(first.secrets.desktopLocalSecret.length >= 32);
    assert.equal(second.secrets.desktopLocalSecret, first.secrets.desktopLocalSecret);
    assert.equal(second.secrets.postgresPassword, first.secrets.postgresPassword);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a store written before the desktop local secret existed gains one and keeps its password", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-secrets-legacy-"));
  try {
    const file = secretsModule.secretsFile(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const legacy = {
      postgresPassword: "p".repeat(48),
      agentKeyEncryptionKey: "k".repeat(43),
    };
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, encryption: "plain", data: JSON.stringify(legacy) }),
    );

    const first = await secretsModule.ensureSecrets(home, null);
    assert.equal(first.secrets.postgresPassword, legacy.postgresPassword);
    assert.equal(first.secrets.agentKeyEncryptionKey, legacy.agentKeyEncryptionKey);
    assert.ok(first.secrets.signingKey.length >= 32);
    assert.ok(first.secrets.desktopLocalSecret.length >= 32);

    const second = await secretsModule.ensureSecrets(home, null);
    assert.equal(second.secrets.desktopLocalSecret, first.secrets.desktopLocalSecret);
    assert.equal(second.secrets.signingKey, first.secrets.signingKey);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
