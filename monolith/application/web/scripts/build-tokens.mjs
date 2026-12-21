#!/usr/bin/env node
/**
 * Design-token build.
 *
 *   node scripts/build-tokens.mjs          write generated artifacts
 *   node scripts/build-tokens.mjs --check  fail if artifacts are stale
 *
 * The source of truth is shared/design/source/*.mjs plus the built-in theme
 * files in shared/design/themes/*.theme.json. Generated files are committed so
 * Next/Tailwind/antd never depend on a build step at runtime.
 *
 * Built-in themes are validated first. Any problem is printed and the script
 * exits 1 without writing or checking artifacts.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildAntdThemesTs,
  buildCss,
  buildTailwindTheme,
  buildThemeSourcesTs,
  buildTokensJson,
  buildTokensTs,
} from "../shared/design/source/generate.mjs";
import { BUILTIN_THEME_ERRORS } from "../shared/design/source/themes.mjs";

if (BUILTIN_THEME_ERRORS.length > 0) {
  console.error("built-in themes are invalid:");
  for (const message of BUILTIN_THEME_ERRORS) console.error(`  ${message}`);
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "shared", "design", "generated");

const artifacts = [
  ["tokens.css", buildCss()],
  ["tokens.ts", buildTokensTs()],
  ["theme-sources.ts", buildThemeSourcesTs()],
  ["antd-themes.ts", buildAntdThemesTs()],
  ["tailwind-theme.cjs", buildTailwindTheme()],
  ["tokens.json", buildTokensJson()],
];

const check = process.argv.includes("--check");
let stale = false;
// A Windows checkout can hold CRLF while the generator writes LF. The bytes
// differ but the artifact is not stale, so compare with normalised endings.
const normalizeEol = text => text.replace(/\r\n/g, "\n");

fs.mkdirSync(outDir, { recursive: true });

for (const [name, contents] of artifacts) {
  const file = path.join(outDir, name);
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (current !== null && normalizeEol(current) === normalizeEol(contents)) {
    if (!check) console.log(`unchanged ${name}`);
    continue;
  }
  if (check) {
    stale = true;
    console.error(`stale ${name} - run: npm run tokens:build`);
    continue;
  }
  fs.writeFileSync(file, contents, "utf8");
  console.log(`wrote ${name}`);
}

if (check && stale) process.exit(1);
if (check) console.log("design tokens are up to date");
