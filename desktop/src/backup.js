/**
 * Offline full snapshots of a desktop home: the PostgreSQL cluster, uploaded assets and the
 * agent's upstream state. The stack is stopped by the caller (`main.js`) before any of this runs.
 *
 * The manifest has the same shape the product's OfflineBackup writes, so the integrity rules are
 * the same: version 1, a 30-day expiry, and a sha256 per file. Restore refuses a snapshot whose
 * inventory or checksums do not match exactly, and it never deletes the current data: each
 * directory it replaces is renamed aside first.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const MANIFEST = "manifest.json";
const VERSION = 1;
const BACKUP_DAYS = 30;
const RETENTION = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const STAMP = /^\d{8}-\d{6}(-\d+)?$/;

/** Home-relative directories a snapshot carries; restore maps each one back to the same place. */
const SNAPSHOT_ROOTS = ["pgdata", "assets", path.join("state", "upstream")];

class BackupError extends Error {}

function pad(value) {
  return String(value).padStart(2, "0");
}

/** Local `YYYYMMDD-HHMMSS`, the folder name a user sees in the backups folder. */
function formatStamp(date) {
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function backupsRoot(home) {
  return path.join(path.resolve(home), "backups");
}

function manifestPath(snapshot) {
  return path.join(snapshot, MANIFEST);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on("data", chunk => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex");
}

/** Every regular file under `root`, as POSIX-relative paths. A symlink anywhere is a refusal. */
function listFiles(root, base = root, found = []) {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    const relative = path.relative(base, full).split(path.sep).join("/");
    if (entry.isSymbolicLink()) throw new BackupError(`Unsafe snapshot symlink: ${relative}`);
    if (entry.isDirectory()) listFiles(full, base, found);
    else if (entry.isFile()) found.push(relative);
  }
  return found;
}

/** Total bytes of the regular files under a directory; a missing directory is zero. */
function directoryBytes(root) {
  let total = 0;
  if (!fs.existsSync(root)) return total;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) total += directoryBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

/** The snapshots a user can restore, newest first. Only folders this module writes qualify. */
function listSnapshots(home) {
  const root = backupsRoot(home);
  if (!fs.existsSync(root)) return [];
  const snapshots = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !STAMP.test(entry.name)) continue;
    const snapshot = path.join(root, entry.name);
    const file = manifestPath(snapshot);
    if (!fs.existsSync(file)) continue;
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      // A folder with an unreadable manifest is still listed so the user can see it exists.
    }
    snapshots.push({
      name: entry.name,
      path: snapshot,
      createdAt: manifest?.created_at || "",
      expiresAt: manifest?.expires_at || "",
      bytes: directoryBytes(snapshot),
      fileCount: manifest && typeof manifest.files === "object" ? Object.keys(manifest.files).length : 0,
    });
  }
  snapshots.sort((left, right) => right.name.localeCompare(left.name));
  return snapshots;
}

/** Delete all but the newest `retention` snapshots this module wrote. */
function pruneSnapshots(home, retention = RETENTION) {
  const keep = Math.max(1, Number(retention) || RETENTION);
  const removed = [];
  for (const snapshot of listSnapshots(home).slice(keep)) {
    fs.rmSync(snapshot.path, { recursive: true, force: true });
    removed.push(snapshot.path);
  }
  return removed;
}

async function copyTree(source, target) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.cp(source, target, {
    recursive: true,
    force: true,
    errorOnExist: false,
    dereference: false,
    preserveTimestamps: true,
  });
}

/**
 * Write one full snapshot under `<home>/backups/<YYYYMMDD-HHMMSS>/`. The stack must already be
 * stopped. Returns { path, manifest, bytes }.
 */
async function createSnapshot({ home, now = new Date(), retention = RETENTION }) {
  const root = backupsRoot(home);
  await fsp.mkdir(root, { recursive: true });
  const base = formatStamp(now);
  let destination = path.join(root, base);
  for (let suffix = 1; fs.existsSync(destination); suffix += 1) destination = path.join(root, `${base}-${suffix}`);
  await fsp.mkdir(destination, { recursive: false });

  try {
    for (const relative of SNAPSHOT_ROOTS) {
      const source = path.join(path.resolve(home), relative);
      if (fs.existsSync(source)) await copyTree(source, path.join(destination, relative));
    }
    const manifest = {
      version: VERSION,
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + BACKUP_DAYS * DAY_MS).toISOString(),
      files: {},
    };
    for (const relative of listFiles(destination)) {
      if (relative === MANIFEST) continue;
      manifest.files[relative] = await sha256File(path.join(destination, relative));
    }
    await fsp.writeFile(manifestPath(destination), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    pruneSnapshots(home, retention);
    return { path: destination, manifest, bytes: directoryBytes(destination) };
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Validate a snapshot and return its manifest, or throw before anything is changed. The inventory
 * must match the manifest exactly and every checksum must hold, as OfflineBackup.restore requires.
 */
async function verifySnapshot(source, { now = new Date() } = {}) {
  const snapshot = path.resolve(source);
  if (!fs.existsSync(manifestPath(snapshot))) throw new BackupError("The backup has no manifest.json.");
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath(snapshot), "utf8"));
  } catch (error) {
    throw new BackupError(`The backup manifest is not valid JSON: ${error.message}`);
  }
  if (!manifest || manifest.version !== VERSION) throw new BackupError("This backup version is not supported.");
  const expires = Date.parse(manifest.expires_at || "");
  if (!Number.isFinite(expires) || expires < now.getTime()) throw new BackupError("This backup has expired.");

  const recorded = manifest.files && typeof manifest.files === "object" ? manifest.files : null;
  if (!recorded) throw new BackupError("The backup manifest has no file inventory.");
  const actual = listFiles(snapshot).filter(relative => relative !== MANIFEST);
  if (actual.length !== Object.keys(recorded).length || actual.some(relative => !(relative in recorded))) {
    throw new BackupError("The backup inventory does not match its manifest.");
  }
  for (const [relative, digest] of Object.entries(recorded)) {
    const file = path.join(snapshot, relative);
    if (!file.startsWith(`${snapshot}${path.sep}`) || !fs.existsSync(file)) {
      throw new BackupError(`The backup is missing ${relative}.`);
    }
    if ((await sha256File(file)) !== digest) throw new BackupError(`The backup checksum failed for ${relative}.`);
  }
  return manifest;
}

function freeAsidePath(target, suffix) {
  let candidate = `${target}${suffix}`;
  for (let index = 1; fs.existsSync(candidate); index += 1) candidate = `${target}${suffix}-${index}`;
  return candidate;
}

/**
 * Restore a verified snapshot over the home. The snapshot is checked in full before the current
 * data is touched; every directory being replaced is renamed `<name>.before-restore-<stamp>`.
 * Returns { manifest, movedAside, restored }. On failure the moved directories are put back.
 */
async function restoreSnapshot({ home, source, now = new Date() }) {
  const snapshot = path.resolve(source);
  const manifest = await verifySnapshot(snapshot, { now });
  const root = path.resolve(home);
  const suffix = `.before-restore-${formatStamp(now)}`;
  const movedAside = [];
  const restored = [];

  try {
    for (const relative of SNAPSHOT_ROOTS) {
      const from = path.join(snapshot, relative);
      if (!fs.existsSync(from)) continue; // a snapshot that never carried this directory leaves it alone
      const target = path.join(root, relative);
      if (fs.existsSync(target)) {
        const aside = freeAsidePath(target, suffix);
        await fsp.rename(target, aside);
        movedAside.push({ from: target, to: aside });
      }
      await copyTree(from, target);
      restored.push(target);
    }
  } catch (error) {
    for (const target of restored.reverse()) fs.rmSync(target, { recursive: true, force: true });
    for (const moved of movedAside.reverse()) {
      if (!fs.existsSync(moved.from)) await fsp.rename(moved.to, moved.from);
    }
    throw error;
  }
  return { manifest, movedAside, restored };
}

module.exports = {
  BACKUP_DAYS,
  BackupError,
  MANIFEST,
  RETENTION,
  SNAPSHOT_ROOTS,
  VERSION,
  createSnapshot,
  directoryBytes,
  formatBytes,
  formatStamp,
  listSnapshots,
  pruneSnapshots,
  restoreSnapshot,
  verifySnapshot,
};
