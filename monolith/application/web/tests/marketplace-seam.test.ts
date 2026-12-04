import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * The seam between the local product and the marketplace, as source rules.
 *
 * The marketplace client talks to the marketplace only through openapi/marketplace-v1.yaml. These
 * checks keep the two worlds apart: the marketplace code imports nothing local (no catalog, no
 * session, no cookie), the contract-shaped types stay in their one file and are not reachable
 * through a shared barrel, and tokens never touch browser storage.
 */

const root = process.cwd();
const marketplaceDir = path.join(root, "shared", "api", "marketplace");
const cardDir = path.join(root, "features", "settings", "sections", "marketplace");
const SOURCE_DIRS = ["app", "features", "shared", "hooks", "context", "lib"];

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function rel(file: string) {
  return path.relative(root, file).replaceAll("\\", "/");
}

function importsOf(source: string): string[] {
  const specs: string[] = [];
  const pattern = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) specs.push(match[1] ?? match[2]);
  return specs;
}

const marketplaceFiles = [...walk(marketplaceDir), ...walk(cardDir)];

test("the marketplace code exists where the seam rules expect it", () => {
  assert.ok(marketplaceFiles.length >= 8, "marketplace module and card are present");
});

test("marketplace code imports nothing from the local catalog, session or cookie world", () => {
  const forbidden = [
    /^@\/features\/market/,
    /^@\/features\/platform/,
    /^@\/shared\/contracts/,
    /^@\/shared\/api\/(platform|client|errors)$/,
    /^@\/shared\/state\//,
    /^@\/shared\/auth\//,
    /^@\/context\//,
    /^@\/lib\//,
    /^@\/hooks\//,
    /SessionProvider/,
    /catalog/i,
  ];
  const offenders: string[] = [];
  for (const file of marketplaceFiles) {
    for (const spec of importsOf(fs.readFileSync(file, "utf8"))) {
      if (forbidden.some(rule => rule.test(spec))) offenders.push(`${rel(file)} imports ${spec}`);
      // Relative imports may only stay inside the marketplace module or the card's own folder.
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(file), spec);
        if (!target.startsWith(marketplaceDir) && !target.startsWith(cardDir)) offenders.push(`${rel(file)} imports ${spec}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("marketplace code never reads the local session cookie or any browser storage", () => {
  const offenders: string[] = [];
  for (const file of marketplaceFiles) {
    const code = fs.readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    for (const banned of [/localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /credentials:\s*["']include["']/, /X-CSRF-Token/i, /X-Tenant-ID/i]) {
      if (banned.test(code)) offenders.push(`${rel(file)} matches ${banned}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the contract-shaped types sit in one file with their source named, and are not exported through a barrel", () => {
  const contract = path.join(marketplaceDir, "contract.ts");
  const head = fs.readFileSync(contract, "utf8").split("\n").slice(0, 4).join("\n");
  assert.match(head, /openapi\/marketplace-v1\.yaml/);
  assert.match(head, /deliberate and must not be shared/);

  for (const barrel of [path.join(root, "shared", "api", "index.ts"), path.join(marketplaceDir, "index.ts"), path.join(root, "shared", "types", "index.ts")]) {
    assert.equal(fs.existsSync(barrel), false, `${rel(barrel)} would be a barrel for the marketplace types`);
  }

  const importers: string[] = [];
  for (const dir of SOURCE_DIRS) {
    for (const file of walk(path.join(root, dir))) {
      if (file.startsWith(marketplaceDir) || file.startsWith(cardDir)) continue;
      const source = fs.readFileSync(file, "utf8");
      if (importsOf(source).some(spec => /api\/marketplace/.test(spec) || /(^|\/)marketplace\/contract/.test(spec))) importers.push(rel(file));
    }
  }
  // Outside the module and its card, nothing imports the marketplace client or its types.
  assert.deepEqual(importers, []);
});

test("nothing but the marketplace config reads NEXT_PUBLIC_MARKETPLACE_URL", () => {
  const readers: string[] = [];
  for (const dir of SOURCE_DIRS) {
    for (const file of walk(path.join(root, dir))) {
      if (fs.readFileSync(file, "utf8").includes("NEXT_PUBLIC_MARKETPLACE_URL")) readers.push(rel(file));
    }
  }
  assert.deepEqual(readers, ["shared/api/marketplace/config.ts"]);
});

test("the local API helpers do not know the marketplace exists", () => {
  for (const file of ["shared/api/platform.ts", "shared/api/client.ts", "features/platform/identity/SessionProvider.tsx", "features/platform/identity/account.ts"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /marketplace/i, `${file} stays local`);
  }
});
