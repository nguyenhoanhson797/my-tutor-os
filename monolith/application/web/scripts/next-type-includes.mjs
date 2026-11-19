import { rmSync } from "node:fs";
import path from "node:path";

const NEXT_TYPE_INCLUDE = /^\.next[^/]*\/(?:dev\/)?types\/\*\*\/\*\.ts$/;

function rewriteTypeIncludes(contents, activeIncludes) {
  const config = JSON.parse(contents);
  const include = Array.isArray(config.include) ? config.include : [];
  config.include = [
    ...include.filter(
      (entry) =>
        typeof entry !== "string" || !NEXT_TYPE_INCLUDE.test(entry),
    ),
    ...activeIncludes,
  ];
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** next-env.d.ts must import the route types of the active dist directory. */
export function nextEnvContents(distDir) {
  const importDir = distDir.replace(/\\/g, "/");
  return `/// <reference types="next" />
/// <reference types="next/image-types/global" />
import "./${importDir}/types/routes.d.ts";
import "./${importDir}/types/root-params.d.ts";

// NOTE: This file should not be edited
// see https://nextjs.org/docs/app/api-reference/config/typescript for more information.
`;
}

/** Restrict generated route types to the output tree used by this build. */
export function configureTypeIncludes(contents, distDir) {
  return rewriteTypeIncludes(contents, [
    `${distDir}/types/**/*.ts`,
    `${distDir}/dev/types/**/*.ts`,
  ]);
}

/**
 * Remove the generated route types before typegen or build writes them again.
 * Next leaves files behind (for example a link.d.ts from a typedRoutes run) that
 * the tsconfig still includes. Only the active dist directory's types are
 * removed, so an isolated build never clears a live dev server's cache.
 */
export function clearGeneratedRouteTypes(webRoot, distDir = ".next") {
  rmSync(path.join(webRoot, distDir, "types"), { recursive: true, force: true });
}
