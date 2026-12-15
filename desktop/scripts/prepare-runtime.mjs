#!/usr/bin/env node

/**
 * Stage everything the desktop app ships, from pinned and verified sources.
 *
 *   runtime/python/            CPython 3.13 (python-build-standalone, relocatable) with the desktop's
 *                              locked dependencies (desktop/requirements/windows-x64-desktop.lock.txt,
 *                              hashed); pure-Python site-packages are zipped into python/lib.zip
 *                              (item 482) so an isolated profile links thousands fewer files at
 *                              first start, and src/monolith.js puts lib.zip on PYTHONPATH
 *   runtime/app-src/           the monolith's Python sources (the same paths the product image copies)
 *                              plus alembic.ini, platform_migrations and mtos_desktop
 *   runtime/postgres/          PostgreSQL 16 binaries from @embedded-postgres/windows-x64 (pinned),
 *                              with the VC++ runtime app-local in postgres/bin and its notice
 *                              beside the DLLs
 *   runtime/mailpit/           mailpit 1.22.3 and its MIT LICENSE, both from the pinned zip that is
 *                              verified by SHA-256 before it is extracted
 *   runtime/web/               the Next.js production build of monolith/application/web (standalone)
 *   runtime/runtime.7z         all of the above, in one solid archive, plus 7za.exe to extract it
 *   runtime/pgdata-template/   a build-time PostgreSQL cluster migrated to the shipped head, so a
 *                              first start copies it instead of running initdb + every migration
 *                              (item 475); it ships loopback trust auth and the first start sets
 *                              its own generated password, then tightens pg_hba to scram-sha-256
 *   runtime/manifest.json      versions, digests and the archive digest (no secrets)
 *
 * The archive is what the installer carries; the app extracts it once into the user's local data
 * folder. The monolith is read from the repository checkout, never written to, except that its web
 * build writes its own `.next-desktop` folder (ignored by git). Flags:
 *   --clean       remove runtime/ first
 *   --skip-web    keep an existing runtime/web (the build takes several minutes)
 *   --skip-python keep an existing runtime/python and app-src (both must already be staged)
 *   --skip-db-template  do not stage pgdata-template (dev iteration; release builds never skip)
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { findMissingImports, formatReport } from "./check-runtime-imports.mjs";
import { stageMailpitPayload, stageMsvcNotice } from "./stage-notices.mjs";

const require = createRequire(import.meta.url);
// The marketplace origin rule, shared with the desktop transport (plain CommonJS, no side effects).
const { resolveMarketplaceBase } = require("../src/marketplace-origin.js");
// The desktop database identity, shared with src/monolith.js: the template cluster is created
// for exactly this user and database, or first-start adoption would set the wrong password.
const { DATABASE } = require("../src/config.js");

/**
 * 7zip-bin is a packaged binary from devDependencies. It is loaded on first use, not at import,
 * so the pre-merge gate can import this module and prove the staging helpers still load without
 * installing the desktop's whole node_modules tree.
 */
let sevenZipModule;
function sevenZipBin() {
  return (sevenZipModule ??= require("7zip-bin"));
}

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "..");
const monolithRoot = path.join(repoRoot, "monolith");
const appRoot = path.join(monolithRoot, "application");
const runtimeRoot = path.resolve(process.env.MYTUTOROS_RUNTIME_DIR || path.join(desktopRoot, "runtime"));
const cacheDir = path.join(runtimeRoot, ".cache");
const args = new Set(process.argv.slice(2));

const PYTHON_VERSION = "3.13";
const LOCK_FILE = path.join(desktopRoot, "requirements", "windows-x64-desktop.lock.txt");
const MAILPIT = {
  version: "1.22.3",
  url: "https://github.com/axllent/mailpit/releases/download/v1.22.3/mailpit-windows-amd64.zip",
  sha256: "93eba6c05d6cf996c77554e4b823c023c7a8925448baaa77bbc59ee4dbd2d08f",
};
const WEB_DIST = ".next-desktop";
/**
 * The x64 VC++ 2015-2022 runtime, carried by the app because Windows does not provide it.
 *
 * PostgreSQL is built with the MSVC runtime. postgres.exe, initdb.exe and pg_ctl.exe import
 * VCRUNTIME140.dll, and initdb.exe also loads icuuc67.dll, which imports MSVCP140.dll. A machine
 * with the VC++ redistributable installed has both in C:\Windows\System32, which is why a build
 * machine works and a clean one reports "The database cluster could not be created". Copying from
 * System32 would only move that dependency, so the files are pinned in the repository with their
 * SHA-256 and staged beside the binaries. The staged Python carries an older 14.44 pair; all three
 * here come from the same 14.51 redistributable, so msvcp140 and vcruntime140 are never mixed.
 */
const MSVC_RUNTIME = {
  version: "14.51.36247.0",
  dir: path.join(desktopRoot, "vendor", "msvc-runtime", "x64"),
  files: {
    "msvcp140.dll": "7c26614e1d733892c2deac7e245ce115504b1d80592dd0a01b08e3e5a55f89ca",
    "vcruntime140.dll": "d1f4225df2cd877dbf130d5668a021dce3f94118455ff5ec952061c30afc9ce7",
    "vcruntime140_1.dll": "a7146c08f89fe5b04541ab507cdb59ff7b44534d4ba3c668a426c6450a03434e",
  },
};
// The product's API image copies exactly these paths (monolith/application/Dockerfile.api).
const APP_PATHS = ["mytutoros", "mytutoros_cli", "platform_migrations", "packages", "alembic.ini", "pyproject.toml"];
const SKIP_NAMES = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", "tests"]);

function log(message) {
  process.stdout.write(`[prepare-runtime] ${message}\n`);
}

function fail(message) {
  process.stderr.write(`[prepare-runtime] ${message}\n`);
  process.exit(1);
}

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: "inherit", windowsHide: true, shell: false, ...options });
  if (result.error) fail(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} exited with ${result.status}`);
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function dirSize(target) {
  if (!existsSync(target)) return 0;
  const stats = statSync(target);
  if (!stats.isDirectory()) return stats.size;
  let total = 0;
  for (const name of readdirSync(target)) total += dirSize(path.join(target, name));
  return total;
}

/** Copy a tree, skipping caches and test folders so the installer carries only what runs. */
function copyTree(from, to) {
  cpSync(from, to, {
    recursive: true,
    filter: source => {
      const name = path.basename(source);
      if (SKIP_NAMES.has(name)) return false;
      if (name.endsWith(".pyc") || name.endsWith(".pyo")) return false;
      return true;
    },
  });
}

function requireFile(file, hint) {
  if (!existsSync(file)) fail(`${file} is missing. ${hint}`);
}

/* ---------------------------------------------------------------- web */
// The build's marketplace address, from NEXT_PUBLIC_MARKETPLACE_URL, judged by the same rule the
// desktop applies (src/marketplace-origin.js). Unset is a build with the marketplace off, recorded
// as "". A set value that is not https (or loopback http) throws: the build stops rather than
// shipping a different host or silently dropping the one that was asked for.
function buildMarketplace(env = process.env) {
  const raw = String(env.NEXT_PUBLIC_MARKETPLACE_URL || "").trim();
  if (!raw) return "";
  const base = resolveMarketplaceBase(raw);
  if (base.problem) {
    throw new Error(
      `NEXT_PUBLIC_MARKETPLACE_URL is ${base.problem}: use an https origin, or http only for localhost, 127.0.0.1 or [::1]`,
    );
  }
  return base.url;
}

// --skip-web keeps the web build as it was made, so the address it carries is the one already in the
// manifest. A different address asked for now would ship a marketplace the web build does not use.
function reusedMarketplace(env = process.env) {
  let recorded = "";
  try {
    recorded = String(JSON.parse(readFileSync(path.join(runtimeRoot, "manifest.json"), "utf8")).marketplace_url || "");
  } catch {
    recorded = "";
  }
  const wanted = buildMarketplace(env);
  if (wanted !== recorded) {
    throw new Error(
      `--skip-web keeps the web build as it was made (marketplace ${recorded || "off"}), but ` +
        `NEXT_PUBLIC_MARKETPLACE_URL asks for ${wanted || "off"}: rerun without --skip-web`,
    );
  }
  return recorded;
}

function stageWeb(marketplaceUrl = "") {
  const webDir = path.join(appRoot, "web");
  requireFile(path.join(webDir, "package.json"), "The monolith web app is not checked out.");
  if (!existsSync(path.join(webDir, "node_modules"))) {
    log("installing the web app dependencies (npm ci, first build only)");
    run("npm", ["ci", "--legacy-peer-deps"], { cwd: webDir, shell: true });
  }
  log(`building the web app for production (standalone), marketplace ${marketplaceUrl || "off"}`);
  run("npm", ["run", "build"], {
    cwd: webDir,
    shell: true,
    env: {
      ...process.env,
      MYTUTOROS_NEXT_DIST_DIR: WEB_DIST,
      MYTUTOROS_PRODUCT_ONLY: "1",
      NEXT_PUBLIC_AUTH_ENABLED: "false",
      NEXT_PUBLIC_API_BASE: "",
      // Set from the checked address, never passed through from the shell: the build inlines exactly this.
      NEXT_PUBLIC_MARKETPLACE_URL: marketplaceUrl,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  const standalone = path.join(webDir, WEB_DIST, "standalone");
  requireFile(path.join(standalone, "server.js"), "The web build did not produce a standalone server.");
  // Next rewrites the tracked next-env.d.ts to point at this build's route types. The product tree
  // must stay as it was, so the tracked file goes back to the committed version.
  spawnSync("git", ["-C", webDir, "checkout", "--", "next-env.d.ts"], { stdio: "ignore", windowsHide: true });
  const target = path.join(runtimeRoot, "web");
  rmSync(target, { recursive: true, force: true });
  cpSync(standalone, target, { recursive: true });
  // The standalone bundle needs the static chunks and public assets next to it.
  cpSync(path.join(webDir, WEB_DIST, "static"), path.join(target, WEB_DIST, "static"), { recursive: true });
  cpSync(path.join(webDir, "public"), path.join(target, "public"), { recursive: true });
  pruneWeb(target);
  log(`web -> ${target}`);
}

/** Remove build caches, source maps and type declarations the production server never reads. */
function pruneWeb(target) {
  const counters = { files: 0, bytes: 0 };
  for (const relative of [
    path.join(WEB_DIST, "cache"),
    path.join(WEB_DIST, "server", "route-cache"),
    path.join(WEB_DIST, "diagnostics"),
    path.join(WEB_DIST, "trace"),
    path.join(WEB_DIST, "types"),
  ]) {
    removeTree(path.join(target, relative), counters);
  }
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "__tests__" || entry.name === "test" || entry.name === "tests") {
          removeTree(full, counters);
        } else walk(full);
      } else {
        const extension = path.extname(entry.name).toLowerCase();
        if (extension === ".map" || extension === ".d.ts" || extension === ".d.mts" || extension === ".d.cts") {
          counters.files += 1;
          counters.bytes += statSync(full).size;
          rmSync(full, { force: true });
        }
      }
    }
  };
  walk(target);
  log(`web pruned: ${counters.files} files (${(counters.bytes / 1024 / 1024).toFixed(1)} MB)`);
}

/* ---------------------------------------------------------------- postgres */
function stagePostgres() {
  const source = path.join(desktopRoot, "node_modules", "@embedded-postgres", "windows-x64", "native");
  requireFile(path.join(source, "bin", "initdb.exe"), "Run `npm install` in desktop/ first.");
  const target = path.join(runtimeRoot, "postgres");
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  // psql is not part of this package; the desktop creates its database with the bundled Python.
  for (const tool of ["initdb.exe", "pg_ctl.exe", "postgres.exe"]) {
    requireFile(path.join(target, "bin", tool), "The PostgreSQL package is incomplete.");
  }
  // The MSVC runtime goes beside the binaries, never assumed on the machine. A missing or changed
  // file fails the build instead of shipping an installer that cannot create the cluster.
  for (const [name, digest] of Object.entries(MSVC_RUNTIME.files)) {
    const file = path.join(MSVC_RUNTIME.dir, name);
    requireFile(file, "The pinned VC++ runtime is missing from desktop/vendor/msvc-runtime/x64.");
    const actual = sha256(file);
    if (actual !== digest) fail(`${file} has SHA-256 ${actual}, expected ${digest}`);
    cpSync(file, path.join(target, "bin", name));
  }
  // The notice travels beside the DLLs, the way the 7-Zip notices travel with 7za.exe: a payload
  // that carries a third-party binary carries its terms. A missing notice fails the build.
  try {
    stageMsvcNotice(path.join(desktopRoot, "vendor", "msvc-runtime", "NOTICE.md"), path.join(target, "bin"));
  } catch (error) {
    fail(error.message);
  }
  // Read the import tables before the archive is made. Direct imports and the local DLLs they
  // load (initdb.exe -> icuuc67.dll -> MSVCP140.dll) must all be Windows DLLs or in this folder.
  const missingImports = findMissingImports(path.join(target, "bin"));
  if (missingImports.length) {
    fail(`the staged PostgreSQL binaries import DLLs this folder does not carry:\n${formatReport(missingImports)}`);
  }
  // initdb runs with --locale=C, so the translated message catalogs are never read.
  removeTree(path.join(target, "share", "locale"), { files: 0, bytes: 0 });
  log(`postgres -> ${target} (VC++ runtime ${MSVC_RUNTIME.version} app-local, notice beside the DLLs)`);
}

/* ---------------------------------------------------------------- mailpit */
async function stageMailpit() {
  const target = path.join(runtimeRoot, "mailpit");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(cacheDir, { recursive: true });
  const archive = path.join(cacheDir, `mailpit-${MAILPIT.version}-windows-amd64.zip`);
  if (!existsSync(archive) || sha256(archive) !== MAILPIT.sha256) {
    log(`downloading mailpit ${MAILPIT.version}`);
    const response = await fetch(MAILPIT.url);
    if (!response.ok) fail(`downloading mailpit failed with ${response.status}`);
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  const digest = sha256(archive);
  if (digest !== MAILPIT.sha256) {
    rmSync(archive, { force: true });
    fail(`mailpit archive digest ${digest} does not match the pinned ${MAILPIT.sha256}; nothing was staged`);
  }
  const extract = path.join(cacheDir, "mailpit-extract");
  rmSync(extract, { recursive: true, force: true });
  // 7za unpacks the zip; Expand-Archive in PowerShell 7 throws for this archive's paths.
  run(sevenZipBin().path7za, ["x", archive, `-o${extract}`, "-y"], { stdio: "ignore" });
  mkdirSync(target, { recursive: true });
  try {
    stageMailpitPayload(extract, target, MAILPIT.version);
  } catch (error) {
    fail(error.message);
  }
  rmSync(extract, { recursive: true, force: true });
  log(`mailpit -> ${target} (mailpit.exe + LICENSE, sha256 verified)`);
}

/* ---------------------------------------------------------------- python */
function findPythonHome() {
  const configured = String(process.env.MYTUTOROS_PYTHON_HOME || "").trim();
  if (configured) return path.resolve(configured);
  const found = spawnSync("uv", ["python", "find", PYTHON_VERSION], { encoding: "utf8", windowsHide: true, shell: false });
  if (found.status === 0 && found.stdout.trim()) return path.dirname(found.stdout.trim().split(/\r?\n/).pop());
  fail(
    `no CPython ${PYTHON_VERSION} found. Install one with \`uv python install ${PYTHON_VERSION}\` or set MYTUTOROS_PYTHON_HOME to a portable CPython directory.`,
  );
  return "";
}

function stagePython() {
  requireFile(LOCK_FILE, "The Windows dependency lock is missing.");
  const target = path.join(runtimeRoot, "python");
  rmSync(target, { recursive: true, force: true });
  // Resolve the real directory first: uv's `cpython-3.13` is a link, and cpSync would copy the link.
  const home = realpathSync(findPythonHome());
  requireFile(path.join(home, "python.exe"), "The Python source is not a portable CPython directory.");
  cpSync(home, target, { recursive: true });
  // uv marks its own installs as externally managed. This copy belongs to the app, so the marker
  // goes; the original interpreter is not touched.
  rmSync(path.join(target, "Lib", "EXTERNALLY-MANAGED"), { force: true });
  const interpreter = path.join(target, "python.exe");
  log("installing the locked product dependencies into the staged Python (hashes required)");
  run("uv", ["pip", "install", "--python", interpreter, "--require-hashes", "--quiet", "-r", LOCK_FILE]);
  prunePython(target);
  log(`python -> ${interpreter}`);
}

const PRUNE_DIRS = new Set(["__pycache__", "tests", "test", "testing", "examples", "samples", "docs", "doc"]);
const PRUNE_EXTENSIONS = new Set([".pyc", ".pyo", ".pyi", ".pyx", ".pxd", ".pxi", ".c", ".h", ".lib", ".a"]);

/** Remove one tree, reporting how many files and bytes it held. */
function removeTree(target, counters) {
  if (!existsSync(target)) return;
  const stats = statSync(target);
  if (!stats.isDirectory()) {
    counters.files += 1;
    counters.bytes += stats.size;
    rmSync(target, { force: true });
    return;
  }
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    removeTree(path.join(target, entry.name), counters);
  }
  rmSync(target, { recursive: true, force: true });
}

/** Drop what the app never imports at runtime: caches, test suites, type stubs and build headers. */
function prunePython(pythonRoot) {
  const counters = { files: 0, bytes: 0 };
  // The server never opens a GUI or compiles a package, so Tcl/Tk, the CPython test suite,
  // headers and import libraries are not part of the runtime.
  for (const relative of [
    "Lib/test",
    "Lib/idlelib",
    "Lib/turtledemo",
    "Lib/ensurepip",
    "Lib/tkinter",
    "tcl",
    "include",
    "libs",
    "Scripts",
    // pip is only needed while staging; the app never installs packages at runtime.
    "Lib/site-packages/pip",
    "DLLs/_tkinter.pyd",
    "tcl86t.dll",
    "tk86t.dll",
  ]) {
    removeTree(path.join(pythonRoot, relative), counters);
  }
  const site = path.join(pythonRoot, "Lib", "site-packages");
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (PRUNE_DIRS.has(entry.name)) removeTree(full, counters);
        else walk(full);
      } else if (PRUNE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        counters.files += 1;
        counters.bytes += statSync(full).size;
        rmSync(full, { force: true });
      }
    }
  };
  if (existsSync(site)) walk(site);
  log(`python pruned: ${counters.files} files (${(counters.bytes / 1024 / 1024).toFixed(1)} MB)`);
}

/**
 * Extensions a package may carry and still load correctly from a zip (item 482).
 * Anything else — native binaries, data files a package reads through `__file__`
 * paths, schemas — keeps the package on disk, untouched. The classifier is
 * deliberately conservative: when in doubt, the package stays unpacked and the
 * first start simply links it like everything else.
 */
const ZIP_SAFE_EXTENSIONS = new Set([".py", ".pyc", ".pyi", ".typed", ".md", ".txt", ".keep", ""]);

/** Classify one top-level site-packages directory: zip-safe only when every file is. */
function classifyPurePackage(dir) {
  let files = 0;
  const walk = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) return false;
      if (entry.isDirectory()) {
        if (!walk(full)) return false;
      } else if (entry.isFile()) {
        files += 1;
        if (!ZIP_SAFE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) return false;
      } else {
        return false;
      }
    }
    return true;
  };
  return walk(dir) ? { safe: true, files } : { safe: false, files };
}

/**
 * Zip every pure-Python top-level package into `python/lib.zip` and remove the
 * loose copies (item 482). Seeding an isolated profile hardlinks the whole runtime
 * tree file by file; the pure SDKs alone were ~9k small files of the ~23k total,
 * and zipimport loads them identically. `src/monolith.js` adds lib.zip to
 * PYTHONPATH when it exists. Returns what was zipped, for logs and tests.
 */
function zipPureSitePackages(pythonRoot) {
  const site = path.join(pythonRoot, "Lib", "site-packages");
  if (!existsSync(site)) return { packages: [], files: 0 };
  const pure = [];
  let files = 0;
  for (const entry of readdirSync(site, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.endsWith(".dist-info") || entry.name === "__pycache__") continue;
    const verdict = classifyPurePackage(path.join(site, entry.name));
    if (verdict.safe) {
      pure.push(entry.name);
      files += verdict.files;
    }
  }
  if (!pure.length) {
    log("python zip: no pure site-packages to zip");
    return { packages: pure, files };
  }
  const zipPath = path.join(pythonRoot, "lib.zip");
  // Append, never delete first: a reused python tree (--skip-python) may already carry a lib.zip
  // from an earlier staging, and its packages must survive a re-run that only finds new ones.
  run(sevenZipBin().path7za, ["a", "-tzip", "-mx=5", zipPath, ...pure], { cwd: site, stdio: "inherit" });
  if (!existsSync(zipPath)) fail("the site-packages zip was not created");
  for (const name of pure) rmSync(path.join(site, name), { recursive: true, force: true });
  log(`python zip: ${pure.length} pure packages (${files} files) -> lib.zip`);
  return { packages: pure, files };
}

function stageAppSource() {
  const target = path.join(runtimeRoot, "app-src");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const entry of APP_PATHS) {
    const source = path.join(appRoot, entry);
    requireFile(source, "The monolith checkout is incomplete.");
    copyTree(source, path.join(target, entry));
  }
  copyTree(path.join(desktopRoot, "python", "mtos_desktop"), path.join(target, "mtos_desktop"));
  log(`monolith sources -> ${target}`);
}

/**
 * The single Alembic head of the staged migrations, or null when it cannot be read. The desktop
 * compares it with alembic_version on start and skips `alembic upgrade head` when they match.
 */
function migrationHead(appSource) {
  const versions = path.join(appSource, "platform_migrations", "versions");
  if (!existsSync(versions)) return null;
  const revisions = new Set();
  const parents = new Set();
  for (const name of readdirSync(versions)) {
    if (!name.endsWith(".py")) continue;
    const text = readFileSync(path.join(versions, name), "utf8");
    const revision = /^\s*revision(?::\s*str)?\s*=\s*["']([^"']+)["']/m.exec(text);
    if (revision) revisions.add(revision[1]);
    const down = /^\s*down_revision[^=]*=\s*([^\n]+)/m.exec(text);
    if (down) for (const match of down[1].matchAll(/["']([^"']+)["']/g)) parents.add(match[1]);
  }
  const heads = [...revisions].filter(revision => !parents.has(revision));
  return heads.length === 1 ? heads[0] : null;
}

/* ---------------------------------------------------------------- database template */

/** Run a command for its exit status, throwing (not exiting) so callers can clean up first. */
function runChecked(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: "inherit", windowsHide: true, shell: false, ...options });
  if (result.error) throw new Error(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
  return result;
}

/** An OS-assigned free loopback port for the throwaway build-time cluster. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * Comment out the postmaster-context settings the desktop passes on the start command line
 * (src/monolith.js), so the shipped conf agrees with the running server by construction and
 * the adoption reload stays quiet (item 482). Already-commented lines are left alone.
 */
function sanitizeTemplatePostgresqlConf(text) {
  return text.replace(
    /^\s*(max_connections|listen_addresses|port)\s*=.*$/gm,
    "# $1 is set by src/monolith.js at start time (desktop staging)",
  );
}

/**
 * Stage pgdata-template: initdb a throwaway cluster for the desktop user, create the desktop
 * database, migrate it to the shipped head, stop it cleanly and loosen its loopback pg_hba
 * lines to trust. First-start adoption (src/monolith.js) sets the home's generated password
 * over that trust connection and tightens pg_hba back to scram-sha-256 before any pooled
 * connection exists. The build password is random per build and discarded with the work dir.
 */
async function stageDbTemplate() {
  const postgresBin = path.join(runtimeRoot, "postgres", "bin");
  const python = path.join(runtimeRoot, "python", "python.exe");
  const appSource = path.join(runtimeRoot, "app-src");
  for (const [file, hint] of [
    [path.join(postgresBin, "initdb.exe"), "stagePostgres has not run."],
    [path.join(postgresBin, "pg_ctl.exe"), "stagePostgres has not run."],
    [python, "stagePython has not run."],
    [path.join(appSource, "alembic.ini"), "stageAppSource has not run."],
  ]) {
    requireFile(file, hint);
  }
  const work = path.join(cacheDir, "dbtemplate");
  const pgdata = path.join(work, "pgdata");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(pgdata, { recursive: true });
  const port = await freePort();
  const buildPassword = randomBytes(32).toString("hex");
  const pwfile = path.join(work, "build-password.tmp");
  const pgctl = args => runChecked(path.join(postgresBin, "pg_ctl.exe"), ["-D", pgdata, ...args]);
  let started = false;
  try {
    log(`staging the database template on loopback port ${port} (initdb + migrations at build time)`);
    writeFileSync(pwfile, `${buildPassword}\n`, { encoding: "utf8", mode: 0o600 });
    runChecked(path.join(postgresBin, "initdb.exe"), [
      "-D", pgdata, "-U", DATABASE.user, "--pwfile", pwfile, "--auth=scram-sha-256", "-E", "UTF8", "--locale=C",
    ]);
    rmSync(pwfile, { force: true });
    pgctl(["-l", path.join(work, "postgres.log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c max_connections=10`, "-w", "-t", "120", "start"]);
    started = true;
    const env = { ...process.env, PYTHONNOUSERSITE: "1" };
    const adminUrl = `postgresql://${DATABASE.user}:${buildPassword}@127.0.0.1:${port}/postgres`;
    runChecked(python, ["-m", "mtos_desktop.database"], {
      cwd: appSource,
      env: { ...env, MTOS_ADMIN_DATABASE_URL: adminUrl },
    });
    runChecked(python, ["-m", "alembic", "-c", "alembic.ini", "upgrade", "head"], {
      cwd: appSource,
      env: {
        ...env,
        PLATFORM_DATABASE_URL: `postgresql+psycopg://${DATABASE.user}:${buildPassword}@127.0.0.1:${port}/${DATABASE.name}`,
      },
    });
    // Prove the template sits at the shipped head before it is archived.
    const expected = migrationHead(appSource);
    const check = spawnSync(python, ["-m", "mtos_desktop.schema_revision"], {
      cwd: appSource,
      windowsHide: true,
      shell: false,
      encoding: "utf8",
      env: { ...env, MTOS_SCHEMA_CHECK_URL: `postgresql://${DATABASE.user}:${buildPassword}@127.0.0.1:${port}/${DATABASE.name}` },
    });
    if (check.status !== 0 || !expected || String(check.stdout || "").trim() !== expected) {
      throw new Error(
        `the template cluster is not at migration head ${expected || "(unreadable)"} (schema_revision exit ${check.status})`,
      );
    }
    pgctl(["-m", "fast", "-w", "-t", "60", "stop"]);
    started = false;
    const hbaFile = path.join(pgdata, "pg_hba.conf");
    const hba = readFileSync(hbaFile, "utf8");
    const loosened = hba.replace(
      /^(\s*host\s+all\s+all\s+(?:127\.0\.0\.1\/32|::1\/128)\s+)scram-sha-256(\s*(?:#.*)?)$/gm,
      "$1trust$2",
    );
    if (loosened === hba) throw new Error("the template pg_hba.conf has no loopback scram-sha-256 line to loosen");
    writeFileSync(hbaFile, loosened, "utf8");
    // The template conf must not fight the start-time overrides (item 482): an
    // uncommented max_connections in the shipped conf makes the adoption reload
    // log "parameter max_connections cannot be changed without restarting".
    const confFile = path.join(pgdata, "postgresql.conf");
    writeFileSync(confFile, sanitizeTemplatePostgresqlConf(readFileSync(confFile, "utf8")), "utf8");
    for (const stale of ["postmaster.pid", "postmaster.opts"]) rmSync(path.join(pgdata, stale), { force: true });
    const target = path.join(runtimeRoot, "pgdata-template");
    rmSync(target, { recursive: true, force: true });
    cpSync(pgdata, target, { recursive: true });
    log(`database template -> ${target} (migrated to ${expected}; loopback trust until first-start adoption)`);
  } catch (error) {
    if (started) {
      try {
        pgctl(["-m", "immediate", "-w", "-t", "15", "stop"]);
      } catch {
        // Already down; the failure below is the one that matters.
      }
    }
    fail(`staging the database template failed: ${error.message}. Work directory kept at ${work} for inspection.`);
  }
  rmSync(work, { recursive: true, force: true });
}

/* ---------------------------------------------------------------- archive */
/**
 * The runtime goes in one solid archive, so the NSIS payload carries a handful of files instead
 * of tens of thousands, and the app extracts the archive once into the user's data folder.
 *
 * -mx=9 hung twice on this machine (7za alive, runtime.7z not growing for 28 and 49 minutes at a
 * time), so the build uses -mx=5 and stops 7z after a bounded wait. Every 10 s it prints the size
 * of the file 7z has written, so a stuck run is visible in the log instead of silent.
 */
const ARCHIVE_LEVEL = 5;
const ARCHIVE_TIMEOUT_MS = (() => {
  const configured = Number(process.env.MYTUTOROS_ARCHIVE_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 30 * 60 * 1000;
})();
const ARCHIVE_PROGRESS_MS = 10 * 1000;

function archiveBytes(archive) {
  try {
    return statSync(archive).size;
  } catch {
    return 0;
  }
}

/** Run 7z, reporting the growing archive, and never wait longer than ARCHIVE_TIMEOUT_MS. */
function writeArchive(archive, items) {
  return new Promise(resolve => {
    const started = Date.now();
    const describe = () =>
      `runtime.7z is ${(archiveBytes(archive) / 1024 / 1024).toFixed(1)} MB after ` +
      `${((Date.now() - started) / 1000).toFixed(0)} s`;
    const child = spawn(
      sevenZipBin().path7za,
      // -bso0: no standard output at all. -bd alone still leaves the file list on stdout, and 7z
      // blocks in write() once the inherited pipe is full and its reader stops draining it — the
      // 0.0.7 hangs measured at 0, 32, 52.8 and 86.8 MB, each with the archive frozen and the
      // process at ~0 % CPU. With no stdout there is no pipe to fill; the size log below is the
      // progress now, and errors still reach stderr. -y: no prompt can wait for an answer.
      ["a", "-t7z", `-mx=${ARCHIVE_LEVEL}`, "-mmt=on", "-bd", "-bso0", "-y", archive, ...items],
      { cwd: runtimeRoot, stdio: "inherit", windowsHide: true, shell: false },
    );
    let timedOut = false;
    let settled = false;
    let progress;
    let deadline;
    const settle = finish => {
      if (settled) return;
      settled = true;
      clearInterval(progress);
      clearTimeout(deadline);
      finish();
    };
    progress = setInterval(() => log(describe()), ARCHIVE_PROGRESS_MS);
    deadline = setTimeout(() => {
      timedOut = true;
      log(`7z has run for ${Math.round(ARCHIVE_TIMEOUT_MS / 1000)} s; stopping it (${describe()})`);
      child.kill("SIGKILL");
      // A killed child that never reports an exit must not leave the build waiting either.
      const giveUp = setTimeout(() => {
        settle(() =>
          fail(
            `7z did not finish within ${Math.round(ARCHIVE_TIMEOUT_MS / 1000)} s and could not be stopped: ` +
              `${describe()}. The staged runtime is left in place.`,
          ),
        );
      }, 15_000);
      giveUp.unref();
    }, ARCHIVE_TIMEOUT_MS);
    child.on("error", error => settle(() => fail(`7z failed to start: ${error.message}`)));
    child.on("exit", (code, signal) => {
      const detail = describe();
      if (code === 0) return settle(resolve);
      if (timedOut) {
        return settle(() =>
          fail(
            `7z did not finish within ${Math.round(ARCHIVE_TIMEOUT_MS / 1000)} s and was stopped: ` +
              `${detail}. The staged runtime is left in place; rerun prepare-runtime, and if it ` +
              "happens again raise MYTUTOROS_ARCHIVE_TIMEOUT_MS.",
          ),
        );
      }
      return settle(() => fail(`7z exited with ${signal || `code ${code}`} (${detail})`));
    });
  });
}

async function stageArchive() {
  const items = ["app-src", "python", "postgres", "mailpit", "web", "pgdata-template"].filter(name =>
    existsSync(path.join(runtimeRoot, name)),
  );
  for (const required of ["app-src", "python", "postgres", "mailpit", "web"]) {
    if (!items.includes(required)) fail(`the staged runtime is missing ${required}; run prepare-runtime without --skip-*`);
  }
  if (!args.has("--skip-db-template") && !items.includes("pgdata-template")) {
    fail("the staged runtime is missing pgdata-template; run prepare-runtime without --skip-db-template");
  }
  const sevenZipTarget = path.join(runtimeRoot, "7za.exe");
  cpSync(sevenZipBin().path7za, sevenZipTarget);
  for (const license of ["7zip-COPYING.txt", "7zip-LICENSE.txt"]) {
    cpSync(path.join(desktopRoot, "assets", license), path.join(runtimeRoot, license));
  }
  const archive = path.join(runtimeRoot, "runtime.7z");
  rmSync(archive, { force: true });
  log(
    `archiving the staged runtime (7z -mx=${ARCHIVE_LEVEL}, ` +
      `${Math.round(ARCHIVE_TIMEOUT_MS / 1000)} s limit, size every ${ARCHIVE_PROGRESS_MS / 1000} s)`,
  );
  await writeArchive(archive, items);
  const digest = sha256(archive);
  const bytes = statSync(archive).size;
  for (const item of items) rmSync(path.join(runtimeRoot, item), { recursive: true, force: true });
  log(`runtime archive -> ${path.basename(archive)} (${(bytes / 1024 / 1024).toFixed(1)} MB)`);
  return { file: path.basename(archive), format: "7z", sha256: digest, bytes };
}

/* ---------------------------------------------------------------- main */
/**
 * The public Google OAuth client ID for this build, or "".
 *
 * A Desktop-app client is a public client, so this value is not a secret; it is still kept out of
 * git. The owner supplies it in `desktop/oauth.local.json` (gitignored) or in
 * MYTUTOROS_GOOGLE_CLIENT_ID. A build without one simply has no Google sign-in.
 */
function googleClientId() {
  const local = path.join(desktopRoot, "oauth.local.json");
  const fromFile = () => {
    try {
      const value = JSON.parse(readFileSync(local, "utf8")).google_client_id;
      return typeof value === "string" ? value.trim() : "";
    } catch {
      return "";
    }
  };
  const id = (process.env.MYTUTOROS_GOOGLE_CLIENT_ID || fromFile()).trim();
  if (id && !id.endsWith(".apps.googleusercontent.com")) {
    fail("MYTUTOROS_GOOGLE_CLIENT_ID does not look like a Google client ID");
  }
  if (id) log(`google client id -> ${id.slice(0, 12)}… (public)`);
  else log("no google client id; Google sign-in stays off in this build");
  return id;
}

async function main() {
  if (args.has("--clean")) rmSync(runtimeRoot, { recursive: true, force: true });
  mkdirSync(runtimeRoot, { recursive: true });
  if (!args.has("--skip-python")) {
    stagePython();
    stageAppSource();
  }
  stagePostgres();
  await stageMailpit();
  const webTarget = path.join(runtimeRoot, "web");
  const reuseWeb = args.has("--skip-web") && existsSync(path.join(webTarget, "server.js"));
  const marketplaceUrl = reuseWeb ? reusedMarketplace() : buildMarketplace();
  if (!reuseWeb) stageWeb(marketplaceUrl);
  else {
    pruneWeb(webTarget);
    log(`web reused and pruned -> ${webTarget}`);
  }
  if (!args.has("--skip-db-template")) await stageDbTemplate();
  // Zip last (item 482): stageDbTemplate runs the staged interpreter, so the loose
  // site-packages must stay intact until it is done; the copy it leaves behind
  // (including its __pycache__ .pyc files) is exactly what the classifier allows.
  zipPureSitePackages(path.join(runtimeRoot, "python"));
  // Read the staged sources before stageArchive deletes them: the migration head is what lets the
  // app skip `alembic upgrade head` on a start whose schema is already current.
  const migrationHeadValue = migrationHead(path.join(runtimeRoot, "app-src"));
  const archive = await stageArchive();
  const manifest = {
    staged_at: new Date().toISOString(),
    python: PYTHON_VERSION,
    lock: path.relative(desktopRoot, LOCK_FILE).replaceAll("\\", "/"),
    lock_sha256: sha256(LOCK_FILE),
    postgres: "16.16.0-beta.19 (@embedded-postgres/windows-x64)",
    mailpit: MAILPIT.version,
    mailpit_sha256: MAILPIT.sha256,
    web_dist: WEB_DIST,
    // The origin the web build inlined (empty: a build with the marketplace off). The desktop reads it
    // as its last source, so the packaged transport and the packaged web page agree on one address.
    marketplace_url: marketplaceUrl,
    migration_head: migrationHeadValue,
    db_template_head: args.has("--skip-db-template") ? null : migrationHeadValue,
    google_client_id: googleClientId(),
    archive,
  };
  writeFileSync(path.join(runtimeRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  log(`runtime ready at ${runtimeRoot} (${(dirSize(runtimeRoot) / 1024 / 1024).toFixed(1)} MB)`);
}

/*
 * The staging helpers are exported so the pre-merge gate can import this file and check that it
 * still parses and that each helper is defined, without running a build. Importing must stay
 * side-effect free: only a direct `node scripts/prepare-runtime.mjs` run starts one.
 */
export {
  stageWeb,
  stagePostgres,
  stageMailpit,
  stagePython,
  stageAppSource,
  stageArchive,
  stageDbTemplate,
  migrationHead,
  googleClientId,
  buildMarketplace,
  reusedMarketplace,
  classifyPurePackage,
  zipPureSitePackages,
  sanitizeTemplatePostgresqlConf,
};

const invokedDirectly = (() => {
  if (!process.argv[1]) return false;
  const called = path.resolve(process.argv[1]);
  const self = fileURLToPath(import.meta.url);
  // Windows paths are case-insensitive and argv keeps the caller's casing.
  return process.platform === "win32" ? called.toLowerCase() === self.toLowerCase() : called === self;
})();
if (invokedDirectly) main().catch(error => fail(error.stack || error.message));
