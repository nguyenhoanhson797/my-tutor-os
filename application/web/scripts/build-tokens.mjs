#!/usr/bin/env node
/**
 * Design-token build.
 *
 *   node scripts/build-tokens.mjs          write generated artifacts
 *   node scripts/build-tokens.mjs --check  fail if artifacts are stale
 *
 * The source of truth is shared/design/source/*.mjs. Generated files are
 * committed so Next/Tailwind/antd never depend on a build step at runtime.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildAntdThemesTs,
  buildCss,
  buildTailwindTheme,
  buildTokensJson,
  buildTokensTs,
} from "../shared/design/source/generate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "shared", "design", "generated");

const artifacts = [
  ["tokens.css", buildCss()],
  ["tokens.ts", buildTokensTs()],
  ["antd-themes.ts", buildAntdThemesTs()],
  ["tailwind-theme.cjs", buildTailwindTheme()],
  ["tokens.json", buildTokensJson()],
];

const check = process.argv.includes("--check");
let stale = false;

fs.mkdirSync(outDir, { recursive: true });

for (const [name, contents] of artifacts) {
  const file = path.join(outDir, name);
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (current === contents) {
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
