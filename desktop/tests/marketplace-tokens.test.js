const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  CHANNELS,
  MAX_VALUE_LENGTH,
  createTokenVault,
  isTrustedSender,
  registerMarketplaceTokens,
  tokensFile,
} = require("../src/marketplace-tokens");
const secretsModule = require("../src/secrets");

const SESSION = JSON.stringify({ accessToken: "access-SECRET-1", refreshToken: "refresh-SECRET-2", accountId: "acc_1" });
const ORIGINS = ["http://127.0.0.1:47010", "http://localhost:47010"];

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mtos-market-tokens-"));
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

const unsealingBox = { ...sealingBox(), available: async () => false };

test("a saved session is sealed on disk, round-trips, and is never written in clear", async () => {
  const home = tempHome();
  const vault = createTokenVault({ getHome: () => home, box: sealingBox() });
  assert.equal(await vault.save(SESSION), true);
  const onDisk = fs.readFileSync(tokensFile(home), "utf8");
  assert.equal(JSON.parse(onDisk).encryption, "dpapi");
  assert.ok(!onDisk.includes("SECRET"), "no token appears in the file");
  assert.equal(await vault.load(), SESSION);
});

test("the session has its own file and the desktop secret store is untouched", async () => {
  const home = tempHome();
  const box = sealingBox();
  const { secrets } = await secretsModule.ensureSecrets(home, box);
  const before = fs.readFileSync(secretsModule.secretsFile(home), "utf8");
  const vault = createTokenVault({ getHome: () => home, box });
  await vault.save(SESSION);
  assert.notEqual(tokensFile(home), secretsModule.secretsFile(home));
  assert.equal(fs.readFileSync(secretsModule.secretsFile(home), "utf8"), before);
  assert.ok(!fs.readFileSync(tokensFile(home), "utf8").includes(secrets.postgresPassword));
  assert.equal(await vault.clear(), true);
  assert.equal(fs.readFileSync(secretsModule.secretsFile(home), "utf8"), before, "clearing the session leaves the secret store alone");
});

test("when Windows cannot encrypt, nothing is written and the page is told", async () => {
  const home = tempHome();
  const vault = createTokenVault({ getHome: () => home, box: unsealingBox });
  assert.equal(await vault.available(), false);
  assert.equal(await vault.save(SESSION), false);
  assert.equal(fs.existsSync(tokensFile(home)), false, "there is no plain-text fallback");
  assert.equal(await vault.load(), null);
  const noBox = createTokenVault({ getHome: () => home, box: null });
  assert.equal(await noBox.save(SESSION), false);
});

test("before the home is resolved the vault is unavailable rather than failing", async () => {
  const vault = createTokenVault({ getHome: () => null, box: sealingBox() });
  assert.equal(await vault.available(), false);
  assert.equal(await vault.save(SESSION), false);
  assert.equal(await vault.load(), null);
  assert.equal(await vault.clear(), true);
});

test("clear forgets the session", async () => {
  const home = tempHome();
  const vault = createTokenVault({ getHome: () => home, box: sealingBox() });
  await vault.save(SESSION);
  assert.equal(await vault.clear(), true);
  assert.equal(fs.existsSync(tokensFile(home)), false);
  assert.equal(await vault.load(), null);
  assert.equal(await vault.clear(), true, "clearing nothing is fine");
});

test("a plain, corrupt or foreign record is refused and removed, never returned", async () => {
  const home = tempHome();
  const logs = [];
  const vault = createTokenVault({ getHome: () => home, box: sealingBox(), log: line => logs.push(line) });
  fs.mkdirSync(path.dirname(tokensFile(home)), { recursive: true });

  fs.writeFileSync(tokensFile(home), JSON.stringify({ version: 1, encryption: "plain", data: SESSION }));
  assert.equal(await vault.load(), null);
  assert.equal(fs.existsSync(tokensFile(home)), false, "a plain record is deleted");

  fs.writeFileSync(tokensFile(home), "{not json");
  assert.equal(await vault.load(), null);
  assert.equal(fs.existsSync(tokensFile(home)), false);

  fs.writeFileSync(tokensFile(home), JSON.stringify({ version: 1, encryption: "dpapi", data: Buffer.from("other-user").toString("base64") }));
  assert.equal(await vault.load(), null, "a record this user cannot open reads as no session");
  assert.equal(fs.existsSync(tokensFile(home)), false);
  assert.ok(logs.length >= 3);
  for (const line of logs) assert.ok(!line.includes("SECRET"), "a log line never carries a token");
});

test("empty, non-string and oversized values are refused", async () => {
  const home = tempHome();
  const vault = createTokenVault({ getHome: () => home, box: sealingBox() });
  for (const value of ["", null, undefined, 42, {}, ["x"], "x".repeat(MAX_VALUE_LENGTH + 1)]) {
    assert.equal(await vault.save(value), false);
  }
  assert.equal(fs.existsSync(tokensFile(home)), false);
});

test("only the product's own origin may call the bridge", () => {
  const frame = url => ({ senderFrame: { url } });
  assert.equal(isTrustedSender(frame("http://127.0.0.1:47010/settings/general"), ORIGINS), true);
  assert.equal(isTrustedSender(frame("http://localhost:47010/"), ORIGINS), true);
  for (const url of [
    "https://evil.example/",
    "http://127.0.0.1:47011/",
    "http://127.0.0.1:47010.evil.example/",
    "file:///C:/x.html",
    "about:blank",
    "not a url",
  ]) {
    assert.equal(isTrustedSender(frame(url), ORIGINS), false, `${url} is refused`);
  }
  assert.equal(isTrustedSender({}, ORIGINS), false);
  assert.equal(isTrustedSender(null, ORIGINS), false);
  assert.equal(isTrustedSender({ senderFrame: null }, ORIGINS), false);
});

test("the IPC handlers serve the product origin and answer an untrusted caller with nothing", async () => {
  const home = tempHome();
  const registered = {};
  const logs = [];
  registerMarketplaceTokens({
    ipcMain: { handle: (channel, handler) => { registered[channel] = handler; } },
    vault: createTokenVault({ getHome: () => home, box: sealingBox() }),
    trustedOrigins: ORIGINS,
    log: line => logs.push(line),
  });
  assert.deepEqual(Object.keys(registered).sort(), Object.values(CHANNELS).sort());

  const product = { senderFrame: { url: "http://127.0.0.1:47010/settings/general" } };
  const stranger = { senderFrame: { url: "https://evil.example/" } };

  assert.equal(await registered[CHANNELS.available](product), true);
  assert.equal(await registered[CHANNELS.save](product, SESSION), true);
  assert.equal(await registered[CHANNELS.load](product), SESSION);

  assert.equal(await registered[CHANNELS.load](stranger), null, "a stranger reads nothing");
  assert.equal(await registered[CHANNELS.save](stranger, "overwrite"), false, "a stranger writes nothing");
  assert.equal(await registered[CHANNELS.clear](stranger), false, "a stranger clears nothing");
  assert.equal(await registered[CHANNELS.available](stranger), false);
  assert.equal(await registered[CHANNELS.load](product), SESSION, "the session survived the stranger");
  for (const line of logs) assert.ok(!line.includes("SECRET") && !line.includes("overwrite"), "refusals are logged without values");

  assert.equal(await registered[CHANNELS.clear](product), true);
  assert.equal(await registered[CHANNELS.load](product), null);
});
