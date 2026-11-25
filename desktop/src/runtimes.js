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
  const paths = {
    root,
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
    throw new RuntimeError(
      `The runtime at ${root} is incomplete (${missing.join(", ")}). Run "npm run prepare-runtime" in desktop/ first.`,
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

/**
 * Resolve the runtime, extracting the bundled archive once into the user's data folder. A loose
 * runtime (a development checkout or MYTUTOROS_RUNTIME_DIR) is used as-is.
 */
async function ensureRuntime({ resourcesPath = process.resourcesPath, here = __dirname, cacheRoot, onStatus = () => {} } = {}) {
  const configured = String(process.env.MYTUTOROS_RUNTIME_DIR || "").trim();
  if (configured) return resolveRuntime({ root: configured });
  const bundled = runtimeRoot({ resourcesPath, here });
  if (fs.existsSync(path.join(bundled, "python", "python.exe"))) return resolveRuntime({ root: bundled });
  const manifestFile = path.join(bundled, "manifest.json");
  if (!fs.existsSync(manifestFile)) return resolveRuntime({ root: bundled });
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  } catch (error) {
    throw new RuntimeError(`The bundled runtime manifest is not valid JSON: ${error.message}`);
  }
  const archiveInfo = manifest.archive || {};
  const archive = path.join(bundled, archiveInfo.file || "runtime.7z");
  const sevenZip = path.join(bundled, "7za.exe");
  const digest = String(archiveInfo.sha256 || "").trim();
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    throw new RuntimeError("The bundled runtime manifest has no archive digest; rebuild the desktop runtime.");
  }
  if (!fs.existsSync(archive) || !fs.existsSync(sevenZip)) {
    throw new RuntimeError("The bundled runtime archive is incomplete; reinstall MyTutorOS.");
  }
  const base = path.resolve(cacheRoot || path.join(bundled, ".extracted"));
  const target = path.join(base, "runtime", digest);
  const ready = path.join(target, ".ready");
  if (!fs.existsSync(ready)) {
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    try {
      onStatus("Preparing the local runtime. This happens once; later starts are faster.");
      await extractArchive(sevenZip, archive, target, onStatus);
      fs.writeFileSync(ready, `${new Date().toISOString()}\n`, "utf8");
      // The previous version's extracted runtime is no longer needed. Keep only this digest;
      // a held file in an old tree must not make a successful extraction look like a failure.
      const parent = path.dirname(target);
      try {
        for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
          if (entry.isDirectory() && entry.name !== digest) {
            fs.rmSync(path.join(parent, entry.name), { recursive: true, force: true });
          }
        }
      } catch {
        // The next start will try again.
      }
    } catch (error) {
      fs.rmSync(target, { recursive: true, force: true });
      throw error;
    }
  }
  return resolveRuntime({ root: target });
}

module.exports = { RuntimeError, ensureRuntime, extractArchive, resolveRuntime, runtimeRoot };
