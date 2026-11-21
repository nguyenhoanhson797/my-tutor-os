const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const home = require("../src/home");
const vault = require("../src/vault");

const PASSPHRASE = "correct horse battery";

function lockedHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-vault-test-"));
  home.initHome(root);
  const env = fs.readFileSync(path.join(root, "config", ".env"));
  vault.lockHome(root, PASSPHRASE);
  return { root, env };
}

test("locking removes every plaintext secret and unlocking restores it", () => {
  const { root, env } = lockedHome();
  try {
    assert.ok(home.isLocked(root));
    assert.equal(fs.existsSync(path.join(root, "config", ".env")), false);
    assert.equal(fs.existsSync(path.join(root, "secrets", "api_jwt_private_key.pem")), false);
    assert.ok(fs.existsSync(path.join(root, "config", ".env.vault")));
    assert.deepEqual(home.problems(root), []);

    const runtime = vault.unlockHome(root, PASSPHRASE);
    assert.deepEqual(fs.readFileSync(path.join(runtime, "config", ".env")), env);
    assert.ok(fs.existsSync(path.join(runtime, "secrets", "agent_jwt_private_key.pem")));

    vault.clearRuntime(runtime);
    assert.equal(fs.existsSync(runtime), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a wrong passphrase fails without leaving a runtime directory", () => {
  const { root } = lockedHome();
  try {
    assert.throws(() => vault.unlockHome(root, "not-the-passphrase"), /passphrase is wrong|changed/);
    assert.equal(fs.existsSync(path.join(root, "runtime")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a short passphrase is refused before anything is encrypted", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-vault-short-"));
  try {
    home.initHome(root);
    assert.throws(() => vault.lockHome(root, "short"), /at least 8/);
    assert.ok(fs.existsSync(path.join(root, "config", ".env")));
    assert.equal(home.isLocked(root), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tampered envelope is rejected", () => {
  const { root } = lockedHome();
  try {
    const envelopeFile = path.join(root, "config", ".env.vault");
    const envelope = JSON.parse(fs.readFileSync(envelopeFile, "utf8"));
    const data = Buffer.from(envelope.data, "base64");
    data[0] ^= 0xff;
    envelope.data = data.toString("base64");
    fs.writeFileSync(envelopeFile, JSON.stringify(envelope));
    assert.throws(() => vault.unlockHome(root, PASSPHRASE), /passphrase is wrong|changed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
