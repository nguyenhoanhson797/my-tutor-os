/**
 * Where the bundled pieces of the monolith live.
 *
 * A packaged install has them under `<resources>/runtime`, staged by scripts/prepare-runtime.mjs:
 *
 *   runtime/python/python.exe     a relocatable CPython 3.13 with the product's locked dependencies
 *   runtime/app-src/              the monolith's Python sources, alembic.ini, platform_migrations,
 *                                 and mtos_desktop (the desktop entry points)
 *   runtime/postgres/bin/         PostgreSQL 16 (initdb, pg_ctl, psql, postgres)
 *   runtime/mailpit/mailpit.exe   the local mail inbox the product uses for verification mail
 *   runtime/web/server.js         the Next.js production standalone server
 *
 * A development checkout uses `desktop/runtime`, the same layout. MYTUTOROS_RUNTIME_DIR overrides it.
 */

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { spawn } = require("node:child_process");

class RuntimeError extends Error {}

function runtimeRoot({ resourcesPath = process.resourcesPath, here = __dirname } = {}) {
  const configured = String(process.env.MYTUTOROS_RUNTIME_DIR || "").trim();
  if (configured) return path.resolve(configured);
  if (resourcesPath && fs.existsSync(path.join(resourcesPath, "runtime"))) {
    return path.join(resourcesPath, "runtime");
  }
  return path.join(path.resolve(here, ".."), "runtime");
}

/** Every path the monolith runtime needs, or a RuntimeError naming what is missing. */
function resolveRuntime(options = {}) {
  const root = options.root ? path.resolve(options.root) : runtimeRoot(options);
  // The build manifest sits next to the archive in the installed resources folder; it is not part
  // of the extracted tree, so it is carried over explicitly.
  const manifest = options.manifest !== undefined ? options.manifest : readManifestOrNull(root);
  const paths = {
    root,
    manifest,
    python: path.join(root, "python", "python.exe"),
    appSrc: path.join(root, "app-src"),
    postgresBin: path.join(root, "postgres", "bin"),
    mailpit: path.join(root, "mailpit", "mailpit.exe"),
    webServer: path.join(root, "web", "server.js"),
    webDir: path.join(root, "web"),
  };
  const required = [
    [paths.python, "the Python runtime"],
    [path.join(paths.appSrc, "mytutoros", "app", "platform_agent.py"), "the monolith sources"],
    [path.join(paths.appSrc, "alembic.ini"), "the migration configuration"],
    [path.join(paths.postgresBin, "initdb.exe"), "the PostgreSQL binaries"],
    [paths.mailpit, "the local mail inbox (mailpit)"],
    [paths.webServer, "the production web build"],
  ];
  const missing = required.filter(([file]) => !fs.existsSync(file)).map(([, label]) => label);
  if (missing.length) {
    // This string reaches the end user, so it names no build command; the README covers staging.
    throw new RuntimeError(
      `MyTutorOS is missing part of its local runtime (${missing.join(", ")}). ` +
        "Reinstall MyTutorOS to repair this copy, then open it again.",
    );
  }
  return paths;
}

/** Run 7za and forward its percentage lines. Resolves only when every file was written. */
function extractArchive(sevenZip, archive, target, onStatus) {
  return new Promise((resolve, reject) => {
    const child = spawn(sevenZip, ["x", archive, `-o${target}`, "-y", "-bsp1"], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const progress = chunk => {
      output = `${output}${String(chunk)}`.slice(-6000);
      const matches = [...output.matchAll(/(\d{1,3})%/g)];
      if (matches.length) {
        const percent = Math.min(100, Number(matches[matches.length - 1][1]));
        onStatus(`Preparing the local runtime. ${percent}%`);
      }
    };
    child.stdout.on("data", progress);
    child.stderr.on("data", progress);
    child.once("error", error => reject(new RuntimeError(`The runtime archive could not be opened: ${error.message}`)));
    child.once("exit", code => {
      if (code === 0) resolve();
      else reject(new RuntimeError(`The runtime archive could not be extracted (7za exited with ${code}).\n${output.slice(-2000)}`));
    });
  });
}

/** The manifest a packaged build carries, or null for a loose development runtime. */
function readManifest(bundled) {
  const file = path.join(bundled, "manifest.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new RuntimeError(
      `This copy of MyTutorOS has a damaged runtime manifest (${error.message}). ` +
        "Reinstall MyTutorOS to repair it.",
    );
  }
}

/**
 * The same manifest, never throwing: a loose runtime may carry none or a stale one, and that must
 * not stop a start. The build metadata is optional there.
 */
function readManifestOrNull(root) {
  try {
    return readManifest(root);
  } catch {
    return null;
  }
}

const BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY", "EEXIST"]);

/** Windows refuses a filesystem step while antivirus or a just-killed process still holds a file. */
function isBusy(error) {
  return Boolean(error && BUSY_CODES.has(error.code));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function withRetry(step, attempts = 5) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await step();
    } catch (error) {
      last = error;
      if (!isBusy(error) || attempt === attempts - 1) throw error;
      await sleep(150 * 2 ** attempt);
    }
  }
  throw last;
}

async function removeQuietly(target) {
  try {
    await withRetry(() => fs.rmSync(target, { recursive: true, force: true }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Move a folder out of the way. A rename succeeds where a delete can still be refused, so an
 * interrupted extraction never blocks the next start.
 */
async function moveAside(target, suffix) {
  const aside = `${target}.stale-${suffix}`;
  try {
    await withRetry(() => fs.renameSync(target, aside));
    return aside;
  } catch {
    return null;
  }
}

function busyRuntimeError() {
  return new RuntimeError(
    "MyTutorOS could not prepare its local runtime because Windows is still holding its files. " +
      "Close any other MyTutorOS window, then open MyTutorOS again. " +
      "If it keeps happening, use \"Open logs\" to see which file is stuck.",
  );
}

/**
 * Recreate a tree by hardlinking every file (same volume: metadata only, no data copied).
 * A file that cannot be linked (cross-volume, a locked target) is copied instead. Symlinks are
 * followed to their target. Throws when an entry can be neither linked nor copied, so the
 * caller can fall back to extracting the archive.
 *
 * Seeding is two-phase (item 475 fix): first walk the source once collecting directories and
 * files, create the directories, then place files through a bounded worker pool. Measured on
 * this machine with the packaged runtime tree: the old one-file-at-a-time loop took 45.8s
 * (NVMe, packaged cold launch) / 31.7s (NVMe bench); the pool below places the same tree in
 * ~17s on NVMe and ~21s on a spinning HDD (bench, 19-23k files). Link creation is latency-bound
 * metadata IO, so a small pool hides the latency; larger pools (32+) measured no better on NVMe
 * and worse on HDD (metadata thrash), hence the fixed modest bound rather than a CPU multiple.
 * The walk stays synchronous (directory reads are cheap and order-stable); only placement runs
 * in parallel.
 */
const LINK_CONCURRENCY = 8;

async function linkTree(source, target, top = true) {
  const dirs = [target];
  const files = [];
  const walk = (srcDir, dstDir, isTop) => {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (isTop && entry.name === ".ready") continue; // the caller stamps its own completion marker
      const from = path.join(srcDir, entry.name);
      const to = path.join(dstDir, entry.name);
      if (entry.isSymbolicLink()) {
        const real = fs.realpathSync(from);
        if (fs.statSync(real).isDirectory()) {
          dirs.push(to);
          walk(real, to, false);
        } else {
          files.push({ from: real, to });
        }
      } else if (entry.isDirectory()) {
        dirs.push(to);
        walk(from, to, false);
      } else {
        files.push({ from, to });
      }
    }
  };
  const walkStart = Date.now();
  walk(source, target, top);
  const walkMs = Date.now() - walkStart;
  const mkdirStart = Date.now();
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true });
  const mkdirMs = Date.now() - mkdirStart;

  let linked = 0;
  let copied = 0;
  const placeStart = Date.now();
  const placeFile = async ({ from, to }) => {
    try {
      await fsp.link(from, to);
      linked += 1;
    } catch {
      await fsp.copyFile(from, to);
      copied += 1;
    }
  };
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < files.length) {
      const item = files[next++];
      try {
        await placeFile(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  // Wait for every worker even after a failure: the caller removes the staging tree on
  // error, and in-flight placements must not still be writing into it when it does.
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(LINK_CONCURRENCY, files.length) }, worker),
  );
  const failedResult = results.find(result => result.status === "rejected");
  if (failedResult) throw failedResult.reason;
  // Phase timings for the cold-start log (item 482 follow-up): packaged seeding measured
  // ~22s where the isolated bench placed the same trees in ~13-15s, so the split between
  // walk/mkdir/placement (and hardlink vs copy) must be visible on the next packaged run.
  return { files: files.length, dirs: dirs.length, linked, copied, walkMs, mkdirMs, placeMs: Date.now() - placeStart };
}

/** Extract the runtime archive the installer carries into the cache, once per digest. */
async function extractBundledRuntime({ bundled, manifest, archiveInfo, cacheRoot, onStatus, seedRoot }) {
  const archive = path.join(bundled, archiveInfo.file);
  const sevenZip = path.join(bundled, "7za.exe");
  const digest = String(archiveInfo.sha256 || "").trim();
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    throw new RuntimeError(
      "This copy of MyTutorOS is missing its runtime archive digest. Reinstall MyTutorOS to repair it.",
    );
  }
  if (!fs.existsSync(archive) || !fs.existsSync(sevenZip)) {
    throw new RuntimeError(
      "This copy of MyTutorOS is incomplete: its runtime archive is missing. " +
        "Reinstall MyTutorOS to repair it.",
    );
  }
  const base = path.resolve(cacheRoot || path.join(bundled, ".extracted"));
  const runtimeDir = path.join(base, "runtime");
  const target = path.join(runtimeDir, digest);
  const stamp = `${process.pid}-${Date.now().toString(36)}`;

  /** Drop temp and stale folders an earlier interrupted start left behind. */
  const cleanStale = async () => {
    const hour = 60 * 60 * 1000;
    try {
      for (const entry of fs.readdirSync(runtimeDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(runtimeDir, entry.name);
        const temporary = entry.name.startsWith(".tmp-") || entry.name.includes(".stale-");
        if (!temporary) continue;
        let age = 0;
        try {
          age = Date.now() - fs.statSync(full).mtimeMs;
        } catch {
          age = hour;
        }
        if (age >= hour) await removeQuietly(full);
      }
    } catch {
      // Nothing to clean, or another start is doing it.
    }
  };

  const isReady = dir => fs.existsSync(path.join(dir, ".ready"));

  /** The complete folder for this digest: the canonical one, else the newest usable alternate. */
  const readyRuntime = () => {
    if (isReady(target)) return target;
    try {
      const alternates = fs
        .readdirSync(runtimeDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name.startsWith(`${digest}-`))
        .map(entry => path.join(runtimeDir, entry.name))
        .filter(dir => isReady(dir))
        .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs);
      return alternates[0] || null;
    } catch {
      return null;
    }
  };

  /**
   * Free the canonical folder if Windows lets us: rename it aside first, because a rename succeeds
   * where a delete is refused. Returns false when it stays locked, so extraction can use a sibling
   * instead of failing the start.
   */
  const prepareTarget = async () => {
    fs.mkdirSync(runtimeDir, { recursive: true });
    if (!fs.existsSync(target) || isReady(target)) return true;
    const aside = await moveAside(target, stamp);
    if (aside) {
      await removeQuietly(aside);
      return true;
    }
    return (await removeQuietly(target)) || isReady(target);
  };

  /** Best-effort removal of other digests, alternates and stale folders from this cache root. */
  const cleanupOthers = async publishDir => {
    try {
      for (const entry of fs.readdirSync(runtimeDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(runtimeDir, entry.name);
        if (full === publishDir) continue;
        const otherDigest = /^[a-f0-9]{64}$/.test(entry.name) && entry.name !== digest;
        const duplicate = entry.name.startsWith(`${digest}-`);
        if (otherDigest || duplicate || entry.name.includes(".stale-") || entry.name.startsWith(".tmp-")) {
          await removeQuietly(full);
        }
      }
    } catch {
      // The next start will try again.
    }
  };

  /** Extract into a private folder, mark it complete, then publish it with a single rename. */
  const extractOnce = async publishDir => {
    const staging = path.join(runtimeDir, `.tmp-${digest}-${stamp}`);
    await removeQuietly(staging);
    fs.mkdirSync(staging, { recursive: true });
    onStatus("Preparing the local runtime. This happens once; later starts are faster.");
    try {
      await extractArchive(sevenZip, archive, staging, onStatus);
      fs.writeFileSync(path.join(staging, ".ready"), `${new Date().toISOString()}\n`, "utf8");
    } catch (error) {
      await removeQuietly(staging);
      throw error;
    }
    try {
      await withRetry(() => fs.renameSync(staging, publishDir));
    } catch (error) {
      await removeQuietly(staging);
      if (isReady(publishDir)) return; // another start published the same folder first
      throw isBusy(error) ? busyRuntimeError() : error;
    }
    // Old versions' runtimes, stale temp folders and duplicate alternates are no longer needed.
    await cleanupOthers(publishDir);
  };

  /**
   * Seed this cache root from an already-extracted copy of the same digest (the installer's
   * shared cache, item 475): hardlink the tree instead of unpacking the archive again. The seed
   * tree is only read. Any failure returns null and the caller extracts the archive as before.
   */
  const seedFromRoot = async rootArg => {
    const seedBase = path.resolve(rootArg);
    if (seedBase === path.resolve(base)) return null;
    const seedDir = path.join(seedBase, "runtime", digest);
    if (!isReady(seedDir)) return null;
    const free = await prepareTarget();
    const publishDir = free ? target : path.join(runtimeDir, `${digest}-${stamp}`);
    const staging = path.join(runtimeDir, `.tmp-${digest}-${stamp}`);
    await removeQuietly(staging);
    fs.mkdirSync(staging, { recursive: true });
    onStatus("Preparing the local runtime. This happens once; later starts are faster.");
    try {
      const seeded = await linkTree(seedDir, staging);
      onStatus(
        `runtime seeded: ${seeded.files} files (${seeded.linked} linked, ${seeded.copied} copied), ` +
          `${seeded.dirs} dirs; walk ${seeded.walkMs}ms, mkdir ${seeded.mkdirMs}ms, place ${seeded.placeMs}ms`,
      );
      fs.writeFileSync(path.join(staging, ".ready"), `${new Date().toISOString()}\n`, "utf8");
    } catch {
      await removeQuietly(staging);
      return null;
    }
    try {
      await withRetry(() => fs.renameSync(staging, publishDir));
    } catch {
      await removeQuietly(staging);
      return isReady(publishDir) ? publishDir : null;
    }
    // Fire-and-forget: deleting a previous digest tree can take as long as extracting one,
    // and the seeded start must not wait for it. The next start retries what is left.
    void cleanupOthers(publishDir);
    return publishDir;
  };

  try {
    fs.mkdirSync(runtimeDir, { recursive: true });
    await cleanStale();
    let root = readyRuntime();
    // An installer-extracted cache hits readyRuntime without ever running extractOnce's
    // cleanup; sweep other digests best-effort in the background instead of delaying the start.
    if (root) void cleanupOthers(root);
    if (!root && seedRoot) root = await seedFromRoot(seedRoot);
    if (!root) {
      const free = await prepareTarget();
      // A folder Windows will not release (a killed 7za, antivirus, or another copy) is left alone:
      // the same archive is extracted into a sibling folder and used from there.
      const publishDir = free ? target : path.join(runtimeDir, `${digest}-${stamp}`);
      await extractOnce(publishDir);
      root = publishDir;
    }
    try {
      return resolveRuntime({ root, manifest });
    } catch (error) {
      if (!isReady(root)) throw error;
      // The folder claims to be complete but is not: rebuild it once from the archive.
      await removeQuietly(root);
      const fresh = path.join(runtimeDir, `${digest}-${stamp}-r`);
      await extractOnce(fresh);
      return resolveRuntime({ root: fresh, manifest });
    }
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    if (isBusy(error)) throw busyRuntimeError();
    throw new RuntimeError(
      `MyTutorOS could not prepare its local runtime (${error.message}). ` +
        "Close MyTutorOS and open it again; if it keeps happening, reinstall MyTutorOS.",
    );
  }
}

/**
 * Resolve the runtime, extracting the bundled archive once into the user's data folder. A loose
 * runtime (a development checkout or MYTUTOROS_RUNTIME_DIR) is used as-is.
 */
async function ensureRuntime({ resourcesPath = process.resourcesPath, here = __dirname, cacheRoot, onStatus = () => {}, seedRoot } = {}) {
  const configured = String(process.env.MYTUTOROS_RUNTIME_DIR || "").trim();
  if (configured) return resolveRuntime({ root: configured });
  const bundled = runtimeRoot({ resourcesPath, here });
  const manifest = readManifest(bundled);
  const archiveInfo = manifest && manifest.archive;
  if (!archiveInfo || !archiveInfo.file) return resolveRuntime({ root: bundled });
  // The archive is authoritative. A folder that also holds a python/ tree - an older layout, a
  // partial manual staging, or leftovers in a reused install folder - must not shadow it: that is
  // what made a dirty install target report an incomplete runtime instead of extracting.
  return extractBundledRuntime({ bundled, manifest, archiveInfo, cacheRoot, onStatus, seedRoot });
}

module.exports = { RuntimeError, ensureRuntime, extractArchive, linkTree, resolveRuntime, runtimeRoot };
