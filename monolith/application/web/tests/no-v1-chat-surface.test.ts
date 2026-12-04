import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const SOURCE_ROOTS = [
  "app",  "context",
  "features",
  "hooks",
  "lib",
  "shared",
];

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(absolute);
    return /\.(?:ts|tsx)$/.test(entry.name) ? [absolute] : [];
  });
}

test("the frontend has no retired transport, URL, or compatibility surface", () => {
  const cwd = process.cwd();
  const files = SOURCE_ROOTS.flatMap((root) =>
    sourceFiles(path.resolve(cwd, root)),
  );
  const forbidden = [
    /\/api\/v1(?:\/|["'`])/,
    /\/api\/(?:attachments|book|co_writer|knowledge|learning|notebook|outputs)(?:\/|["'`])/,
    /["'`]\/(?:book|home|knowledge|notebook|study)(?:[/?#"'`]|$)/,
    /\?session=/,
    /UnifiedWSClient/,
    /lib\/unified-ws/,
    /features\/chat\/compat\/UnifiedChatFacade/,
  ];

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    // The product API lives under /api/v1 by design. The retired chat v1
    // surface is the only thing this guard blocks outside the product folder.
    const isProduct = file.split(path.sep).join("/").includes("/features/platform/");
    // shared/contracts/platform.ts and shared/blocks/assetUrl.ts carry the
    // product learner-asset URL builder; the /api/v1/assets prefix is the
    // product API, not the retired chat v1 surface.
    const isSharedProductContract = file.split(path.sep).join("/").includes("/shared/contracts/platform.ts") ||
      file.split(path.sep).join("/").includes("/shared/contracts/access.ts") ||
      file.split(path.sep).join("/").includes("/shared/blocks/assetUrl.ts") ||
      file.split(path.sep).join("/").includes("/shared/api/platform.ts");
    // shared/api/marketplace/ is the client for the marketplace service, which serves its own
    // /api/v1: a separate origin and identity from this product's API and from the retired
    // chat v1 surface. Only the /api/v1 pattern is skipped there; every other rule still applies.
    const isMarketplaceModule = file.split(path.sep).join("/").includes("/shared/api/marketplace/");
    for (const pattern of isProduct || isSharedProductContract || isMarketplaceModule ? forbidden.slice(1) : forbidden) {
      assert.doesNotMatch(
        source,
        pattern,
        `${path.relative(cwd, file)} contains ${pattern}`,
      );
    }
  }

  for (const relative of [
    "lib/unified-ws.ts",
    "lib/unified-ws-recovery.ts",
    "components/chat/home/ChatMessages.tsx",
    "components/chat/home/TracePanels.tsx",
    "lib/chat-capabilities.ts",
    "lib/capabilities-api.ts",
    "lib/settings-nav.ts",
    "app/api/v1",
    "app/(workspace)/home",
    "app/(workspace)/book",
    "app/(utility)/knowledge",
    "app/(utility)/notebook",
    "app/(utility)/space/notebooks/page.tsx",
  ]) {
    assert.equal(
      fs.existsSync(path.resolve(cwd, relative)),
      false,
      `${relative} must stay deleted`,
    );
  }
});

