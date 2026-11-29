#!/usr/bin/env node
/**
 * Export `mytutoros/ui@1` as an A2UI 1.0 catalog definition.
 *
 * The web app renders generated UI from `MYTUTOROS_A2UI` (`shared/a2ui/catalog.ts`);
 * a Python agent outside the browser needs the same component schemas. Run this
 * after changing the catalog or upgrading CopilotKit, and commit the JSON so
 * both sides stay in sync:
 *
 *   npm run a2ui:catalog
 *
 * The catalog is TypeScript with React components, so it is loaded through
 * Vite's SSR pipeline (the same transform the test runner uses) instead of
 * being duplicated in plain JavaScript here.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { exportA2UICatalog } from "@copilotkit/react-core/v2/generative-ui";
import { createServer } from "vite";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "../../..");
const outputFile = path.join(repoRoot, "docs/contracts/a2ui-standard-catalog.json");

const server = await createServer({
  root: webRoot,
  configFile: false,
  appType: "custom",
  logLevel: "error",
  resolve: { alias: { "@": webRoot } },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
});

let catalog;
try {
  const { MYTUTOROS_A2UI } = await server.ssrLoadModule("/shared/a2ui/catalog.ts");
  catalog = exportA2UICatalog(MYTUTOROS_A2UI, {
    title: "MyTutorOS A2UI catalog",
    description:
      "The read-only A2UI v1 components a MyTutorOS surface can render (docs/design/81-a2ui-threat-review.md). No input, form, model HTML or model-chosen media: names in the override set are drawn by @/shared/ui; the rest by CopilotKit's standard catalog.",
  });
} finally {
  await server.close();
}

mkdirSync(path.dirname(outputFile), { recursive: true });
writeFileSync(outputFile, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");

const componentCount = Object.keys(catalog.components ?? {}).length;
console.log(
  `Wrote ${path.relative(repoRoot, outputFile).replaceAll("\\", "/")} ` +
    `(${componentCount} components, ${catalog.catalogId})`,
);
