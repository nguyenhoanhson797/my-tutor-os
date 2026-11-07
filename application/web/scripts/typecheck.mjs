#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clearGeneratedRouteTypes, configureTypeIncludes } from "./next-type-includes.mjs";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsconfigPath = path.join(webRoot, "tsconfig.json");
const tscBin = path.join(
  webRoot,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const nextBin = path.join(
  webRoot,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
const distDir = process.env.MYTUTOROS_NEXT_DIST_DIR || ".next";
const isolatedTsconfigPath = path.join(
  webRoot,
  `tsconfig.mytutoros-typecheck-${process.pid}.json`,
);

// Next rewrites tsconfig.json when it generates route types. Keep the checked-in
// copy and restore it afterward.
const original = readFileSync(tsconfigPath, "utf8");
const snapshots = [[tsconfigPath, original]];

// next-env.d.ts always imports the route types that typegen and build write to
// .next/types, whatever the file held before. It is written explicitly in the
// finally block on every path, matching scripts/build.mjs.
const nextEnvPath = path.join(webRoot, "next-env.d.ts");
const NEXT_ENV_CONTENTS = `/// <reference types="next" />
/// <reference types="next/image-types/global" />
import "./.next/types/routes.d.ts";
import "./.next/types/root-params.d.ts";

// NOTE: This file should not be edited
// see https://nextjs.org/docs/app/api-reference/config/typescript for more information.
`;

// skipLibCheck hides errors in .d.ts files, so a missing target in next-env.d.ts
// would pass silently. Typegen must write both files, or the check fails.
function missingGeneratedRouteTypes() {
  return [
    path.join(webRoot, ".next", "types", "routes.d.ts"),
    path.join(webRoot, ".next", "types", "root-params.d.ts"),
  ].filter((filePath) => !existsSync(filePath));
}

function restoreAll() {
  for (const [filePath, contents] of snapshots) {
    writeFileSync(filePath, contents, "utf8");
  }
}

let status = 1;
try {
  clearGeneratedRouteTypes(webRoot);
  // Regenerate the route types for the current app tree, as `next build` does
  // before it type-checks, so the check never runs against a stale cache.
  const typegen = spawnSync(
    process.execPath,
    [nextBin, "typegen", webRoot],
    { cwd: webRoot, stdio: "inherit" },
  );
  if (typegen.error) throw typegen.error;
  if (typegen.status !== 0) {
    status = typegen.status ?? 1;
  } else if (missingGeneratedRouteTypes().length > 0) {
    console.error(`typegen did not write: ${missingGeneratedRouteTypes().join(", ")}`);
    status = 1;
  } else {
    // Same include rewrite the build uses, so this checks the generated types
    // that `next build` checks.
    writeFileSync(
      isolatedTsconfigPath,
      configureTypeIncludes(original, distDir),
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [
        tscBin,
        "-p",
        isolatedTsconfigPath,
        "--noEmit",
        "--incremental",
        "false",
      ],
      { cwd: webRoot, stdio: "inherit" },
    );
    if (result.error) throw result.error;
    status = result.status ?? 1;
  }
} catch (error) {
  console.error(error);
  status = 1;
} finally {
  rmSync(isolatedTsconfigPath, { force: true });
  restoreAll();
  writeFileSync(nextEnvPath, NEXT_ENV_CONTENTS, "utf8");
}
process.exit(status);
