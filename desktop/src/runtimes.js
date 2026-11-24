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
  const root = runtimeRoot(options);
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

module.exports = { RuntimeError, resolveRuntime, runtimeRoot };
