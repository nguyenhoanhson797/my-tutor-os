/**
 * Passphrase protection for a device home.
 *
 * At rest the environment file and both signing keys are AES-256-GCM ciphertext, one JSON
 * envelope per file. The key is scrypt(passphrase, per-file salt, 32 bytes). Starting the
 * services decrypts them into <home>/runtime, which is deleted on stop; the passphrase is
 * never written to disk. The envelope's authenticated data binds the format version, so a
 * tampered or truncated file fails closed.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { HomeError } = require("./home");

const FORMAT = "mytutoros-vault";
const VERSION = 1;
const AAD = Buffer.from("mytutoros-vault:v1");
const MIN_PASSPHRASE = 8;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const SERVER_FILES = [
  ["config", ".env"],
  ["secrets", "api_jwt_private_key.pem"],
  ["secrets", "agent_jwt_private_key.pem"],
];
const DEVICE_KIND = "mytutoros-device-home";
const DEVICE_FILES = [...SERVER_FILES, ["agent", "config/.env"]];

class VaultError extends Error {}

function manifestOf(home) {
  const file = path.join(path.resolve(home), "home.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function filesFor(home) {
  return manifestOf(home)?.kind === DEVICE_KIND ? DEVICE_FILES : SERVER_FILES;
}

function vaultPath(file) {
  return `${file}.vault`;
}

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(String(passphrase), salt, 32, SCRYPT);
}

function encryptBuffer(plaintext, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: FORMAT,
    version: VERSION,
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

function decryptBuffer(envelope, passphrase) {
  if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION) {
    throw new VaultError("this is not a supported vault file");
  }
  const salt = Buffer.from(envelope.salt || "", "base64");
  const iv = Buffer.from(envelope.iv || "", "base64");
  const tag = Buffer.from(envelope.tag || "", "base64");
  const data = Buffer.from(envelope.data || "", "base64");
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
    throw new VaultError("the vault file is malformed");
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw new VaultError("the passphrase is wrong or the file was changed");
  }
}

function assertPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < MIN_PASSPHRASE) {
    throw new VaultError(`use a passphrase of at least ${MIN_PASSPHRASE} characters`);
  }
}

function isLocked(home) {
  return manifestOf(home)?.secrets === "passphrase";
}

function lockHome(home, passphrase) {
  const root = path.resolve(home);
  assertPassphrase(passphrase);
  const manifest = manifestOf(root);
  if (!manifest) throw new HomeError(`${root} is not a data home (missing home.json)`);
  if (manifest.secrets === "passphrase") return manifest;

  const plaintext = filesFor(root).map(([dir, name]) => path.join(root, dir, name));
  for (const file of plaintext) {
    if (!fs.existsSync(file)) throw new HomeError(`${path.relative(root, file)} is missing; cannot lock`);
  }

  // Encrypt everything before removing anything, so a failure leaves the home usable.
  const envelopes = plaintext.map(file => encryptBuffer(fs.readFileSync(file), passphrase));
  const written = [];
  try {
    plaintext.forEach((file, index) => {
      const target = vaultPath(file);
      fs.writeFileSync(target, `${JSON.stringify(envelopes[index])}\n`, { encoding: "utf8", mode: 0o600 });
      written.push(target);
    });
    for (const file of plaintext) fs.rmSync(file, { force: true });
  } catch (error) {
    for (const file of written) fs.rmSync(file, { force: true });
    throw error;
  }
  const next = { ...manifest, secrets: "passphrase" };
  fs.writeFileSync(path.join(root, "home.json"), `${JSON.stringify(next, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return next;
}

function unlockHome(home, passphrase, runtimeDir) {
  const root = path.resolve(home);
  const runtime = path.resolve(runtimeDir || path.join(root, "runtime"));
  const manifest = manifestOf(root);
  if (!manifest) throw new HomeError(`${root} is not a data home (missing home.json)`);
  if (manifest.secrets !== "passphrase") {
    return null;
  }
  assertPassphrase(passphrase);

  // Decrypt all files first: a wrong passphrase must not leave a half-unlocked runtime.
  const opened = filesFor(root).map(([dir, name]) => {
    const file = path.join(root, dir, name);
    const envelopeFile = vaultPath(file);
    if (!fs.existsSync(envelopeFile)) throw new HomeError(`${path.relative(root, envelopeFile)} is missing`);
    let envelope;
    try {
      envelope = JSON.parse(fs.readFileSync(envelopeFile, "utf8"));
    } catch (error) {
      throw new VaultError(`cannot read ${path.basename(envelopeFile)}: ${error.message}`);
    }
    return { dir, name, data: decryptBuffer(envelope, passphrase) };
  });

  clearRuntime(runtime);
  for (const { dir, name, data } of opened) {
    const target = path.join(runtime, dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o600 });
  }
  return runtime;
}

function clearRuntime(runtimeDir) {
  if (!runtimeDir) return;
  fs.rmSync(runtimeDir, { recursive: true, force: true });
}

module.exports = {
  DEVICE_FILES,
  FILES: SERVER_FILES,
  MIN_PASSPHRASE,
  VaultError,
  clearRuntime,
  decryptBuffer,
  encryptBuffer,
  filesFor,
  isLocked,
  lockHome,
  unlockHome,
  vaultPath,
};
