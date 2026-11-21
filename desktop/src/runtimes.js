/**
 * Where the device runtime finds Python, Node and the built web app.
 *
 * A packaged install ships everything under `<resources>/runtime`:
 *
 *   runtime/python/            # a relocatable Python + the API/Agent dependencies
 *   runtime/node/              # optional bundled Node (Electron's Node is the fallback)
 *   runtime/web/server.js      # the Next standalone build
 *
 * A development checkout falls back to `<hub>/desktop/runtime`, then to the repo
 * `.venv` and a host Python, so `npm start` keeps working without a prepared bundle.
 * Environment overrides win in every mode. Nothing here spawns a process, which keeps
 * the resolution testable.
 */

const fs = require("node:fs");
const path = require("node:path");

class RuntimeError extends Error {}

function resourcesRoot({ resourcesPath = process.resourcesPath, here = __dirname } = {}) {
  return resourcesPath && fs.existsSync(path.join(resourcesPath, "mytutoros-api"))
    ? resourcesPath
    : null;
}

function hubRoot({ resourcesPath = process.resourcesPath, here = __dirname } = {}) {
  const packaged = resourcesRoot({ resourcesPath });
  return packaged || path.resolve(here, "..", "..");
}

function runtimeRoot({ resourcesPath = process.resourcesPath, here = __dirname } = {}) {
  // MYTUTOROS_RUNTIME is the device/compose selector; the staged directory has its own name.
  const configured = String(process.env.MYTUTOROS_RUNTIME_DIR || "").trim();
  if (configured) return path.resolve(configured);
  const packaged = resourcesRoot({ resourcesPath });
  if (packaged) return path.join(packaged, "runtime");
  return path.join(path.resolve(here, ".."), "runtime");
}

function firstFile(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function pythonFor(repo, options = {}) {
  const configured = String(process.env[`MYTUTOROS_${repo.toUpperCase()}_PYTHON`] || "").trim();
  if (configured) return configured;
  const root = options.runtimeRoot || runtimeRoot(options);
  const hub = options.hub || hubRoot(options);
  const bundled = firstFile([
    process.platform === "win32" ? path.join(root, "python", "python.exe") : path.join(root, "python", "bin", "python3"),
    process.platform === "win32" ? path.join(root, "python", "python.exe") : path.join(root, "python", "bin", "python"),
  ]);
  if (bundled) return bundled;
  const venv =
    process.platform === "win32"
      ? path.join(hub, `mytutoros-${repo}`, ".venv", "Scripts", "python.exe")
      : path.join(hub, `mytutoros-${repo}`, ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : process.platform === "win32" ? "python.exe" : "python3";
}

function nodeFor({ execPath = process.execPath, electronNode = false, ...options } = {}) {
  const configured = String(process.env.MYTUTOROS_NODE || "").trim();
  if (configured) return { command: configured, electronNode: false };
  const root = options.runtimeRoot || runtimeRoot(options);
  const bundled = firstFile([
    process.platform === "win32" ? path.join(root, "node", "node.exe") : path.join(root, "node", "bin", "node"),
    process.platform === "win32" ? path.join(root, "node", "node.exe") : path.join(root, "node", "node"),
  ]);
  if (bundled) return { command: bundled, electronNode: false };
  // Inside Electron the executable is the app itself (for example MyTutorOS.exe), not
  // electron.exe. The caller passes electronNode from process.versions.electron.
  if (electronNode && execPath) {
    return { command: execPath, electronNode: true };
  }
  // Electron itself embeds Node; ELECTRON_RUN_AS_NODE makes it behave as `node`.
  if (execPath && /electron(\.exe)?$/i.test(path.basename(execPath))) {
    return { command: execPath, electronNode: true };
  }
  return { command: process.platform === "win32" ? "node.exe" : "node", electronNode: false };
}

function webCommand(options = {}) {
  const configured = String(process.env.MYTUTOROS_WEB_COMMAND || "").trim();
  if (configured) {
    const [command, ...args] = configured.split(/\s+/);
    return { command, args, cwd: options.hub || hubRoot(options), env: {} };
  }
  const root = options.runtimeRoot || runtimeRoot(options);
  const hub = options.hub || hubRoot(options);
  const node = nodeFor(options);
  const bundled = path.join(root, "web", "server.js");
  if (fs.existsSync(bundled)) {
    return {
      command: node.command,
      args: [bundled],
      cwd: path.dirname(bundled),
      env: node.electronNode ? { ELECTRON_RUN_AS_NODE: "1" } : {},
    };
  }
  const standalone = path.join(hub, "mytutoros-web", ".next", "standalone", "server.js");
  if (fs.existsSync(standalone)) {
    return {
      command: node.command,
      args: [standalone],
      cwd: path.dirname(standalone),
      env: node.electronNode ? { ELECTRON_RUN_AS_NODE: "1" } : {},
    };
  }
  throw new RuntimeError(
    "the web app has no production build; run `npm run build` in mytutoros-web, run `npm run prepare-runtime`, or set MYTUTOROS_WEB_COMMAND",
  );
}

module.exports = {
  RuntimeError,
  hubRoot,
  nodeFor,
  pythonFor,
  resourcesRoot,
  runtimeRoot,
  webCommand,
};
