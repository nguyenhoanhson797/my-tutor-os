#!/usr/bin/env node

/**
 * Stage the runtimes a packaged MyTutorOS install needs.
 *
 *   runtime/python/        a relocatable Python 3.12 with the API and Agent dependencies
 *   runtime/node/          optional: a standalone Node; Electron's embedded Node is the fallback
 *   runtime/web/           the Next.js standalone build (server.js, .next, public)
 *
 * The web build is always staged from the local checkout. Python and Node cannot be built
 * from this repository, so the script consumes an archive or an installed directory:
 *
 *   MYTUTOROS_PYTHON_HOME         an existing portable Python directory to copy
 *   MYTUTOROS_PYTHON_ARCHIVE      a local .zip/.tar.gz/.tar.zst portable Python
 *   MYTUTOROS_PYTHON_ARCHIVE_URL  a URL to download that archive from
 *   MYTUTOROS_NODE_HOME           an existing Node directory to copy
 *   MYTUTOROS_NODE_ARCHIVE(_URL)  a local or remote Node archive
 *
 * A missing Python source is a hard error: an installer without an interpreter is not a
 * one-click install. A missing Node source is fine because Electron embeds Node.
 */

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hubRoot = path.resolve(desktopRoot, "..");
const runtimeRoot = path.resolve(process.env.MYTUTOROS_RUNTIME_DIR || path.join(desktopRoot, "runtime"));
const platform = process.platform;
const isWindows = platform === "win32";
const clean = process.argv.includes("--clean");

function log(message) {
  process.stdout.write(`[prepare-runtime] ${message}\n`);
}

function fail(message) {
  process.stderr.write(`[prepare-runtime] ${message}\n`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) fail(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} exited with ${result.status}`);
}

function remove(target) {
  if (clean) rmSync(target, { recursive: true, force: true });
}

function stageWeb() {
  const source = path.join(hubRoot, "mytutoros-web", ".next", "standalone");
  const server = path.join(source, "server.js");
  if (!existsSync(server)) {
    fail("mytutoros-web has no standalone build; run `npm run build` in mytutoros-web first");
  }
  const target = path.join(runtimeRoot, "web");
  remove(target);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
  // A build step may not have copied these into standalone; keep the runtime self-contained.
  for (const [from, to] of [
    [path.join(hubRoot, "mytutoros-web", ".next", "static"), path.join(target, ".next", "static")],
    [path.join(hubRoot, "mytutoros-web", "public"), path.join(target, "public")],
  ]) {
    if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
  }
  log(`web -> ${target}`);
}

function extractArchive(archive, target) {
  mkdirSync(target, { recursive: true });
  const lower = archive.toLowerCase();
  if (lower.endsWith(".zip")) {
    if (isWindows) {
      run("powershell", [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${target.replaceAll("'", "''")}' -Force`,
      ]);
    } else {
      run("unzip", ["-q", archive, "-d", target]);
    }
    return;
  }
  run("tar", ["-xf", archive, "-C", target]);
}

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) fail(`downloading ${url} failed with ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const file = path.join(os.tmpdir(), `mytutoros-runtime-${Date.now()}${path.extname(new URL(url).pathname) || ".tar.gz"}`);
  writeFileSync(file, buffer);
  return file;
}

async function stagePython() {
  const target = path.join(runtimeRoot, "python");
  remove(target);
  if (existsSync(path.join(target, isWindows ? "python.exe" : path.join("bin", "python3")))) {
    log(`python already staged at ${target}`);
  } else {
    const home = String(process.env.MYTUTOROS_PYTHON_HOME || "").trim();
    const archive = String(process.env.MYTUTOROS_PYTHON_ARCHIVE || "").trim();
    const url = String(process.env.MYTUTOROS_PYTHON_ARCHIVE_URL || "").trim();
    rmSync(target, { recursive: true, force: true });
    if (home) {
      cpSync(path.resolve(home), target, { recursive: true });
      log(`python copied from ${home}`);
    } else if (archive) {
      extractArchive(path.resolve(archive), target);
      log(`python extracted from ${archive}`);
    } else if (url) {
      const file = await download(url);
      try {
        extractArchive(file, target);
        log(`python downloaded from ${url}`);
      } finally {
        rmSync(file, { force: true });
      }
    } else {
      fail(
        "no Python runtime source. Set MYTUTOROS_PYTHON_HOME, MYTUTOROS_PYTHON_ARCHIVE or " +
          "MYTUTOROS_PYTHON_ARCHIVE_URL. A relocatable 3.12 build (python-build-standalone) is expected.",
      );
    }
  }

  const interpreter = findInterpreter(target);
  if (!interpreter) fail(`no Python interpreter found in ${target}`);
  const requirements = path.join(runtimeRoot, "requirements.txt");
  writeFileSync(requirements, dependencyList(), "utf8");
  run(interpreter, [
    "-m",
    "pip",
    "install",
    "--no-warn-script-location",
    "--disable-pip-version-check",
    // The staged interpreter belongs to this app, not the host; a portable build may
    // still carry an EXTERNALLY-MANAGED marker (PEP 668), which is not our operator.
    "--break-system-packages",
    "-r",
    requirements,
  ]);
  rmSync(requirements, { force: true });
  prunePython(target, interpreter);
  log(`python ready at ${interpreter}`);
}

/**
 * Remove what the app never imports at runtime. pip is a build tool only; the staged
 * interpreter is never asked to install anything, and its ~850 files are a visible part
 * of an install that already copies tens of thousands of files.
 */
function prunePython(target, interpreter) {
  const lib = existsSync(path.join(target, "Lib", "site-packages"))
    ? path.join(target, "Lib", "site-packages")
    : path.join(target, "lib", `python${interpreterVersion(interpreter)}`, "site-packages");
  if (!existsSync(lib)) return;
  let removed = 0;
  for (const name of readdirSync(lib)) {
    if (name === "pip" || /^pip-\d/.test(name)) {
      rmSync(path.join(lib, name), { recursive: true, force: true });
      removed += 1;
    }
  }
  if (removed) log(`python pruned: ${removed} pip entries`);
}

function interpreterVersion(interpreter) {
  const result = spawnSync(interpreter, ["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"], {
    encoding: "utf8",
  });
  return String(result.stdout || "").trim() || "3.12";
}

function findInterpreter(root) {
  const candidates = isWindows
    ? [path.join(root, "python.exe"), path.join(root, "python", "python.exe")]
    : [path.join(root, "bin", "python3"), path.join(root, "python", "bin", "python3"), path.join(root, "bin", "python")];
  return candidates.find(candidate => existsSync(candidate)) || null;
}

/** Read the `dependencies = [...]` arrays from both pyprojects. */
function dependencyList() {
  const names = new Set();
  for (const repo of ["mytutoros-api", "mytutoros-agent"]) {
    const file = path.join(hubRoot, repo, "pyproject.toml");
    if (!existsSync(file)) fail(`${file} is missing`);
    const text = readFileSync(file, "utf8");
    const block = text.match(/^dependencies\s*=\s*\[(.*?)^\]/ms);
    if (!block) continue;
    for (const match of block[1].matchAll(/"([^"]+)"/g)) names.add(match[1]);
  }
  if (names.size === 0) fail("no dependencies were found in the pyproject files");
  return `${[...names].sort().join("\n")}\n`;
}

function stageNode() {
  const target = path.join(runtimeRoot, "node");
  remove(target);
  const home = String(process.env.MYTUTOROS_NODE_HOME || "").trim();
  const archive = String(process.env.MYTUTOROS_NODE_ARCHIVE || "").trim();
  const url = String(process.env.MYTUTOROS_NODE_ARCHIVE_URL || "").trim();
  if (!home && !archive && !url) {
    rmSync(target, { recursive: true, force: true });
    log("no Node source configured; the packaged app uses Electron's embedded Node");
    return;
  }
  return (async () => {
    rmSync(target, { recursive: true, force: true });
    if (home) {
      cpSync(path.resolve(home), target, { recursive: true });
      log(`node copied from ${home}`);
    } else if (archive) {
      extractArchive(path.resolve(archive), target);
      log(`node extracted from ${archive}`);
    } else {
      const file = await download(url);
      try {
        extractArchive(file, target);
        log(`node downloaded from ${url}`);
      } finally {
        rmSync(file, { force: true });
      }
    }
  })();
}

async function main() {
  mkdirSync(runtimeRoot, { recursive: true });
  stageWeb();
  await stageNode();
  await stagePython();
  const size = dirSize(runtimeRoot);
  log(`runtime ready at ${runtimeRoot} (${(size / 1024 / 1024).toFixed(1)} MB)`);
}

function dirSize(target) {
  if (!existsSync(target)) return 0;
  const stats = statSync(target);
  if (!stats.isDirectory()) return stats.size;
  let total = 0;
  for (const name of readdirSync(target)) total += dirSize(path.join(target, name));
  return total;
}

main();
