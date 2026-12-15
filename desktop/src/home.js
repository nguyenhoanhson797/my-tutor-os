/**
 * The desktop data home: one folder per Windows user that holds everything the monolith writes.
 *
 *   <home>/
 *     home.json            manifest: kind mytutoros-monolith-desktop-home, schema 1
 *     secrets/             desktop-secrets.json (encrypted; see secrets.js)
 *     pgdata/              the local PostgreSQL cluster, created by initdb on first start
 *     state/               deletion ledger, staged-object register, agent state, mailpit.db
 *     assets/              PLATFORM_ASSET_LOCAL_DIR: uploaded course files
 *     backups/             PLATFORM_BACKUP_ROOT
 *     logs/                one .log per service, plus desktop.log
 *
 * The home is never inside the install folder, so an update or an uninstall leaves it alone.
 */

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const KIND = "mytutoros-monolith-desktop-home";
const SCHEMA = 1;
const LAYOUT = ["secrets", "state", "state/upstream", "assets", "backups", "logs"];
const LIFECYCLE_FILES = ["state/deletion-ledger.jsonl", "state/staged-objects.jsonl"];

class HomeError extends Error {}

function manifestPath(home) {
  return path.join(home, "home.json");
}

function readManifest(home) {
  const file = manifestPath(home);
  if (!fs.existsSync(file)) throw new HomeError(`${home} is not a desktop home (missing home.json)`);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new HomeError(`home.json is not valid JSON: ${error.message}`);
  }
  if (!manifest || manifest.kind !== KIND) throw new HomeError("home.json is not a MyTutorOS desktop home");
  if (manifest.schema !== SCHEMA) {
    throw new HomeError(`home schema ${manifest.schema} is not supported (this build reads ${SCHEMA})`);
  }
  return manifest;
}

/**
 * Create the folders, the manifest and the empty lifecycle authorities once. An existing home is
 * never reset: the lifecycle files are created exclusively, so existing records survive.
 */
function initHome(home, { appVersion } = {}) {
  const root = path.resolve(home);
  for (const relative of LAYOUT) fs.mkdirSync(path.join(root, relative), { recursive: true });
  let manifest;
  if (fs.existsSync(manifestPath(root))) {
    manifest = readManifest(root);
  } else {
    manifest = { schema: SCHEMA, kind: KIND, created_at: new Date().toISOString(), created_with: appVersion || "" };
    fs.writeFileSync(manifestPath(root), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8" });
  }
  for (const relative of LIFECYCLE_FILES) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, "wx"));
  }
  return manifest;
}

const PORT_KEYS = Object.freeze(["web", "api", "mailSmtp", "mailHttp", "postgres"]);
const PORT_LABELS = Object.freeze({
  web: "web app",
  api: "API",
  mailSmtp: "mail inbox",
  mailHttp: "mail inbox page",
  postgres: "PostgreSQL",
});

function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

/** The PostgreSQL port this home was given, or null when it has none yet. */
function readPostgresPort(home) {
  try {
    const port = Number(readManifest(path.resolve(home)).postgres_port);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

/** Record the port inside home.json, so the home carries it wherever its data is. */
function recordPostgresPort(home, port) {
  const root = path.resolve(home);
  const manifest = readManifest(root);
  manifest.postgres_port = port;
  if (manifest.ports && typeof manifest.ports === "object") manifest.ports.postgres = port;
  fs.writeFileSync(manifestPath(root), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8" });
}

/** The full recorded port set for this home (only the keys it actually has). */
function readPorts(home) {
  try {
    const manifest = readManifest(path.resolve(home));
    const raw = manifest.ports && typeof manifest.ports === "object" ? manifest.ports : {};
    const ports = {};
    for (const key of PORT_KEYS) {
      const port = validPort(raw[key]);
      if (port) ports[key] = port;
    }
    if (!ports.postgres) {
      const legacy = validPort(manifest.postgres_port);
      if (legacy) ports.postgres = legacy;
    }
    return ports;
  } catch {
    return {};
  }
}

/** Record the full port set inside home.json, mirroring the legacy postgres_port key. */
function recordPorts(home, ports) {
  const root = path.resolve(home);
  const manifest = readManifest(root);
  const clean = {};
  for (const key of PORT_KEYS) {
    const port = validPort(ports[key]);
    if (!port) throw new HomeError(`home.json has no usable ${PORT_LABELS[key]} port`);
    clean[key] = port;
  }
  if (new Set(Object.values(clean)).size !== PORT_KEYS.length) {
    throw new HomeError("home.json records the same port for two desktop services");
  }
  manifest.ports = clean;
  manifest.postgres_port = clean.postgres;
  fs.writeFileSync(manifestPath(root), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8" });
  return clean;
}

/** A port this machine can bind now, picked by the OS from its free range. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function bindable(port) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

/** A free port the OS offers that is neither reserved nor already chosen for this home. */
async function allocatePort(reserved, chosen) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const port = await freePort();
    if (reserved.has(port) || chosen.has(port)) continue;
    chosen.add(port);
    return port;
  }
  throw new HomeError("MyTutorOS could not find a free local port for this profile. Close another program and start MyTutorOS again.");
}

/**
 * The full port set for this home (item 463). A home that already has ports recorded keeps them,
 * and a recorded port that another program holds is refused by name, never reused — unless this
 * home's own warm stack is the holder, in which case the recorded set is returned and the runtime
 * validates it by adoption. A new default home takes the preferred (fixed) ports when they are
 * free; a new explicitly isolated profile is given its own OS-free ports instead of claiming the
 * fixed ones, so it can run beside the default profile. The set is recorded in home.json.
 */
async function assignDesktopPorts(home, { preferred = {}, reservedPorts = [], isolated = false, warm = false } = {}) {
  const root = path.resolve(home);
  const recorded = readPorts(root);
  const reserved = new Set(reservedPorts.map(value => Number(value)));
  const chosen = new Set();
  const ports = {};
  const recordedKeys = new Set();
  for (const key of PORT_KEYS) {
    const port = recorded[key];
    if (port && !reserved.has(port) && !chosen.has(port)) {
      ports[key] = port;
      chosen.add(port);
      recordedKeys.add(key);
    }
  }
  for (const key of PORT_KEYS) {
    if (ports[key]) continue;
    const wanted = validPort(preferred[key]);
    const wantedUsable = wanted && !reserved.has(wanted) && !chosen.has(wanted);
    if (wantedUsable && warm) {
      ports[key] = wanted;
      chosen.add(wanted);
      continue;
    }
    if (isolated && key !== "postgres") {
      ports[key] = await allocatePort(reserved, chosen);
      continue;
    }
    if (wantedUsable && (await bindable(wanted))) {
      ports[key] = wanted;
      chosen.add(wanted);
      continue;
    }
    ports[key] = await allocatePort(reserved, chosen);
  }
  if (!warm) {
    for (const key of recordedKeys) {
      if (!(await bindable(ports[key]))) {
        throw new HomeError(
          `Port ${ports[key]} (${PORT_LABELS[key]}) is already in use by another MyTutorOS profile or another program. ` +
            "Close that one or reset this profile, then start MyTutorOS again.",
        );
      }
    }
  }
  const manifest = readManifest(root);
  if (!manifest.ports || PORT_KEYS.some(key => ports[key] !== recorded[key])) recordPorts(root, ports);
  return { ...ports };
}

/**
 * The PostgreSQL port for this home. A home that already has one keeps it, and a recorded port that
 * another program holds is refused by name, never reused. A new home takes the preferred port when it
 * is free, otherwise a free port from the OS, and records it.
 */
async function assignPostgresPort(home, { preferred, warm = false } = {}) {
  const root = path.resolve(home);
  const recorded = readPostgresPort(root);
  if (recorded) {
    if (!warm && !(await bindable(recorded))) {
      throw new HomeError(`PostgreSQL port ${recorded} is already in use by another program. Close it and start MyTutorOS again.`);
    }
    return recorded;
  }
  const port = preferred && (warm || (await bindable(preferred))) ? preferred : await freePort();
  recordPostgresPort(root, port);
  return port;
}

/** Human-readable reasons the home is unusable; an empty list means it is ready. */
function problems(home) {
  const root = path.resolve(home);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return [`${root} does not exist`];
  try {
    readManifest(root);
  } catch (error) {
    return [error.message];
  }
  const found = [];
  for (const relative of [...LAYOUT, ...LIFECYCLE_FILES]) {
    if (!fs.existsSync(path.join(root, relative))) found.push(`${relative} is missing`);
  }
  return found;
}

module.exports = { HomeError, KIND, LAYOUT, LIFECYCLE_FILES, PORT_KEYS, SCHEMA, assignDesktopPorts, assignPostgresPort, initHome, manifestPath, problems, readManifest, readPorts, readPostgresPort, recordPorts, recordPostgresPort };
