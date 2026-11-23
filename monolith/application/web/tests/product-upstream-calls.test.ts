import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync, existsSync as fsExists } from "node:fs";
import fs from "node:fs";
import path from "node:path";
import { isProductPagePath, isStaticOrInternalPath, parseFlag } from "../lib/proxy-policy";

// Product boundary for the cloud MVP. The product entry points are the root
// layout and every product page under app/(platform), plus the product
// feature folder. Their full import closure must not reach an upstream
// MyTutorOS module, and must not carry a string literal that targets an
// upstream HTTP or WebSocket path. Product calls go through /api/v1 only.
// See docs/implementation/UPSTREAM_CALLS.md for the audit.

const webRoot = process.cwd();

const BLOCKED_MODULES = [
  "lib/book-api",
  "lib/use-book-stream",
  "lib/mastery-ws",
  "lib/quiz-judge",
  "lib/auth",
  "lib/admin-api",
  "hooks/useKnowledgeProgress",
  "components/partners/PartnerChat",
];
const BLOCKED_MODULE_PREFIXES = ["features/chat/transport/"];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function rel(file: string): string {
  return path.relative(webRoot, file).split(path.sep).join("/");
}

function productEntries(): string[] {
  const entries = [path.join(webRoot, "app", "layout.tsx")];
  for (const group of ["(platform)", "(product)", "(market)", "(studio)"]) {
    const dir = path.join(webRoot, "app", group);
    if (!fs.existsSync(dir)) continue;
    for (const file of walk(dir)) {
      if (/\.(tsx|ts)$/.test(file)) entries.push(file);
    }
  }
  for (const file of walk(path.join(webRoot, "features", "platform"))) {
    if (/\.(tsx|ts)$/.test(file) && !/\.spec\.tsx?$/.test(file)) entries.push(file);
  }
  return entries;
}

const IMPORT_PATTERNS = [
  /(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']/g,
  /import\(\s*["']([^"']+)["']\s*\)/g,
  /require\(\s*["']([^"']+)["']\s*\)/g,
];

function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) specs.push(match[1]);
  }
  return specs;
}

function resolveSpecifier(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(webRoot, spec.slice(2));
  else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function isBlockedModule(relPath: string): boolean {
  const key = relPath.replace(/\.(tsx?|mts|cjs|mjs|js)$/, "").replace(/\/index$/, "");
  return (
    BLOCKED_MODULES.includes(key) ||
    BLOCKED_MODULE_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

// A quoted string literal that addresses an upstream route: /api/ except
// /api/v1, bare /ws, /ws/..., or /files/...
function upstreamLiterals(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const value = match[2];
    if (
      (value.startsWith("/api/") && !value.startsWith("/api/v1")) ||
      value === "/api" ||
      value === "/ws" ||
      value.startsWith("/ws/") ||
      value.startsWith("/files/")
    ) {
      hits.push(value);
    }
  }
  return hits;
}

type Violation = { file: string; chain: string[]; reason: string };

function closureViolations(): Violation[] {
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const entry of productEntries()) {
    if (!parent.has(entry)) {
      parent.set(entry, null);
      queue.push(entry);
    }
  }
  const violations: Violation[] = [];
  const chainOf = (file: string): string[] => {
    const chain: string[] = [];
    let cursor: string | null | undefined = file;
    while (cursor) {
      chain.unshift(rel(cursor));
      cursor = parent.get(cursor);
    }
    return chain;
  };

  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (isBlockedModule(rel(file))) {
      violations.push({ file: rel(file), chain: chainOf(file), reason: "blocked upstream module" });
      continue;
    }
    if (!/\.(tsx?|mts|mjs|cjs|js)$/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const literal of upstreamLiterals(source)) {
      violations.push({ file: rel(file), chain: chainOf(file), reason: `upstream literal ${literal}` });
    }
    for (const spec of importSpecifiers(source)) {
      const target = resolveSpecifier(file, spec);
      if (!target || parent.has(target)) continue;
      parent.set(target, file);
      queue.push(target);
    }
  }
  return violations;
}

test("product entry points do not import upstream modules or call upstream paths", () => {
  const violations = closureViolations();
  const report = violations
    .map((v) => `- ${v.reason} in ${v.file}\n    via ${v.chain.join(" -> ")}`)
    .join("\n");
  assert.deepEqual(violations.map((v) => `${v.file}: ${v.reason}`), [], report);
});

test("product-only mode serves product pages and hides upstream pages", () => {
  // Settings joined the product roots when it moved inside the product shell.
  for (const page of ["/", "/signin", "/signup", "/learn", "/learn/courses", "/learn/courses/abc", "/organizations/1", "/verify-email", "/invites/tok", "/goals", "/platform-admin", "/settings", "/settings/appearance"]) {
    assert.equal(isProductPagePath(page), true, page);
  }
  for (const page of ["/companion", "/chat", "/chat/s1", "/learning/books", "/knowledge-bases", "/login", "/register", "/handoff", "/partners/groups", "/space/mcp"]) {
    assert.equal(isProductPagePath(page), false, page);
  }
});

test("product-only mode still serves Next internals and public assets", () => {
  assert.equal(isStaticOrInternalPath("/_next/static/chunk.js"), true);
  assert.equal(isStaticOrInternalPath("/favicon.ico"), true);
  assert.equal(isStaticOrInternalPath("/brand/favicon-16x16.png"), true);
  assert.equal(isStaticOrInternalPath("/chat"), false);
});

test("feature flags accept the usual truthy spellings only", () => {
  for (const value of ["1", "true", "TRUE", " yes ", "on"]) assert.equal(parseFlag(value), true, value);
  for (const value of [undefined, "", "0", "false", "off", "no"]) assert.equal(parseFlag(value), false, String(value));
});

test("the closure test sees the product entry points", () => {
  const entries = productEntries().map(rel);
  assert.ok(entries.includes("app/layout.tsx"));
  assert.ok(fs.existsSync(path.join(webRoot, "shared", "api", "platform.ts")));
  assert.ok(entries.some((entry) => entry.startsWith("app/(platform)/goals/")));
  assert.ok(entries.some((entry) => entry.startsWith("app/(product)/learn/")));
});
