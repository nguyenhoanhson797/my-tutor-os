/**
 * Per-home secrets: the local PostgreSQL password and the key that seals provider keys at rest.
 *
 * They are generated on the first start of a home and never ship in the installer. On Windows they
 * are encrypted with DPAPI (Electron safeStorage), so only this Windows user can read them. Where
 * the encryption is unavailable the file is stored as plain text under the user's own folder and
 * the desktop log says so.
 *
 * `box` is the safeStorage adapter from main.js: { available(), encrypt(text), decrypt(base64) }, all
 * async, or null when the platform cannot encrypt. Tests pass a fake box.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

class SecretsError extends Error {}

function secretsFile(home) {
  return path.join(home, "secrets", "desktop-secrets.json");
}

function generate() {
  return {
    postgresPassword: crypto.randomBytes(24).toString("hex"),
    agentKeyEncryptionKey: crypto.randomBytes(32).toString("base64url"),
    // Seals the Google OAuth state cookie. Per install, never shipped.
    signingKey: crypto.randomBytes(32).toString("base64url"),
    // Presents this install to its own loopback API for the local-owner
    // session (K8 binding). Per install, never shipped; at-rest protection
    // is the store's existing mode (see module docstring).
    desktopLocalSecret: crypto.randomBytes(32).toString("base64url"),
  };
}

function validate(value) {
  if (!value || typeof value !== "object") throw new SecretsError("the secret store is not an object");
  for (const name of ["postgresPassword", "agentKeyEncryptionKey"]) {
    if (typeof value[name] !== "string" || value[name].length < 16) {
      throw new SecretsError(`the secret store has no usable ${name}`);
    }
  }
  return value;
}

function hasSigningKey(secrets) {
  return typeof secrets.signingKey === "string" && secrets.signingKey.length >= 32;
}

function hasDesktopLocalSecret(secrets) {
  return (
    typeof secrets.desktopLocalSecret === "string" && secrets.desktopLocalSecret.length >= 32
  );
}

async function canEncrypt(box) {
  return Boolean(box && (await box.available()));
}

/** Write the store atomically; the caller decides the secrets and whether the box can seal them. */
async function writeSecrets(home, box, secrets, encrypted) {
  const file = secretsFile(home);
  const payload = JSON.stringify(secrets);
  const record = encrypted
    ? { version: 1, encryption: "dpapi", data: await box.encrypt(payload) }
    : { version: 1, encryption: "plain", data: payload };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** Create the secret store once; reuse it afterwards. */
async function ensureSecrets(home, box) {
  const file = secretsFile(home);
  if (!fs.existsSync(file)) {
    const secrets = generate();
    const encrypted = await canEncrypt(box);
    await writeSecrets(home, box, secrets, encrypted);
    return { secrets, encrypted };
  }
  const stored = await readSecrets(home, box);
  if (hasSigningKey(stored.secrets) && hasDesktopLocalSecret(stored.secrets)) return stored;
  // A store written before a later secret existed keeps its password and key
  // and gains the missing ones (signingKey, then desktopLocalSecret).
  const secrets = { ...stored.secrets };
  if (!hasSigningKey(secrets)) secrets.signingKey = crypto.randomBytes(32).toString("base64url");
  if (!hasDesktopLocalSecret(secrets)) {
    secrets.desktopLocalSecret = crypto.randomBytes(32).toString("base64url");
  }
  await writeSecrets(home, box, secrets, stored.encrypted);
  return { secrets, encrypted: stored.encrypted };
}

async function readSecrets(home, box) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(secretsFile(home), "utf8"));
  } catch (error) {
    throw new SecretsError(`the secret store cannot be read: ${error.message}`);
  }
  if (record.encryption === "dpapi") {
    if (!(await canEncrypt(box))) {
      throw new SecretsError("the secret store was encrypted by Windows for this user and cannot be opened now");
    }
    return { secrets: validate(JSON.parse(await box.decrypt(record.data))), encrypted: true };
  }
  if (record.encryption === "plain") {
    return { secrets: validate(JSON.parse(record.data)), encrypted: false };
  }
  throw new SecretsError("the secret store uses an unknown encryption");
}

module.exports = { SecretsError, ensureSecrets, generate, secretsFile };
