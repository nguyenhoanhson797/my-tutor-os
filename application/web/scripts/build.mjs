#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { clearGeneratedRouteTypes, configureTypeIncludes } from "./next-type-includes.mjs";

const webRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const nextBin = path.join(
  webRoot,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);

// Next 16 rewrites these checked-in generated inputs when it type-checks. The
// launcher used to repair them only after `npm run build` returned; moving the
// restore here also protects direct `npm run build` invocations.
const generatedPaths = [path.join(webRoot, "tsconfig.json")];

// next-env.d.ts always imports the route types that typegen and build write to
// .next/types, whatever the file held before the build. It is written explicitly
// on every path, not restored from a snapshot.
const nextEnvPath = path.join(webRoot, "next-env.d.ts");
const NEXT_ENV_CONTENTS = `/// <reference types="next" />
/// <reference types="next/image-types/global" />
import "./.next/types/routes.d.ts";
import "./.next/types/root-params.d.ts";

// NOTE: This file should not be edited
// see https://nextjs.org/docs/app/api-reference/config/typescript for more information.
`;

// skipLibCheck hides errors in .d.ts files, so a missing target in next-env.d.ts
// would pass silently. The build fails instead.
function missingGeneratedRouteTypes() {
  return [
    path.join(webRoot, ".next", "types", "routes.d.ts"),
    path.join(webRoot, ".next", "types", "root-params.d.ts"),
  ].filter((filePath) => !existsSync(filePath));
}

function snapshot(path) {
  return readFileSync(path, "utf8");
}

function restore(path, contents) {
  writeFileSync(path, contents, "utf8");
}

function restoreAll(snapshots) {
  for (const [path, contents] of snapshots) restore(path, contents);
}

function prepareBuildTsconfig(snapshots, distDir) {
  const tsconfigPath = path.join(webRoot, "tsconfig.json");
  const tsconfig = snapshots.find(([filePath]) => filePath === tsconfigPath);
  if (!tsconfig) return null;
  const buildTsconfigPath = path.join(
    webRoot,
    `tsconfig.mytutoros-build-${process.pid}.json`,
  );
  restore(buildTsconfigPath, configureTypeIncludes(tsconfig[1], distDir));
  return buildTsconfigPath;
}

export function packageStandaloneAssets(sourceRoot, distDir) {
  const distRoot = path.resolve(sourceRoot, distDir);
  const standaloneRoot = path.join(distRoot, "standalone");
  const server = path.join(standaloneRoot, "server.js");
  const staticAssets = path.join(distRoot, "static");
  if (!existsSync(server) || !existsSync(staticAssets)) {
    throw new Error(
      `Next build did not produce a complete standalone bundle in ${distRoot}`,
    );
  }

  // Next omits these runtime assets from standalone output (#1424). Keep the
  // active dist directory name so server.js can resolve its own client chunks.
  const standaloneStatic = path.join(standaloneRoot, distDir, "static");
  rmSync(standaloneStatic, { recursive: true, force: true });
  cpSync(staticAssets, standaloneStatic, { recursive: true });

  const publicAssets = path.join(sourceRoot, "public");
  if (existsSync(publicAssets)) {
    const standalonePublic = path.join(standaloneRoot, "public");
    rmSync(standalonePublic, { recursive: true, force: true });
    cpSync(publicAssets, standalonePublic, { recursive: true });
  }
}

const snapshots = generatedPaths
  .filter((path) => process.env.MYTUTOROS_BUILD_SKIP_MISSING !== "1")
  .map((path) => [path, snapshot(path)]);

const isEntry =
  import.meta.url === pathToFileURL(process.argv[1] ?? "").href;

/**
 * `next build` and `next dev` share a dist directory by default, and the build
 * rewrites the cache and tracked-file list the dev server is still holding.
 * Afterwards Tailwind stats modules the build deleted and the browser shows an
 * ENOENT overlay until the whole cache is dropped. Next 16 leaves a pid lock in
 * `<distDir>/dev/lock` while dev runs, so a build can refuse instead of
 * silently breaking a dev server; an explicit dist directory is unaffected.
 */
export function runningDevServer(webRoot, distDir) {
  const lockPath = path.join(webRoot, distDir, "dev", "lock");
  if (!existsSync(lockPath)) return null;
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch {
    return null;
  }
  const pid = Number(lock?.pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
  } catch (error) {
    // EPERM means the process exists but belongs to someone else; ESRCH is a
    // lock left behind by a dev server that already exited.
    if (error?.code !== "EPERM") return null;
  }
  return { pid, port: lock?.port ?? null };
}

export { restoreAll };

if (isEntry) {
  const distDir = process.env.MYTUTOROS_NEXT_DIST_DIR || ".next";
  const devServer = runningDevServer(webRoot, distDir);
  if (devServer) {
    console.error(
      `Refusing to build into ${distDir}: a dev server is using it (pid ${devServer.pid}` +
        `${devServer.port ? `, port ${devServer.port}` : ""}).\n` +
        "Stop the dev server first, or build elsewhere: " +
        "MYTUTOROS_NEXT_DIST_DIR=.next-prod npm run build",
    );
    process.exit(1);
  }
  const buildTsconfigPath = prepareBuildTsconfig(snapshots, distDir);
  const isVercel = process.env.VERCEL === "1";
  let result;
  clearGeneratedRouteTypes(webRoot);
  try {
    // On Vercel (process.env.VERCEL === "1") do NOT force --webpack: the
    // post-build validator expects Turbopack's output layout and fails with
    // ENOENT routes-manifest-deterministic.json otherwise (see issue #1428).
    // Local and Docker builds use the Webpack standalone runtime; Vercel
    // packages its own deployment output.
    const args = isVercel
      ? [nextBin, "build", ...process.argv.slice(2)]
      : [nextBin, "build", "--webpack", ...process.argv.slice(2)];
    result = spawnSync(
      process.execPath,
      args,
      {
        cwd: webRoot,
        stdio: "inherit",
        env: {
          ...process.env,
          ...(buildTsconfigPath
            ? { MYTUTOROS_NEXT_TSCONFIG: path.basename(buildTsconfigPath) }
            : {}),
        },
      },
    );
  } finally {
    if (buildTsconfigPath) rmSync(buildTsconfigPath, { force: true });
    restoreAll(snapshots);
    writeFileSync(nextEnvPath, NEXT_ENV_CONTENTS, "utf8");
  }
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  const status = result.status ?? 1;
  const missingTypes = status === 0 ? missingGeneratedRouteTypes() : [];
  if (missingTypes.length > 0) {
    console.error(`next-env.d.ts imports missing files: ${missingTypes.join(", ")}`);
    process.exit(1);
  }
  if (status === 0 && !isVercel) packageStandaloneAssets(webRoot, distDir);
  process.exit(status);
}
