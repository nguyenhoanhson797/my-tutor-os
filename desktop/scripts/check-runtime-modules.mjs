#!/usr/bin/env node

/**
 * Fail the release when the staged runtime cannot import a product entry module.
 *
 *   node scripts/check-runtime-modules.mjs [runtimeRoot]
 *
 * runtimeRoot defaults to $MYTUTOROS_RUNTIME_DIR or the `runtime/` folder next to this
 * script's parent (the tree prepare-runtime stages). The staged interpreter
 * (runtime/python/python.exe) imports every module listed in
 * runtime-entry-modules.txt, with runtime/app-src on its path, and this script exits 1
 * when any import fails.
 *
 * Why this gate exists (item 130): the product imports optional features lazily -
 * course build is only reached when a course is accepted, and deepagents only when an
 * agent run starts - so a runtime whose lock dropped `deepagents` imported fine at
 * startup, shipped, and failed later on the owner's machine. Twice. Importing the
 * entry modules, including the lazy ones themselves, in the build makes that a build
 * failure instead of a shipped defect. User-site packages are disabled so a package
 * installed on the build machine cannot mask one missing from the staged runtime.
 *
 * No environment values are printed: the child inherits the build env, but only
 * module names and import-error text reach the log.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
export const MODULE_LIST = path.join(scriptsDir, "runtime-entry-modules.txt");
const TIMEOUT_MS = 300000;

/** The module names in the list file: one per line, `#` comments and blanks ignored. */
export function readModuleList(listFile = MODULE_LIST) {
  return readFileSync(listFile, "utf8")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("#"));
}

/** The staged runtime root: $MYTUTOROS_RUNTIME_DIR, else runtime/ beside scripts/. */
export function defaultRuntimeRoot() {
  const fromEnv = String(process.env.MYTUTOROS_RUNTIME_DIR || "").trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.resolve(scriptsDir, "..", "runtime");
}

/*
 * Runs inside the staged interpreter. argv[1] is the list file, argv[2] is app-src.
 * Every module is tried so one run names all missing imports, not just the first.
 */
const SNIPPET = [
  "import importlib, sys",
  "sys.path.insert(0, sys.argv[2])",
  "names = [line.strip() for line in open(sys.argv[1], encoding='utf-8') if line.strip() and not line.strip().startswith('#')]",
  "failed = []",
  "for name in names:",
  "    try:",
  "        importlib.import_module(name)",
  "    except Exception as error:",
  "        failed.append(name)",
  "        print(f'FAIL {name}: {type(error).__name__}: {error}', file=sys.stderr, flush=True)",
  "    else:",
  "        print(f'OK {name}', flush=True)",
  "sys.exit(1 if failed else 0)",
].join("\n");

/**
 * Import every listed module with the staged runtime interpreter.
 * Returns { modules, output } on success; throws an Error naming every failure.
 */
export function checkRuntimeModules(runtimeRoot = defaultRuntimeRoot(), listFile = MODULE_LIST) {
  const python = path.join(runtimeRoot, "python", "python.exe");
  const appSrc = path.join(runtimeRoot, "app-src");
  if (!existsSync(python)) {
    throw new Error(`the staged runtime python is missing: ${python} (run prepare-runtime first)`);
  }
  if (!existsSync(appSrc)) {
    throw new Error(`the staged runtime app-src is missing: ${appSrc} (run prepare-runtime first)`);
  }
  const modules = readModuleList(listFile);
  if (!modules.length) throw new Error(`no entry modules are listed in ${listFile}`);
  const result = spawnSync(python, ["-c", SNIPPET, listFile, appSrc], {
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    timeout: TIMEOUT_MS,
    env: {
      ...process.env,
      PYTHONNOUSERSITE: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONPATH: appSrc,
    },
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.error) {
    throw new Error(`the staged runtime python could not run the import check (${result.error.message})`);
  }
  if (result.status !== 0) {
    throw new Error(
      `the staged runtime cannot import every product entry module (${modules.length} listed); ` +
        `a missing import would ship and fail later on the owner's machine:\n${output}`,
    );
  }
  return { modules, output };
}

function main(argv) {
  try {
    const { modules, output } = checkRuntimeModules(argv[0] ? path.resolve(argv[0]) : defaultRuntimeRoot());
    if (output) process.stdout.write(`${output}\n`);
    process.stdout.write(`[check-runtime-modules] all ${modules.length} entry modules import in the staged runtime\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`[check-runtime-modules] ${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
