import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const webRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": webRoot,
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: { url: "http://localhost/" },
    },
    setupFiles: ["./tests/setup/rendered.ts"],
    // Suites share a loaded machine: passing tests took 3 s alone and exceeded the
    // 5 s default under full-suite load. 15 s keeps a real hang visible.
    testTimeout: 15_000,
    // CopilotKit's v2 entry imports its stylesheet. Next handles that; the Node
    // runner does not, so the package is transformed instead of externalised.
    server: { deps: { inline: ["@copilotkit/react-core"] } },
    include: ["tests/**/*.spec.ts", "tests/**/*.spec.tsx"],
    clearMocks: true,
    restoreMocks: true,
  },
});
