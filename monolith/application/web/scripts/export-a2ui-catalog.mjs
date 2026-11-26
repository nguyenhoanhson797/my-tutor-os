#!/usr/bin/env node
/**
 * Export CopilotKit's standard catalog as an A2UI 1.0 catalog definition.
 *
 * The web app renders generated UI from `standardUI`; a Python agent outside
 * the browser needs the same component schemas. Run this after a CopilotKit
 * upgrade and commit the JSON so both sides stay in sync:
 *
 *   npm run a2ui:catalog
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exportA2UICatalog,
  standardUI,
} from "@copilotkit/react-core/v2/generative-ui";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "../../..");
const outputFile = path.join(
  repoRoot,
  "docs/contracts/a2ui-standard-catalog.json",
);

const catalog = exportA2UICatalog(standardUI, {
  title: "MyTutorOS A2UI standard catalog",
});

mkdirSync(path.dirname(outputFile), { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");

const componentCount = Object.keys(catalog.components ?? {}).length;
console.log(
  `Wrote ${path.relative(repoRoot, outputFile).replaceAll("\\", "/")} ` +
    `(${componentCount} components)`,
);
