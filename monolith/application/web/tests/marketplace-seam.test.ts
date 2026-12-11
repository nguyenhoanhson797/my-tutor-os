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

/**
 * Where the marketplace tokens may exist in renderer code.
 *
 * The desktop's main process owns the transport and the vault; the page asks and never holds a
 * token. These checks read the source so that a later change cannot quietly give a token back to the
 * page: the interface between client and transport carries no credential, only the three files that
 * serve browser development (and the contract that names the shape) can mention one, and the desktop
 * transport has no network call, no header and no token to hold.
 */
// `access_token_expires_at` and its twin are the contract's timestamps, not tokens:  keeps them out.
const TOKEN_WORDS = /accessToken|refreshToken|\baccess_token\b|\brefresh_token\b|Authorization|\bBearer\b/;
const NETWORK_CALL = /\bfetch\s*\(|\bfetch\.call|globalThis\.fetch|typeof fetch|XMLHttpRequest|sendBeacon/;

function codeOf(file: string): string {
  return fs.readFileSync(path.join(marketplaceDir, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function marketplaceSourceNames(): string[] {
  return fs.readdirSync(marketplaceDir).filter(name => /\.tsx?$/.test(name)).sort();
}

test("only the contract and the two browser-development files can name a token or build a bearer", () => {
  const holders = marketplaceSourceNames().filter(name => TOKEN_WORDS.test(codeOf(name)));
  assert.deepEqual(holders, ["contract.ts", "token-store.ts", "transport-fetch.ts"]);
  for (const file of walk(cardDir)) assert.doesNotMatch(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""), TOKEN_WORDS, `${rel(file)} stays token-free`);
});

test("the Electron transport never touches the network, builds a header, or has a token to hold", () => {
  const source = codeOf("transport-desktop.ts");
  for (const banned of [/\bfetch\b/, /XMLHttpRequest/, /WebSocket/, /EventSource/, /sendBeacon/, /\bHeaders\b/, /\bparseToken\b/, /localStorage|sessionStorage|indexedDB|document\.cookie/, TOKEN_WORDS]) {
    assert.doesNotMatch(source, banned, `transport-desktop.ts matches ${banned}`);
  }
  // It talks to main through the preload bridge, and it is the only file that reads the session bridge.
  assert.match(source, /marketplaceTransport/);
  assert.match(source, /marketplaceTokens/);
});

test("the client, the sign-in loop and the account state hold no network call and no token, and never read the desktop bridge", () => {
  for (const name of ["client.ts", "signin.ts", "account-state.ts", "useMarketplaceAccount.ts", "errors.ts", "transport-types.ts"]) {
    const source = codeOf(name);
    assert.doesNotMatch(source, NETWORK_CALL, `${name} makes no network call of its own`);
    assert.doesNotMatch(source, TOKEN_WORDS, `${name} holds no token`);
    assert.doesNotMatch(source, /mytutorosDesktop|marketplaceTokens|marketplaceTransport/, `${name} does not reach for the desktop bridge`);
  }
  assert.doesNotMatch(codeOf("transport.ts"), TOKEN_WORDS, "the chooser holds no token");
  assert.doesNotMatch(codeOf("transport.ts"), /mytutorosDesktop|marketplaceTokens/, "the chooser leaves the bridge to the desktop transport");
});

test("the desktop bridge is read in the desktop transport (and refused in the browser one), and the vault in the desktop transport only", () => {
  const readsShell = marketplaceSourceNames().filter(name => /mytutorosDesktop/.test(codeOf(name)));
  assert.deepEqual(readsShell, ["transport-desktop.ts", "transport-fetch.ts"]);
  const readsVault = marketplaceSourceNames().filter(name => /marketplaceTokens/.test(codeOf(name)));
  assert.deepEqual(readsVault, ["transport-desktop.ts"]);
});

test("the interface between the client and a transport carries a decision, never a credential", () => {
  const source = codeOf("transport-types.ts");
  const fields = (name: string) => {
    const body = new RegExp(`interface ${name}` + String.raw`\s*\{([\s\S]*?)\n\}`).exec(source)?.[1] ?? "";
    return [...body.matchAll(/^\s*(?:readonly\s+)?(\w+)\??\s*[:(]/gm)].map(match => match[1]);
  };
  assert.deepEqual(fields("TransportRequest"), ["method", "body", "signal", "auth", "binaryBody", "binarySha256", "idempotencyKey", "expectBinary"]);
  assert.deepEqual(fields("TransportReply"), ["status", "json", "retryAfterSeconds", "bytes"]);
  assert.deepEqual(fields("MarketplaceTransport"), ["kind", "store", "status", "send"]);
  assert.match(source, /type TransportAuth = "none" \| "session" \| "refresh";/);
});

test("the renderer transport says it is for browser development against the stub, and only the chooser builds it", () => {
  const head = fs.readFileSync(path.join(marketplaceDir, "transport-fetch.ts"), "utf8").split("*/")[0];
  assert.match(head, /BROWSER DEVELOPMENT ONLY/);
  assert.match(head, /stub/);
  assert.match(head, /packaged build/);

  const builders: string[] = [];
  for (const dir of SOURCE_DIRS) {
    for (const file of walk(path.join(root, dir))) {
      if (/createFetchTransport\s*\(/.test(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))) builders.push(rel(file));
    }
  }
  // The definition, and the one place a transport is chosen.
  assert.deepEqual(builders.sort(), ["shared/api/marketplace/transport-fetch.ts", "shared/api/marketplace/transport.ts"]);
});
