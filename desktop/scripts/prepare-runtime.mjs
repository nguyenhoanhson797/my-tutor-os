#!/usr/bin/env node

/**
 * Stage everything the desktop app ships, from pinned and verified sources.
 *
 *   runtime/python/            CPython 3.13 (python-build-standalone, relocatable) with the product's
 *                              locked dependencies (desktop/requirements/windows-x64.lock.txt, hashed)
 *   runtime/app-src/           the monolith's Python sources (the same paths the product image copies)
 *                              plus alembic.ini, platform_migrations and mtos_desktop
 *   runtime/postgres/          PostgreSQL 16 binaries from @embedded-postgres/windows-x64 (pinned)
 *   runtime/mailpit/           mailpit 1.22.3, verified by SHA-256 before it is extracted
 *   runtime/web/               the Next.js production build of monolith/application/web (standalone)
 *   runtime/manifest.json      what was staged, with versions and digests (no secrets)
 *
 * The monolith is read from the repository checkout, never written to, except that its web build
 * writes its own `.next-desktop` folder (ignored by git). Flags:
 *   --clean       remove runtime/ first
 *   --skip-web    keep an existing runtime/web (the build takes several minutes)
 *   --skip-python keep an existing runtime/python and app-src
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "..");
const monolithRoot = path.join(repoRoot, "monolith");
const appRoot = path.join(monolithRoot, "application");
const runtimeRoot = path.resolve(process.env.MYTUTOROS_RUNTIME_DIR || path.join(desktopRoot, "runtime"));
const cacheDir = path.join(runtimeRoot, ".cache");
const args = new Set(process.argv.slice(2));

const PYTHON_VERSION = "3.13";
const LOCK_FILE = path.join(desktopRoot, "requirements", "windows-x64.lock.txt");
const MAILPIT = {
  version: "1.22.3",
  url: "https://github.com/axllent/mailpit/releases/download/v1.22.3/mailpit-windows-amd64.zip",
  sha256: "93eba6c05d6cf996c77554e4b823c023c7a8925448baaa77bbc59ee4dbd2d08f",
};
const WEB_DIST = ".next-desktop";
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
function stageWeb() {
  const webDir = path.join(appRoot, "web");
  requireFile(path.join(webDir, "package.json"), "The monolith web app is not checked out.");
  if (!existsSync(path.join(webDir, "node_modules"))) {
    log("installing the web app dependencies (npm ci, first build only)");
    run("npm", ["ci", "--legacy-peer-deps"], { cwd: webDir, shell: true });
  }
  log("building the web app for production (standalone)");
  run("npm", ["run", "build"], {
    cwd: webDir,
    shell: true,
    env: {
      ...process.env,
      MYTUTOROS_NEXT_DIST_DIR: WEB_DIST,
      MYTUTOROS_PRODUCT_ONLY: "1",
      NEXT_PUBLIC_AUTH_ENABLED: "false",
      NEXT_PUBLIC_API_BASE: "",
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
  log(`web -> ${target}`);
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
  log(`postgres -> ${target}`);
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
  run("powershell", [
    "-NoProfile",
    "-Command",
    `Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${extract.replaceAll("'", "''")}' -Force`,
  ]);
  mkdirSync(target, { recursive: true });
  cpSync(path.join(extract, "mailpit.exe"), path.join(target, "mailpit.exe"));
  rmSync(extract, { recursive: true, force: true });
  log(`mailpit -> ${path.join(target, "mailpit.exe")} (sha256 verified)`);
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
  pruneSitePackages(target);
  log(`python -> ${interpreter}`);
}

/** Drop what the app never imports at runtime: pip and the build helpers, and the test suites of packages. */
function pruneSitePackages(pythonRoot) {
  const site = path.join(pythonRoot, "Lib", "site-packages");
  if (!existsSync(site)) return;
  let removed = 0;
  for (const name of readdirSync(site)) {
    if (name === "pip" || /^pip-\d/.test(name) || name === "__pycache__") {
      rmSync(path.join(site, name), { recursive: true, force: true });
      removed += 1;
    }
  }
  if (removed) log(`python pruned: ${removed} entries`);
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

/* ---------------------------------------------------------------- main */
async function main() {
  if (args.has("--clean")) rmSync(runtimeRoot, { recursive: true, force: true });
  mkdirSync(runtimeRoot, { recursive: true });
  if (!args.has("--skip-python")) {
    stagePython();
    stageAppSource();
  }
  stagePostgres();
  await stageMailpit();
  if (!(args.has("--skip-web") && existsSync(path.join(runtimeRoot, "web", "server.js")))) stageWeb();
  const manifest = {
    staged_at: new Date().toISOString(),
    python: PYTHON_VERSION,
    lock: path.relative(desktopRoot, LOCK_FILE).replaceAll("\\", "/"),
    lock_sha256: sha256(LOCK_FILE),
    postgres: "16.16.0-beta.19 (@embedded-postgres/windows-x64)",
    mailpit: MAILPIT.version,
    mailpit_sha256: MAILPIT.sha256,
    web_dist: WEB_DIST,
  };
  writeFileSync(path.join(runtimeRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  log(`runtime ready at ${runtimeRoot} (${(dirSize(runtimeRoot) / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch(error => fail(error.stack || error.message));
