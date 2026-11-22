const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const signin = require("../src/signin");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-signin-test-"));
}

/** A stand-in for Electron safeStorage: reversible, and obviously not the plain text. */
function fakeBox() {
  return {
    available: () => true,
    encrypt: value => `sealed:${Buffer.from(value, "utf8").toString("base64")}`,
    decrypt: value => Buffer.from(String(value).replace(/^sealed:/, ""), "base64").toString("utf8"),
  };
}

test("secrets are sealed, not written as plain text, and load back", () => {
  const dir = tempDir();
  try {
    const saved = signin.save(
      dir,
      {
        verifyEmail: true,
        smtp: { host: "smtp.gmail.com", port: 587, username: "me@gmail.com", from: "me@gmail.com", password: "abcd efgh ijkl mnop" },
        google: { clientId: "client.apps.googleusercontent.com", clientSecret: "shh" },
      },
      fakeBox(),
    );
    assert.equal(saved.smtp.password, "abcd efgh ijkl mnop");
    assert.equal(saved.google.clientSecret, "shh");
    const raw = fs.readFileSync(signin.file(dir), "utf8");
    assert.equal(raw.includes("abcd efgh ijkl mnop"), false);
    assert.equal(raw.includes('"shh"'), false);
    assert.match(raw, /sealed:/);

    const loaded = signin.load(dir, fakeBox());
    assert.equal(loaded.smtp.password, "abcd efgh ijkl mnop");
    assert.equal(loaded.google.clientSecret, "shh");
    assert.equal(loaded.verifyEmail, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty secret field keeps the stored one", () => {
  const dir = tempDir();
  try {
    signin.save(
      dir,
      { verifyEmail: true, smtp: { host: "smtp.gmail.com", password: "first" }, google: { clientId: "id", clientSecret: "one" } },
      fakeBox(),
    );
    const saved = signin.save(
      dir,
      { verifyEmail: true, smtp: { host: "smtp.gmail.com", username: "me@gmail.com", password: "" }, google: { clientId: "id", clientSecret: "" } },
      fakeBox(),
    );
    assert.equal(saved.smtp.password, "first");
    assert.equal(saved.google.clientSecret, "one");
    assert.equal(saved.smtp.username, "me@gmail.com");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("without safe storage the value is kept and reported as plain", () => {
  const dir = tempDir();
  try {
    const saved = signin.save(
      dir,
      { verifyEmail: true, smtp: { host: "localhost", password: "plain-pass" }, google: {} },
      null,
    );
    assert.equal(saved.smtp.password, "plain-pass");
    const view = signin.view(saved, { safeStorage: false });
    assert.ok(view.warnings.some(text => text.includes("secret store is unavailable")));
    assert.equal(view.smtp.hasPassword, true);
    assert.equal(JSON.stringify(view).includes("plain-pass"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("envFor turns auto-verify off only with SMTP and the request", () => {
  const on = signin.envFor({
    verifyEmail: true,
    smtp: { host: "smtp.gmail.com", port: 587, username: "me@gmail.com", from: "", password: "app-pass" },
    google: { clientId: "id.apps.googleusercontent.com", clientSecret: "secret" },
  });
  assert.equal(on.AUTO_VERIFY_SIGNUPS, "false");
  assert.equal(on.SMTP_HOST, "smtp.gmail.com");
  assert.equal(on.SMTP_PORT, "587");
  assert.equal(on.SMTP_FROM, "me@gmail.com");
  assert.equal(on.GOOGLE_CLIENT_ID, "id.apps.googleusercontent.com");
  assert.equal(on.GOOGLE_CLIENT_SECRET, "secret");

  const noSmtp = signin.envFor({ verifyEmail: true, smtp: { host: "", port: 587 }, google: {} });
  assert.equal(noSmtp.AUTO_VERIFY_SIGNUPS, "true");
  assert.equal(noSmtp.SMTP_HOST, undefined);

  const noVerify = signin.envFor({
    verifyEmail: false,
    smtp: { host: "smtp.gmail.com", port: 587, username: "me@gmail.com", from: "" },
    google: {},
  });
  assert.equal(noVerify.AUTO_VERIFY_SIGNUPS, "true");
});

test("view masks secrets and flags incomplete pairs", () => {
  const settings = {
    verifyEmail: true,
    promptDismissed: false,
    smtp: { host: "", port: 587, username: "", from: "", password: "x" },
    google: { clientId: "only-id", clientSecret: "" },
  };
  const view = signin.view(settings, { safeStorage: true });
  assert.equal(view.smtp.hasPassword, true);
  assert.equal(view.google.hasSecret, false);
  assert.equal(view.smtpReady, false);
  assert.equal(view.googleReady, false);
  assert.equal(view.configured, false);
  assert.ok(view.warnings.some(text => text.includes("no SMTP server")));
  assert.ok(view.warnings.some(text => text.includes("no client secret")));
  assert.equal(JSON.stringify(view).includes('"x"'), false);
});
