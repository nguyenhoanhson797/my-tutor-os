/**
 * The device data-home contract for the desktop shell.
 *
 * This mirrors deploy/local/home.py: one folder, schema 1, a manifest, generated secrets
 * and the service-state directories. The desktop writes it in Node so a packaged app does
 * not need a Python runtime on the host. The folder format is the contract; keep both
 * implementations in sync when it changes.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCHEMA = 1;
const KIND = "mytutoros-home";
const PROFILE = "local";
const LAYOUT = [
  "config",
  "secrets",
  "data/postgres",
  "data/redis",
  "data/minio",
  "logs",
  "backups",
  "exports",
];
const REQUIRED_KEYS = ["api_jwt_private_key.pem", "agent_jwt_private_key.pem"];

class HomeError extends Error {}

function defaultHome() {
  return path.join(os.homedir(), ".mytutoros");
}

function manifestPath(home) {
  return path.join(home, "home.json");
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

function readManifest(home) {
  const file = manifestPath(home);
  if (!fs.existsSync(file)) {
    throw new HomeError(`${home} is not a data home (missing home.json); create it first`);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new HomeError(`home.json is not valid JSON: ${error.message}`);
  }
  if (!manifest || typeof manifest !== "object" || manifest.kind !== KIND) {
    throw new HomeError("home.json is not a MyTutorOS home manifest");
  }
  if (manifest.schema !== SCHEMA) {
    throw new HomeError(`home schema ${manifest.schema} is not supported (this build reads ${SCHEMA})`);
  }
  return manifest;
}

function writeManifest(home, manifest) {
  fs.writeFileSync(manifestPath(home), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function updateManifest(home, patch) {
  const manifest = readManifest(home);
  const next = { ...manifest, ...patch };
  writeManifest(home, next);
  return next;
}

function isLocked(home) {
  try {
    return readManifest(home).secrets === "passphrase";
  } catch {
    return false;
  }
}

function generateSecrets(home) {
  const { privateKey: apiPrivate } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const { privateKey: agentPrivate, publicKey: agentPublic } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const secrets = path.join(home, "secrets");
  const config = path.join(home, "config");
  fs.mkdirSync(secrets, { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(secrets, "api_jwt_private_key.pem"), apiPrivate, { encoding: "utf8", mode: 0o600 });
  fs.writeFileSync(path.join(secrets, "agent_jwt_private_key.pem"), agentPrivate, { encoding: "utf8", mode: 0o600 });

  const values = {
    POSTGRES_PASSWORD: crypto.randomBytes(24).toString("hex"),
    MINIO_ROOT_PASSWORD: crypto.randomBytes(24).toString("hex"),
    BYOK_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
    AGENT_JOB_SECRET_KEY: crypto.randomBytes(32).toString("base64url"),
    AGENT_PUBLIC_KEYS: JSON.stringify({ "agent-1": agentPublic }),
    BE_SERVICE_PUBLIC_KEYS: "{}",
  };
  const body = Object.entries(values)
    .map(([name, value]) => `${name}=${value}\n`)
    .join("");
  fs.writeFileSync(path.join(config, ".env"), body, { encoding: "utf8", mode: 0o600 });
  return values;
}

function hasPlaintextSecrets(home) {
  return (
    fs.existsSync(path.join(home, "config", ".env")) &&
    REQUIRED_KEYS.every(name => fs.existsSync(path.join(home, "secrets", name)))
  );
}

function initHome(home) {
  const root = path.resolve(home);
  for (const relative of LAYOUT) {
    fs.mkdirSync(path.join(root, relative), { recursive: true });
  }

  let manifest;
  if (fs.existsSync(manifestPath(root))) {
    manifest = readManifest(root);
  } else {
    manifest = {
      schema: SCHEMA,
      kind: KIND,
      profile: PROFILE,
      secrets: "plain",
      created_at: new Date().toISOString(),
    };
    writeManifest(root, manifest);
  }

  if (manifest.secrets !== "passphrase" && !hasPlaintextSecrets(root)) {
    generateSecrets(root);
  }
  return manifest;
}

function problems(home) {
  const root = path.resolve(home);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return [`${root} does not exist`];
  }
  const found = [];
  let manifest;
  try {
    manifest = readManifest(root);
  } catch (error) {
    found.push(error.message);
    return found;
  }

  if (manifest.secrets === "passphrase") {
    const vaults = [
      path.join(root, "config", ".env.vault"),
      ...REQUIRED_KEYS.map(name => path.join(root, "secrets", `${name}.vault`)),
    ];
    for (const file of vaults) {
      if (!fs.existsSync(file)) found.push(`${path.relative(root, file)} is missing`);
    }
  } else if (!hasPlaintextSecrets(root)) {
    found.push("config/.env or a signing key is missing");
  }

  for (const relative of LAYOUT) {
    if (!fs.existsSync(path.join(root, relative))) found.push(`${relative}/ is missing`);
  }
  return found;
}

function composeEnv(home, composeFile, { configDir, secretsDir } = {}) {
  const root = path.resolve(home);
  const config = configDir || path.join(root, "config");
  const secrets = secretsDir || path.join(root, "secrets");
  return {
    MYTUTOROS_ENV_FILE: toPosix(path.join(config, ".env")),
    MYTUTOROS_POSTGRES_DATA: toPosix(path.join(root, "data", "postgres")),
    MYTUTOROS_REDIS_DATA: toPosix(path.join(root, "data", "redis")),
    MYTUTOROS_MINIO_DATA: toPosix(path.join(root, "data", "minio")),
    MYTUTOROS_POSTGRES_INIT: toPosix(path.join(path.dirname(composeFile), "postgres-init")),
    MYTUTOROS_API_KEY_FILE: toPosix(path.join(secrets, "api_jwt_private_key.pem")),
    MYTUTOROS_AGENT_KEY_FILE: toPosix(path.join(secrets, "agent_jwt_private_key.pem")),
  };
}

module.exports = {
  SCHEMA,
  KIND,
  LAYOUT,
  REQUIRED_KEYS,
  HomeError,
  composeEnv,
  defaultHome,
  generateSecrets,
  hasPlaintextSecrets,
  initHome,
  isLocked,
  manifestPath,
  problems,
  readManifest,
  toPosix,
  updateManifest,
  writeManifest,
};
