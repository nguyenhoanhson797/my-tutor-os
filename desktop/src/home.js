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

module.exports = { HomeError, KIND, LAYOUT, LIFECYCLE_FILES, SCHEMA, initHome, manifestPath, problems, readManifest };
