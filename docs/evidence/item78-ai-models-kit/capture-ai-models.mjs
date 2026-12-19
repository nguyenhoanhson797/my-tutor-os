#!/usr/bin/env node
// Item 78 page 2 (AI & Models on the shared settings-kit shell) driven-render
// capture harness. PREP version; run only on a heavy-slot GO.
//
// What it does, in order (on GO):
//   1. Gate: sample free RAM + foreign heavy node jobs (production build
//      scripts/build.mjs or next build, npm ci, vitest, next dev /
//      next-server / scripts/dev.mjs). Below 3.0 GB free, any foreign heavy
//      job, or an unavailable process query => PENDING with the sample JSON,
//      exit 3, and nothing further is started.
//   2. --install: only when web/node_modules/next is missing, runs
//      `node npm-cli.js ci --legacy-peer-deps` hidden (never npm.cmd / cmd.exe),
//      logging to install.log. Then requires node_modules/next (exit 2 if absent).
//   3. --build: runs `node scripts/build.mjs` hidden, logging to build.log.
//      Without --build (default or --skip-build) an existing build is reused
//      and a missing build output exits 2.
//   4. Starts the production server hidden on an ephemeral free port with
//      MYTUTOROS_API_BASE_URL=http://127.0.0.1:9 (no backend is ever contacted;
//      every /api/** request in the browser is fulfilled by dummy route seeds).
//   5. Launches headless Chromium only, then opens /settings/ai-models in a
//      fresh context per capture (1440x900 light, 1440x900 dark, 390x844 light,
//      390x844 dark; deviceScaleFactor 1, locale en) and asserts the kit-shell
//      page: header "AI & Models" + its description and sparkle icon, the
//      EnginesWorkspace tutor strip and provider rail, the Provider and model
//      form fields, the "Your provider key" section (write-only: the seeded key
//      shows only its last four, never a raw key), then drives Advanced open
//      (Usage today + spend-caps hand-off visible) and collapses it again.
//      At 390 (below Tailwind's xl breakpoint) EnginesWorkspace is list-first:
//      the rail is the first screen and the provider detail is reached through
//      "Change model"; the harness drives that, asserts the form and key card
//      there, and reloads back to the list screen for the captured frame.
//      Dark is not a page control: /api/v1/ui/preferences is not written on
//      this page, so dark captures seed localStorage mytutoros-color-mode=dark
//      in an init script before goto and assert html[data-mode="dark"] stays.
//      Every assertion is recorded pass/fail.
//   6. Immediately before each screenshot samples free RAM again (must be
//      >= 3.0 GB else PENDING exit 3), records capturedAt + capturedAtRamGB,
//      writes the PNG and its byte size.
//   7. Writes capture-record.json beside the captures. Teardown in finally:
//      browser.close(), taskkill /PID <serverPid> /T /F hidden, verify the
//      port is free and no residual server node process remains.
//
// Everything it spawns is hidden (windowsHide: true).
// Exit codes: 0 all four captures pass every assertion; 3 PENDING (gate);
// 1 harness/assertion failure; 2 missing prerequisite (node_modules/next,
// build output, Playwright, npm launcher).

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
const MIN_FREE_GB = 3.0;
const EXIT_PENDING = 3;

const NPM_NODE_EXE = "C:/nvm/v24.14.0/node.exe";
const NPM_CLI_JS = "C:/nvm/v24.14.0/node_modules/npm/bin/npm-cli.js";

// ── args ────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(name);

const DRY_RUN = flag("--dry-run");
const DO_INSTALL = flag("--install");
const DO_BUILD = flag("--build");
const SKIP_BUILD = flag("--skip-build");
const WEB_ROOT = path.resolve(opt("--web-root", path.join(REPO_ROOT, "monolith/application/web")));
const OUT_DIR = SCRIPT_DIR;
const PAGE_TIMEOUT_MS = Number.parseInt(opt("--timeout-ms", "60000"), 10) || 60000;
const BUILD_TIMEOUT_MS = Number.parseInt(opt("--build-timeout-ms", "1200000"), 10) || 1200000;
const INSTALL_TIMEOUT_MS = Number.parseInt(opt("--install-timeout-ms", "1200000"), 10) || 1200000;

const NEXT_DIST_DIR_RAW = process.env.MYTUTOROS_NEXT_DIST_DIR || ".next";
const NEXT_DIST_DIR = path.isAbsolute(NEXT_DIST_DIR_RAW)
  ? NEXT_DIST_DIR_RAW
  : path.join(WEB_ROOT, NEXT_DIST_DIR_RAW);
const BUILD_ID_PATH = path.join(NEXT_DIST_DIR, "BUILD_ID");
const NEXT_PACKAGE_JSON = path.join(WEB_ROOT, "node_modules", "next", "package.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");

const CAPTURES = [
  { name: "ai-models-kit-1440-light.png", viewport: { width: 1440, height: 900 }, mode: "light" },
  { name: "ai-models-kit-1440-dark.png", viewport: { width: 1440, height: 900 }, mode: "dark" },
  { name: "ai-models-kit-390-light.png", viewport: { width: 390, height: 844 }, mode: "light" },
  { name: "ai-models-kit-390-dark.png", viewport: { width: 390, height: 844 }, mode: "dark" },
];

// ── small helpers ───────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n) : null);

class PendingSignal extends Error {
  constructor(stage) {
    super(`PENDING at ${stage}`);
    this.pending = true;
    this.stage = stage;
  }
}

function gitHead() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: REPO_ROOT, encoding: "utf8", windowsHide: true, timeout: 15000,
  });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

function killTree(pid) {
  // Exact-PID teardown of a process WE spawned (with its own subtree only).
  if (!pid) return;
  const r = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true, stdio: "ignore", timeout: 15000,
  });
  if (r.error) {
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

// ── machine state + heavy-job gate ──────────────────────────────────────────
// One hidden, read-only CIM query (same contract as item 253 measure.mjs).
// CommandLine is available same-user; a node process we cannot classify is
// reported, not silently passed over. If the query itself fails the gate
// fails closed (PENDING) and says so in the sample.
function sampleMachineState(ownRootPids = []) {
  const ps = [
    "$os = Get-CimInstance Win32_OperatingSystem",
    "$procs = @(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object {",
    "  [pscustomobject]@{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; cmd = $_.CommandLine } })",
    "[pscustomobject]@{",
    "  freeRamGB = [math]::Round($os.FreePhysicalMemory / 1048576, 2);",
    "  totalRamGB = [math]::Round($os.TotalVisibleMemorySize / 1048576, 2);",
    "  nodeProcesses = $procs } | ConvertTo-Json -Compress -Depth 3",
  ].join("\n");
  const r = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    encoding: "utf8", windowsHide: true, timeout: 30000,
  });
  if (r.status !== 0 || !r.stdout) {
    // Fallback: node-reported free memory, no process list (gate fails closed).
    return {
      sampledVia: "os.freemem-fallback",
      freeRamGB: Math.round((os.freemem() / 1073741824) * 100) / 100,
      totalRamGB: Math.round((os.totalmem() / 1073741824) * 100) / 100,
      heavy: [],
      unclassifiedNodePids: [],
      foreignNodeCount: null,
    };
  }
  let raw;
  try {
    raw = JSON.parse(r.stdout.trim());
  } catch {
    return {
      sampledVia: "os.freemem-fallback",
      freeRamGB: Math.round((os.freemem() / 1073741824) * 100) / 100,
      totalRamGB: Math.round((os.totalmem() / 1073741824) * 100) / 100,
      heavy: [],
      unclassifiedNodePids: [],
      foreignNodeCount: null,
    };
  }
  const procs = raw.nodeProcesses ?? [];
  // Expand our own PID roots down their parent links, then exclude that tree.
  const own = new Set(ownRootPids.filter(Boolean).map(Number));
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) {
      if (p.parentPid && own.has(Number(p.parentPid)) && !own.has(Number(p.pid))) {
        own.add(Number(p.pid));
        grew = true;
      }
    }
  }
  const foreign = procs.filter((p) => !own.has(Number(p.pid)));
  const heavy = [];
  const unclassifiedNodePids = [];
  for (const p of foreign) {
    const cmd = String(p.cmd ?? "");
    const cls =
      /next\s+build|scripts[/\\]build\.mjs/i.test(cmd) ? "production-build" :
      /npm(\.cmd)?\b.*\bci\b|npm-cli\.js\s+ci/i.test(cmd) ? "npm-ci" :
      /vitest/i.test(cmd) ? "vitest" :
      /next\s+dev|next-server|scripts[/\\]dev\.mjs/i.test(cmd) ? "dev-server" :
      null;
    if (cls) heavy.push({ pid: p.pid, class: cls, cmd: cmd.slice(0, 160) });
    else unclassifiedNodePids.push(p.pid);
  }
  return {
    sampledVia: "cim:Win32_OperatingSystem+Win32_Process",
    freeRamGB: raw.freeRamGB,
    totalRamGB: raw.totalRamGB,
    foreignNodeCount: foreign.length,
    heavy,
    unclassifiedNodePids,
  };
}

function gate(stage, ownRootPids, results) {
  const s = sampleMachineState(ownRootPids);
  const entry = { stage, at: new Date().toISOString(), ...s };
  results.gates.push(entry);
  const queryOk = s.sampledVia === "cim:Win32_OperatingSystem+Win32_Process";
  const pass = queryOk && typeof s.freeRamGB === "number" && s.freeRamGB >= MIN_FREE_GB && s.heavy.length === 0;
  console.log(
    `${pass ? "GO" : "PENDING"} stage=${stage} freeRamGB=${s.freeRamGB} ` +
    `heavy=${s.heavy.length} (${s.heavy.map((h) => `${h.class}#${h.pid}`).join(",") || "none"}) ` +
    `foreignNode=${s.foreignNodeCount ?? "?"} unclassifiedNodePids=${(s.unclassifiedNodePids ?? []).join(",") || "none"}`,
  );
  if (!pass) {
    const why = !queryOk
      ? "process query unavailable (fail-closed)"
      : `need freeRamGB >= ${MIN_FREE_GB} and no foreign heavy job (production build / npm ci / vitest / dev server)`;
    console.log(`PENDING ${stage}: ${why}. Sample: ${JSON.stringify(entry)}`);
  }
  return { pass, entry, sample: s };
}

// ── dummy seeds (no real account, key, or backend is ever contacted) ────────
// Shapes follow docs/evidence/item253-timing/measure.mjs attachSeeds (cusk) and
// the item 78 General capture recipe; the session carries a csrf_token because
// platformFetch requires one before a mutating PUT (this page makes none).
// AI & Models reads its own routes: /api/v1/agent/settings, /agent/usage,
// /agent/backends, /agent/backends/prefs and /agent/providers (dummy).
const SEEDS = {
  session: {
    user: { id: "seed-u1", email: "seed@example.invalid", display_name: "Seed", email_verified: true },
    tenant: { id: "seed-t1", name: "Seed workspace", kind: "personal" },
    memberships: [{ tenant_id: "seed-t1", name: "Seed workspace", role: "owner" }],
    csrf_token: "seed-csrf",
    permissions: [],
  },
  uiContext: {
    schema_version: 1,
    as_of: "2026-12-13T00:00:00Z",
    etag: "seed-context-1",
    ttl_seconds: 60,
    actor: { user_id: "seed-u1", display_name: "Seed", email_verified: true, is_operator: true },
    tenant: { id: "seed-t1", kind: "personal", name: "Seed workspace", role: "owner" },
    memberships: [{ tenant_id: "seed-t1", name: "Seed workspace", kind: "personal", role: "owner" }],
    capabilities: {
      learn: true, create: true, publish: true, discover: true, operate: true,
      agent: { available: false, reason: "seed", states: [] },
      organization: { library: false, assignments: false, report: false, manage: false },
      catalog: { preview: true, review: "", report: false },
      commerce_available: false,
    },
    modes: [{
      key: "learn", label: "Learn",
      sections: [{ key: "home", label: "Home", href: "/", population: "all" }],
    }],
    labels: {},
    unsupported: [],
  },
  authStatus: { enabled: false, authenticated: false },
  // Dummy AI & Models seeds (shapes from item253 measure.mjs attachSeeds, the
  // agent-settings fixtures, and the real GET routes). No key material: the
  // seeded user key is represented only by its last four characters.
  agentSettings: {
    configured: true,
    provider: "openai",
    model: "gpt-4.1-mini",
    base_url: null,
    base_url_override: null,
    base_url_source: "none",
    key_source: "user",
    key_last4: "9f3a",
    key_updated_at: "2026-12-13T00:00:00Z",
    prices: { in_per_mtok: 0.4, out_per_mtok: 1.6, source: "table" },
    limits: {},
    allow_platform_key: false,
    agent_enabled: true,
    model_limits: null,
    permissions: { can_edit_settings: true, can_write_workspace_key: true },
    providers: [
      { id: "openai", label: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1"], default_base_url: "https://api.openai.com/v1" },
      { id: "anthropic", label: "Anthropic", models: ["claude-sonnet-4-5"], default_base_url: "https://api.anthropic.com/v1" },
    ],
    tutor_backend: { kind: "provider" },
  },
  agentUsage: {
    timezone: "Asia/Ho_Chi_Minh",
    today: { usd: 1.25, tokens: 4200, turns: 7 },
    month: { usd: 4.5, tokens: 121000, turns: 42 },
    caps: { user_daily_usd: 1, tenant_daily_usd: 5, global_daily_usd: 15 },
    by_billing: { platform: 0.18, byok: 0.03 },
  },
  backendPrefs: { prefs: {}, provider_prefs: { enabled: true, display_name: null } },
  providers: { providers: [] },
};

function loadBackendsSeed() {
  const fixture = path.join(WEB_ROOT, "tests/fixtures/agent-backends.json");
  if (fs.existsSync(fixture)) return JSON.parse(fs.readFileSync(fixture, "utf8"));
  return {
    backends: [{
      id: "claude", label: "Claude Code", installed: true, version: "seed",
      signed_in: true, mode: "cli", policy: "conditions", available: true,
      models_source: "none", models: [], reason: "models_require_acp",
      selectable: true, selectable_reason: null,
    }],
  };
}

// ── seed routes: every /api/** request is fulfilled locally ─────────────────
async function attachSeeds(page, bag) {
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    const fulfill = (status, body, headers = {}) => route.fulfill({
      status,
      contentType: "application/json",
      headers: { "Cache-Control": "no-store", ...headers },
      body: JSON.stringify(body),
    });
    try {
      let status = 404;
      let body = { code: "not_found", message: "seed: not mocked", details: {}, request_id: "seed-404" };
      let headers = {};
      let requestBody;
      if (p === "/api/v1/auth/session" && method === "GET") {
        status = 200; body = SEEDS.session;
      } else if (p === "/api/v1/ui/context" && method === "GET") {
        status = 200; body = SEEDS.uiContext; headers = { ETag: `"${SEEDS.uiContext.etag}"` };
      } else if (p === "/api/v1/ui/preferences" && method === "GET") {
        // Fresh account: no account copy, device defaults stand (light / "pop").
        status = 200; body = { preferences: null };
      } else if (p === "/api/v1/ui/preferences" && method === "PUT") {
        const raw = req.postData();
        try { requestBody = raw ? JSON.parse(raw) : null; } catch { requestBody = raw; }
        status = 200; body = { preferences: requestBody };
      } else if (p === "/api/auth/status" && method === "GET") {
        status = 200; body = SEEDS.authStatus;
      } else if (p === "/api/settings" && method === "GET") {
        // Product backend mounts no legacy settings service.
        status = 404; body = { detail: "seed: product backend mounts no legacy /api/settings" };
      } else if (p === "/api/settings/ui" && method === "PUT") {
        // 404 makes the UI save fall through to /api/v1/ui/preferences.
        status = 404; body = { detail: "seed: product backend mounts no legacy /api/settings/ui" };
      } else if (p === "/api/v1/agent/settings" && method === "GET") {
        status = 200; body = SEEDS.agentSettings;
      } else if (p === "/api/v1/agent/usage" && method === "GET") {
        status = 200; body = SEEDS.agentUsage;
      } else if (p === "/api/v1/agent/backends" && method === "GET") {
        status = 200; body = loadBackendsSeed();
      } else if (p === "/api/v1/agent/backends/prefs" && method === "GET") {
        status = 200; body = SEEDS.backendPrefs;
      } else if (p === "/api/v1/agent/providers" && method === "GET") {
        status = 200; body = SEEDS.providers;
      }
      const entry = { method, path: p, status };
      if (requestBody !== undefined) entry.body = requestBody;
      bag.requests.push(entry);
      await fulfill(status, body, headers);
    } catch {
      bag.requests.push({ method, path: p, status: "route-closed" });
    }
  });
}

function countsFor(log) {
  const counts = {};
  for (const r of log) {
    const key = `${r.method} ${r.path} -> ${r.status}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

// ── ports + tiny http probe ─────────────────────────────────────────────────
function findPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

function rawGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(new Error("timeout")));
  });
}

function rawGetText(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.setTimeout(20000, () => req.destroy(new Error("timeout")));
  });
}

function loadChromium() {
  const require = createRequire(path.join(WEB_ROOT, "package.json"));
  const tried = [];
  for (const mod of ["playwright-core", "@playwright/test", "playwright"]) {
    try {
      const loaded = require(mod);
      if (loaded && loaded.chromium) return { chromium: loaded.chromium, module: mod, tried };
      tried.push(`${mod}: no chromium export`);
    } catch (e) {
      tried.push(`${mod}: ${e?.code ?? e?.message ?? e}`);
    }
  }
  throw new Error(`no Playwright module with chromium under ${WEB_ROOT}/node_modules (${tried.join("; ")})`);
}

// ── one driven capture ──────────────────────────────────────────────────────
// Browser-generated "Failed to load resource ... 404" console entries for our
// own mocked legacy endpoints (/api/settings, /api/settings/ui, unknown api
// paths) are expected network noise, kept in the request/console log but not
// treated as application errors. Every other console error and any page error
// fails the capture.
const EXPECTED_404_TEXT = /^Failed to load resource: the server responded with a status of 404\b/;

function isExpectedMocked404Console(text, url, requests) {
  if (!EXPECTED_404_TEXT.test(text)) return false;
  let pathname = "";
  try { pathname = url ? new URL(url).pathname : ""; } catch { pathname = ""; }
  if (!pathname) {
    const inText = text.match(/https?:\/\/[^\s)]+/);
    if (inText) {
      try { pathname = new URL(inText[0]).pathname; } catch { pathname = ""; }
    }
  }
  return pathname.startsWith("/api/") && requests.some((r) => r.path === pathname && r.status === 404);
}

async function captureOne(browser, baseUrl, cap, headSha, ownPids, results) {
  const outPath = path.join(OUT_DIR, cap.name);
  const record = {
    name: cap.name,
    file: cap.name,
    viewport: cap.viewport,
    expectedMode: cap.mode,
    startedAt: new Date().toISOString(),
    capturedAt: null,
    capturedAtRamGB: null,
    preCaptureSample: null,
    fileSizeBytes: null,
    assertions: [],
    requests: [],
    requestCounts: {},
    consoleErrors: [],
    unexpectedConsoleErrors: [],
    pageErrors: [],
    activeTheme: null,
    themeTiles: [],
    headerIcon: null,
    tutorStrip: null,
    keyMasked: null,
    advanced: null,
    buildStamp: null,
    overflow: null,
    pending: false,
    pendingStage: null,
    error: null,
    allPassed: false,
  };
  const expect = (cond, message) => { if (!cond) throw new Error(message); };
  const assertion = async (id, fn) => {
    try {
      const detail = await fn();
      record.assertions.push({ id, pass: true, detail: detail === undefined ? null : detail });
      return true;
    } catch (e) {
      record.assertions.push({ id, pass: false, error: String(e?.message ?? e).slice(0, 500) });
      return false;
    }
  };

  let context = null;
  const bag = { requests: [] };
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // Fresh browser context per capture: no shared storage, no cookies.
    // colorScheme stays light for every capture: AI & Models has no theme/mode
    // control, so dark is reached the way the app boots dark for this account
    // — localStorage mytutoros-color-mode=dark written before the boot script
    // runs (account preferences are empty: { preferences: null }).
    context = await browser.newContext({
      viewport: cap.viewport,
      deviceScaleFactor: 1,
      locale: "en",
      colorScheme: "light",
    });
    if (cap.mode === "dark") {
      await context.addInitScript(() => {
        try { window.localStorage.setItem("mytutoros-color-mode", "dark"); } catch { /* storage off */ }
      });
    }
    const page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text();
      const loc = m.location();
      const url = loc?.url ?? "";
      const expectedNetwork404 = isExpectedMocked404Console(text, url, bag.requests);
      consoleErrors.push({ text: text.slice(0, 400), url: url.slice(0, 300), expectedNetwork404 });
    });
    page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 800)));
    await attachSeeds(page, bag);

    // 1. Navigate and settle.
    await page.goto(`${baseUrl}/settings/ai-models`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
    await page.getByRole("heading", { level: 1, name: "AI & Models", exact: true })
      .waitFor({ state: "visible", timeout: PAGE_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: PAGE_TIMEOUT_MS }).catch(() => undefined);

    const isDesktop = cap.viewport.width >= 1280; // Tailwind xl: rail beside detail

    await assertion("settings-load-settled", async () => {
      await page.getByText(/^Loading settings/).first().waitFor({ state: "hidden", timeout: 20000 });
      const errorBanner = await page.getByText("Settings are not available on this deployment yet.", { exact: true }).count();
      expect(errorBanner === 0, `settings load error banner present (${errorBanner})`);
      const legacyReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/settings");
      expect(Boolean(legacyReq) && legacyReq.status === 404, `GET /api/settings mock not observed: ${JSON.stringify(legacyReq)}`);
      const agentReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/v1/agent/settings");
      expect(Boolean(agentReq) && agentReq.status === 200, `GET /api/v1/agent/settings mock not observed: ${JSON.stringify(agentReq)}`);
      const usageReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/v1/agent/usage");
      expect(Boolean(usageReq) && usageReq.status === 200, `GET /api/v1/agent/usage mock not observed: ${JSON.stringify(usageReq)}`);
      const agentsPageError = page.getByText("Could not load the agent settings", { exact: true });
      expect((await agentsPageError.count()) === 0, "AI & Models load error alert is visible");
      return { loadingBannerGone: true, getSettingsStatus: legacyReq.status };
    });

    // 2. Page structure: kit shell header with the existing sparkle mark.
    await assertion("heading-and-description", async () => {
      const h1 = page.getByRole("heading", { level: 1, name: "AI & Models", exact: true });
      const h1Count = await h1.count();
      expect(h1Count === 1, `expected 1 level-1 heading "AI & Models", got ${h1Count}`);
      const h1Text = (await h1.innerText()).trim();
      expect(h1Text === "AI & Models", `h1 text ${JSON.stringify(h1Text)}`);
      const description = "Choose the model the tutor uses, connect your own provider key, and watch what it spends.";
      const desc = page.getByText(description, { exact: true });
      const descCount = await desc.count();
      expect(descCount >= 1 && await desc.first().isVisible(), `description not visible (count ${descCount})`);
      const iconCount = await page.locator('[data-tour="tour-page-heading"] svg').count();
      record.headerIcon = { svgCount: iconCount };
      expect(iconCount >= 1, `header icon (Sparkles svg) missing beside tour-page-heading (count ${iconCount})`);
      return { h1: h1Text, description, headerIconSvgs: iconCount };
    });

    // 3. Essentials: EnginesWorkspace tutor strip and provider rail as today.
    await assertion("tutor-strip", async () => {
      const strip = page.locator('[data-tutor-strip="true"]');
      const count = await strip.count();
      expect(count === 1, `expected 1 [data-tutor-strip="true"], got ${count}`);
      expect(await strip.first().isVisible(), "tutor strip not visible");
      const text = (await strip.first().innerText()).replace(/\s+/g, " ").trim();
      record.tutorStrip = text;
      expect(text.includes("Tutor uses"), `tutor strip missing "Tutor uses": ${text}`);
      expect(text.includes("OpenAI"), `tutor strip missing seeded provider "OpenAI": ${text}`);
      expect(text.includes("gpt-4.1-mini"), `tutor strip missing seeded model "gpt-4.1-mini": ${text}`);
      return { text };
    });

    await assertion("provider-rail", async () => {
      const builtInHeading = page.getByRole("heading", { level: 3, name: "Built-in", exact: true });
      expect((await builtInHeading.count()) === 1 && await builtInHeading.first().isVisible(), 'rail heading "Built-in" not visible');
      const builtInList = page.getByRole("list", { name: "Built-in", exact: true });
      expect((await builtInList.count()) === 1 && await builtInList.first().isVisible(), 'rail list "Built-in" not visible');
      const builtInText = (await builtInList.first().innerText()).replace(/\s+/g, " ").trim();
      expect(builtInText.includes("API provider"), `rail missing the API provider row: ${builtInText.slice(0, 200)}`);
      const providersHeading = page.getByRole("heading", { level: 3, name: "Your providers", exact: true });
      expect((await providersHeading.count()) === 1 && await providersHeading.first().isVisible(), 'rail heading "Your providers" not visible');
      // Detected CLI tools (the seeded fixture has Claude Code and Codex).
      const backendsReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/v1/agent/backends");
      expect(Boolean(backendsReq) && backendsReq.status === 200, `GET /api/v1/agent/backends mock not observed: ${JSON.stringify(backendsReq)}`);
      const profilesReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/v1/agent/providers");
      expect(Boolean(profilesReq) && profilesReq.status === 200, `GET /api/v1/agent/providers mock not observed: ${JSON.stringify(profilesReq)}`);
      const prefsReq = bag.requests.find((r) => r.method === "GET" && r.path === "/api/v1/agent/backends/prefs");
      expect(Boolean(prefsReq) && prefsReq.status === 200, `GET /api/v1/agent/backends/prefs mock not observed: ${JSON.stringify(prefsReq)}`);
      const claudeText = await page.getByText("Claude Code", { exact: false }).count();
      expect(claudeText >= 1, "seeded CLI engine row (Claude Code) not found in the rail");
      return { builtInHeading: (await builtInHeading.first().innerText()).trim(), builtInList: builtInText.slice(0, 200), claudeRows: claudeText };
    });

    // 4. Essentials: the Provider and model form fields and the write-only key card.
    await assertion("provider-model-form", async () => {
      const providerSelect = page.getByLabel("Provider", { exact: true });
      const modelInput = page.getByLabel("Model", { exact: true });
      const baseUrlInput = page.getByLabel("Base URL", { exact: true });
      const saveButton = page.getByRole("button", { name: "Save provider and model", exact: true });
      expect((await providerSelect.count()) === 1, `Provider select count=${await providerSelect.count()}`);
      expect((await modelInput.count()) === 1, `Model input count=${await modelInput.count()}`);
      expect((await baseUrlInput.count()) === 1, `Base URL input count=${await baseUrlInput.count()}`);
      expect((await saveButton.count()) === 1, `Save provider and model button count=${await saveButton.count()}`);
      expect((await providerSelect.inputValue()) === "openai", `Provider value ${JSON.stringify(await providerSelect.inputValue())}`);
      expect((await modelInput.inputValue()) === "gpt-4.1-mini", `Model value ${JSON.stringify(await modelInput.inputValue())}`);
      const options = await providerSelect.locator("option").allInnerTexts();
      expect(options.includes("OpenAI"), `Provider options missing OpenAI: ${JSON.stringify(options)}`);
      expect(options.includes("Anthropic"), `Provider options missing Anthropic: ${JSON.stringify(options)}`);
      if (isDesktop) {
        expect(await providerSelect.isVisible(), "Provider select not visible at 1440");
        expect(await modelInput.isVisible(), "Model input not visible at 1440");
        expect(await baseUrlInput.isVisible(), "Base URL input not visible at 1440");
        expect(await saveButton.isVisible(), "Save provider and model button not visible at 1440");
        const heading = page.getByRole("heading", { level: 2, name: "Provider and model", exact: true });
        expect((await heading.count()) === 1 && await heading.first().isVisible(), 'section heading "Provider and model" not visible at 1440');
      } else {
        // Below xl, EnginesWorkspace is list-first: the detail is reached from
        // the rail / "Change model". Assert it is hidden first, then drive it.
        expect(!(await providerSelect.isVisible()), "Provider select should be behind the list screen at 390");
        const changeModel = page.getByRole("button", { name: "Change model", exact: true });
        expect((await changeModel.count()) === 1, `Change model button count=${await changeModel.count()}`);
        await changeModel.click();
        await providerSelect.waitFor({ state: "visible", timeout: 10000 });
        expect(await providerSelect.isVisible(), "Provider select not visible after Change model at 390");
        expect(await modelInput.isVisible(), "Model input not visible after Change model at 390");
        expect(await baseUrlInput.isVisible(), "Base URL input not visible after Change model at 390");
        expect(await saveButton.isVisible(), "Save provider and model button not visible after Change model at 390");
        const heading = page.getByRole("heading", { level: 2, name: "Provider and model", exact: true });
        expect((await heading.count()) === 1 && await heading.first().isVisible(), 'section heading "Provider and model" not visible after Change model at 390');
      }
      return {
        provider: await providerSelect.inputValue(),
        model: await modelInput.inputValue(),
        baseUrlPlaceholder: await baseUrlInput.getAttribute("placeholder"),
        options: options.map((o) => o.trim()),
        detailDriven: !isDesktop,
      };
    });

    await assertion("provider-key-section-write-only", async () => {
      const heading = page.getByRole("heading", { level: 2, name: "Your provider key", exact: true });
      expect((await heading.count()) === 1, '"Your provider key" section heading count != 1');
      expect(await heading.first().isVisible(), '"Your provider key" heading not visible');
      const section = page.locator("section").filter({ has: heading });
      const sectionText = (await section.first().innerText()).replace(/\s+/g, " ").trim();
      record.keyMasked = sectionText.slice(0, 400);
      // The seeded key is represented only by its last four characters; the
      // card never renders a raw key value.
      expect(!/sk-[A-Za-z0-9]/.test(sectionText), `raw-looking key text found in key section: ${sectionText.slice(0, 200)}`);
      const bodyText = await page.evaluate(() => document.body.innerText);
      expect(!/sk-[A-Za-z0-9]{8,}/.test(bodyText), "raw-looking secret in page text");
      // Seed has key_source "user", configured true, key_last4 "9f3a".
      expect(sectionText.includes("9f3a"), `last four "9f3a" not shown in key section: ${sectionText.slice(0, 250)}`);
      expect(sectionText.includes("••••") || sectionText.includes("****"), `masked key bullet not shown: ${sectionText.slice(0, 250)}`);
      return { maskedHead: sectionText.slice(0, 200) };
    });

    await assertion("agent-off-callout-absent-when-enabled", async () => {
      // The seeded agent is enabled (agent_enabled: true), so the agent-off
      // callout must not show; the callout path stays covered by the unit spec.
      const callout = page.getByText("The agent is switched off right now", { exact: true });
      expect((await callout.count()) === 0, `agent-off callout present although seeded agent_enabled=true (count ${await callout.count()})`);
      return { agentEnabled: true, calloutCount: 0 };
    });

    // 5. Kit Advanced layer: collapsed with its summary.
    const advancedToggle = page.locator('button[aria-controls="settings-advanced-ai-models"]');
    const advancedPanelId = "settings-advanced-ai-models";
    const collapsedSelector = '[data-settings-layer-collapsed="advanced"]';
    const advancedSummary = "Usage today, spend caps, provider profiles and their models";

    await assertion("advanced-collapsed-with-summary", async () => {
      const count = await advancedToggle.count();
      expect(count === 1, `expected 1 Advanced toggle button[aria-controls="settings-advanced-ai-models"], got ${count}`);
      const expanded = await advancedToggle.getAttribute("aria-expanded");
      expect(expanded === "false", `Advanced aria-expanded=${JSON.stringify(expanded)} initially`);
      const label = (await advancedToggle.innerText()).replace(/\s+/g, " ").trim();
      expect(/^Advanced\b/.test(label), `Advanced button label ${JSON.stringify(label)}`);
      expect(label.includes(advancedSummary), `Advanced summary missing from toggle label: ${JSON.stringify(label)}`);
      // keepMounted: the panel exists but is collapsed (zero-height, invisible).
      const collapsed = page.locator(collapsedSelector);
      expect((await collapsed.count()) === 1, `collapsed Advanced container count=${await collapsed.count()}`);
      const collapsedVisible = await collapsed.first().isVisible();
      expect(!collapsedVisible, "collapsed Advanced container is visibly rendered");
      const box = await collapsed.first().boundingBox();
      expect(!box || box.height <= 1, `collapsed Advanced container still takes height: ${JSON.stringify(box)}`);
      record.advanced = { ariaExpanded: expanded, label, collapsedContainer: true };
      return { ariaExpanded: expanded, label, collapsedContainer: true };
    });

    await assertion("no-expert-toggle", async () => {
      const byControls = await page.locator('button[aria-controls="settings-expert-ai-models"], #settings-expert-ai-models').count();
      const byName = await page.getByRole("button", { name: /^Expert\b/ }).count();
      expect(byControls === 0, `found ${byControls} Expert layer control(s) by aria-controls`);
      expect(byName === 0, `found ${byName} Expert button(s) by name`);
      return { expertControls: 0, expertButtons: 0 };
    });

    // 6. Drive Advanced: open, assert Usage today + spend-caps hand-off, close.
    await assertion("advanced-open-usage", async () => {
      const usageBefore = await page.getByRole("heading", { level: 2, name: "Usage today", exact: true }).isVisible().catch(() => false);
      expect(!usageBefore, "Usage today heading is visible while Advanced is collapsed");
      await advancedToggle.click();
      await page.waitForFunction(
        () => document.querySelector('button[aria-controls="settings-advanced-ai-models"]')?.getAttribute("aria-expanded") === "true",
        null, { timeout: 10000 },
      );
      const panel = page.locator(`#${advancedPanelId}`);
      await panel.waitFor({ state: "visible", timeout: 10000 });
      const usageHeading = panel.getByRole("heading", { level: 2, name: "Usage today", exact: true });
      expect((await usageHeading.count()) === 1 && await usageHeading.first().isVisible(), '"Usage today" heading not visible after opening Advanced');
      const panelText = (await panel.innerText()).replace(/\s+/g, " ").trim();
      expect(panelText.includes("What the tutor has spent for you since midnight, UTC."), `usage section description missing: ${panelText.slice(0, 300)}`);
      expect(panelText.includes("Spend today"), `usage card "Spend today" tile missing: ${panelText.slice(0, 300)}`);
      expect(panelText.includes("Tokens today"), `usage card "Tokens today" tile missing: ${panelText.slice(0, 300)}`);
      expect(panelText.includes("Turns today"), `usage card "Turns today" tile missing: ${panelText.slice(0, 300)}`);
      expect(panelText.includes("Paid by your key"), `usage card "Paid by your key" missing: ${panelText.slice(0, 300)}`);
      const capsLink = panel.getByRole("link", { name: "Usage and spend caps, for you and this workspace", exact: true });
      expect((await capsLink.count()) === 1 && await capsLink.first().isVisible(), "usage-limits hand-off link not visible after opening Advanced");
      const href = await capsLink.first().getAttribute("href");
      expect(href === "/settings/usage-limits", `usage-limits link href=${JSON.stringify(href)}`);
      return { ariaExpanded: "true", usageVisible: true, capsHref: href, usageHead: panelText.slice(0, 200) };
    });

    await assertion("advanced-collapse", async () => {
      await advancedToggle.click();
      await page.waitForFunction(
        () => document.querySelector('button[aria-controls="settings-advanced-ai-models"]')?.getAttribute("aria-expanded") === "false",
        null, { timeout: 10000 },
      );
      const expanded = await advancedToggle.getAttribute("aria-expanded");
      expect(expanded === "false", `Advanced aria-expanded=${JSON.stringify(expanded)} after second click`);
      const collapsed = page.locator(collapsedSelector);
      expect((await collapsed.count()) === 1, `collapsed Advanced container count=${await collapsed.count()} after collapse`);
      expect(!(await collapsed.first().isVisible()), "collapsed Advanced container is visibly rendered after collapse");
      const usageVisible = await page.getByRole("heading", { level: 2, name: "Usage today", exact: true }).isVisible().catch(() => false);
      expect(!usageVisible, "Usage today heading still visible after collapsing Advanced");
      return { ariaExpanded: expanded, collapsedContainer: true };
    });

    // 6b. 390: reload back to the list screen (the detail pushed the rail off
    // screen) so the captured phone frame is the page's first screen.
    if (!isDesktop) {
      await assertion("mobile-return-to-list", async () => {
        await page.reload({ waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
        await page.getByRole("heading", { level: 1, name: "AI & Models", exact: true })
          .waitFor({ state: "visible", timeout: PAGE_TIMEOUT_MS });
        await page.waitForLoadState("networkidle", { timeout: PAGE_TIMEOUT_MS }).catch(() => undefined);
        await page.locator('[data-tutor-strip="true"]').first().waitFor({ state: "visible", timeout: 20000 });
        await page.getByRole("heading", { level: 3, name: "Built-in", exact: true }).first().waitFor({ state: "visible", timeout: 20000 });
        const listVisible = await page.getByRole("button", { name: "Change model", exact: true }).count();
        expect(listVisible === 1, `after reload the list screen "Change model" button count=${listVisible}`);
        const expanded = await page.locator('button[aria-controls="settings-advanced-ai-models"]').getAttribute("aria-expanded");
        expect(expanded === "false", `Advanced aria-expanded=${JSON.stringify(expanded)} after reload`);
        return { listScreen: true, advancedExpanded: expanded };
      });
    }

    // 7. Capture frame state: scroll to top, let styles/fonts settle.
    const scroller = page.locator("[data-settings-scroll]");
    await scroller.first().evaluate((el) => { el.scrollTop = 0; });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(async () => { if (document.fonts?.ready) await document.fonts.ready; return true; }).catch(() => undefined);
    await sleep(300);
    await scroller.first().evaluate((el) => { el.scrollTop = 0; });

    await assertion("capture-frame-state", async () => {
      const scrollTop = await scroller.first().evaluate((el) => el.scrollTop);
      const expanded = await advancedToggle.getAttribute("aria-expanded");
      const collapsedCount = await page.locator(collapsedSelector).count();
      expect(scrollTop === 0, `[data-settings-scroll].scrollTop=${scrollTop}`);
      expect(expanded === "false", `Advanced aria-expanded=${JSON.stringify(expanded)} at capture time`);
      expect(collapsedCount === 1, `collapsed Advanced container count=${collapsedCount} at capture time (keepMounted)`);
      expect(!(await page.locator(collapsedSelector).first().isVisible()), "collapsed Advanced container visible at capture time");
      return { scrollTop, advancedExpanded: expanded, collapsedContainer: true };
    });

    await assertion("final-mode", async () => {
      const dataMode = await page.evaluate(() => document.documentElement.dataset.mode);
      expect(dataMode === cap.mode, `document.documentElement.dataset.mode=${JSON.stringify(dataMode)} expected ${JSON.stringify(cap.mode)}`);
      const stored = await page.evaluate(() => {
        try { return window.localStorage.getItem("mytutoros-color-mode"); } catch { return null; }
      });
      if (cap.mode === "dark") expect(stored === "dark", `localStorage mytutoros-color-mode=${JSON.stringify(stored)}`);
      return { dataMode, expected: cap.mode, storedMode: stored };
    });

    await assertion("no-preferences-put", async () => {
      // This page applies immediately and has no Mode control: it must never
      // write account preferences. Dark was seeded in localStorage before boot.
      const puts = bag.requests.filter((r) => r.method === "PUT" && r.path === "/api/v1/ui/preferences").length;
      expect(puts === 0, `unexpected PUT /api/v1/ui/preferences (${puts}) on AI & Models`);
      const tourActions = await page.locator('[data-tour="tour-actions"]').count();
      const applyButtons = await page.getByRole("button", { name: "Apply changes", exact: true }).count();
      const changedBadge = await page.locator('[role="status"]', { hasText: "Unsaved changes" }).count();
      const resetButtons = await page.getByRole("button", { name: "Reset", exact: true }).count();
      expect(tourActions === 0, `staged toolbar actions present (${tourActions})`);
      expect(applyButtons === 0, `Apply changes button present (${applyButtons})`);
      expect(changedBadge === 0, `Changed badge present (${changedBadge})`);
      expect(resetButtons === 0, `Reset button present (${resetButtons})`);
      return { putCount: 0, tourActions, applyButtons, changedBadge, resetButtons };
    });

    await assertion("no-horizontal-overflow", async () => {
      const m = await page.evaluate(() => {
        const sc = document.querySelector("[data-settings-scroll]");
        return {
          documentScrollWidth: document.documentElement.scrollWidth,
          windowInnerWidth: window.innerWidth,
          settingsScrollWidth: sc ? sc.scrollWidth : null,
          settingsClientWidth: sc ? sc.clientWidth : null,
        };
      });
      record.overflow = m;
      expect(m.documentScrollWidth <= m.windowInnerWidth + 1, `documentElement.scrollWidth ${m.documentScrollWidth} > innerWidth ${m.windowInnerWidth} + 1`);
      expect(m.settingsScrollWidth !== null, "[data-settings-scroll] not found");
      expect(m.settingsScrollWidth <= m.settingsClientWidth + 1, `[data-settings-scroll].scrollWidth ${m.settingsScrollWidth} > clientWidth ${m.settingsClientWidth} + 1`);
      return m;
    });

    await assertion("build-stamp-commit", async () => {
      // The build stamp element lives on General / About, not on AI & Models.
      // Prove the running server is the bundle built from HEAD:
      //  - the build id from .next/BUILD_ID is the one serving AI & Models;
      //  - General's server-rendered [data-testid="web-build-stamp"] carries
      //    the first 12 characters of HEAD (NEXT_PUBLIC_BUILD_COMMIT).
      const expectedCommit = headSha.slice(0, 12);
      const buildId = fs.existsSync(BUILD_ID_PATH) ? fs.readFileSync(BUILD_ID_PATH, "utf8").trim() : "";
      expect(buildId.length > 0, `no build id at ${BUILD_ID_PATH}`);
      const aiModelsHtml = await rawGetText(`${baseUrl}/settings/ai-models`);
      expect(aiModelsHtml.status === 200, `GET /settings/ai-models HTML status=${aiModelsHtml.status}`);
      expect(aiModelsHtml.body.includes(`/_next/static/${buildId}/`), `AI & Models HTML does not reference build id ${buildId}`);
      const generalHtml = await rawGetText(`${baseUrl}/settings/general`);
      expect(generalHtml.status === 200, `GET /settings/general HTML status=${generalHtml.status}`);
      const match = generalHtml.body.match(/data-testid="web-build-stamp"[^>]*data-build-commit="([^"]*)"/)
        ?? generalHtml.body.match(/data-build-commit="([^"]*)"/);
      const attrCommit = match ? match[1] : "";
      record.buildStamp = { buildId, attrCommit, expectedCommit, fullHeadSha: headSha };
      expect(attrCommit === expectedCommit, `data-build-commit ${JSON.stringify(attrCommit)} !== first 12 of HEAD ${JSON.stringify(expectedCommit)}`);
      return record.buildStamp;
    });

    // 7. Sample free RAM immediately before the screenshot; >= 3.0 GB or PENDING.
    const pre = gate(`capture:${cap.name}:pre-screenshot`, ownPids, results);
    record.capturedAt = pre.entry.at;
    record.capturedAtRamGB = pre.entry.freeRamGB;
    record.preCaptureSample = pre.entry;
    record.assertions.push({
      id: "pre-capture-ram",
      pass: pre.pass,
      detail: { freeRamGB: pre.entry.freeRamGB, minFreeGB: MIN_FREE_GB, heavy: pre.sample.heavy },
    });
    if (!pre.pass) {
      record.pending = true;
      record.pendingStage = `capture:${cap.name}:pre-screenshot`;
      return record;
    }

    await page.screenshot({ path: outPath, fullPage: false });
    const stat = fs.statSync(outPath);
    record.fileSizeBytes = stat.size;
    record.assertions.push({ id: "screenshot-written", pass: stat.size > 0, detail: { path: outPath, bytes: stat.size } });
  } catch (e) {
    if (e instanceof PendingSignal) {
      record.pending = true;
      record.pendingStage = e.stage;
    } else {
      record.error = String(e?.stack ?? e).slice(0, 4000);
      record.assertions.push({ id: "capture-runtime", pass: false, error: String(e?.message ?? e).slice(0, 500) });
    }
  } finally {
    record.requests = bag.requests.slice(0, 300);
    record.requestCounts = countsFor(bag.requests);
    record.consoleErrors = consoleErrors.slice(0, 200);
    record.unexpectedConsoleErrors = record.consoleErrors.filter((c) => !c.expectedNetwork404);
    record.pageErrors = pageErrors.slice(0, 50);
    record.assertions.push({
      id: "no-console-or-page-errors",
      pass: record.unexpectedConsoleErrors.length === 0 && record.pageErrors.length === 0,
      detail: {
        consoleErrors: record.consoleErrors.length,
        expectedNetwork404: record.consoleErrors.length - record.unexpectedConsoleErrors.length,
        unexpectedConsoleErrors: record.unexpectedConsoleErrors.length,
        pageErrors: record.pageErrors.length,
      },
    });
    if (context) await context.close().catch(() => undefined);
    record.allPassed = !record.pending && !record.error && record.assertions.length > 0 &&
      record.assertions.every((a) => a.pass) &&
      record.unexpectedConsoleErrors.length === 0 && record.pageErrors.length === 0 &&
      typeof record.fileSizeBytes === "number" && record.fileSizeBytes > 0;
  }
  return record;
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  if (DO_BUILD && SKIP_BUILD) {
    console.error("--build and --skip-build are mutually exclusive");
    process.exitCode = 2;
    return;
  }

  // Dry run: sample the gate once, print GO/PENDING + sample JSON, start nothing.
  if (DRY_RUN) {
    const dryResults = { gates: [] };
    const g = gate("dry-run", [process.pid], dryResults);
    console.log(
      `dry-run plan: install=${DO_INSTALL} build=${DO_BUILD} skipBuild=${SKIP_BUILD} ` +
      `captures=${CAPTURES.length} (${CAPTURES.map((c) => c.name).join(",")}) webRoot=${WEB_ROOT} outDir=${OUT_DIR}`,
    );
    console.log(`dry-run gate would ${g.pass ? "PASS" : "PEND"} (nothing installed, built, served, or launched; no files written)`);
    process.exitCode = g.pass ? 0 : EXIT_PENDING;
    return;
  }

  const headSha = gitHead();
  const results = {
    generatedAt: new Date().toISOString(),
    headSha,
    headShort: headSha.slice(0, 12),
    webRoot: WEB_ROOT,
    outDir: OUT_DIR,
    host: { platform: os.platform(), arch: os.arch(), cpus: os.cpus().length, node: process.version },
    args: { dryRun: DRY_RUN, install: DO_INSTALL, build: DO_BUILD, skipBuild: SKIP_BUILD, timeoutMs: PAGE_TIMEOUT_MS },
    playwrightModule: null,
    install: DO_INSTALL ? { ran: false } : { ran: false, skipped: true },
    build: DO_BUILD ? { ran: false } : { ran: false, skipped: true },
    gates: [],
    server: null,
    browser: null,
    teardown: null,
    captures: [],
    summary: null,
    pending: false,
    prerequisiteMissing: false,
    error: null,
  };
  const recordPath = path.join(OUT_DIR, "capture-record.json");
  const ownPids = [process.pid];
  let server = null;
  let serverPort = null;
  let serverPid = null;
  let browser = null;
  let exitCode = 0;
  let finished = false;

  const finish = async () => {
    if (finished) return;
    finished = true;
    const teardown = {
      browserClosed: null,
      serverPid,
      serverTaskkill: null,
      serverExited: null,
      portFreeAfterTeardown: null,
      residualSample: null,
    };
    if (browser) {
      try { await browser.close(); teardown.browserClosed = true; } catch (e) {
        teardown.browserClosed = false;
        teardown.browserCloseError = String(e?.message ?? e).slice(0, 300);
      }
      browser = null;
    }
    if (server) {
      const pid = server.pid;
      const exitPromise = new Promise((resolve) => {
        if (server.exitCode !== null || server.signalCode !== null) return resolve(true);
        server.once("exit", () => resolve(true));
        server.once("error", () => resolve(true));
      });
      // taskkill /PID <serverPid> /T /F, hidden: exact-PID tree teardown.
      killTree(pid);
      teardown.serverTaskkill = true;
      const exited = await Promise.race([exitPromise, sleep(5000).then(() => false)]);
      teardown.serverExited = exited || server.exitCode !== null || server.signalCode !== null;
      server = null;
    }
    if (serverPort) {
      const deadline = Date.now() + 10000;
      let free = false;
      while (Date.now() < deadline) {
        free = await isPortFree(serverPort);
        if (free) break;
        if (serverPid) killTree(serverPid);
        await sleep(250);
      }
      teardown.portFreeAfterTeardown = free;
    }
    // "Nothing left running": no foreign heavy node job and no node process at
    // the server PID (own root only, so a lingering server would show up).
    const residual = sampleMachineState([process.pid]);
    teardown.residualSample = {
      sampledVia: residual.sampledVia,
      freeRamGB: residual.freeRamGB,
      heavy: residual.heavy,
      foreignNodeCount: residual.foreignNodeCount,
      serverPidStillPresent: serverPid !== null && (residual.unclassifiedNodePids ?? []).map(Number).includes(Number(serverPid)),
      unclassifiedNodePids: residual.unclassifiedNodePids,
    };
    results.teardown = teardown;

    const captures = results.captures;
    results.summary = {
      total: captures.length,
      passed: captures.filter((c) => c.allPassed).length,
      failed: captures.filter((c) => !c.allPassed && !c.pending).length,
      pending: results.pending || captures.some((c) => c.pending),
    };
    try {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(recordPath, JSON.stringify(results, null, 2));
      console.log(`capture record written: ${recordPath}`);
      if (teardown.portFreeAfterTeardown === false) console.log(`WARNING: port ${serverPort} still busy after teardown`);
      if (teardown.residualSample?.serverPidStillPresent) console.log(`WARNING: server PID ${serverPid} still present after teardown`);
    } catch (e) {
      console.error(`could not write ${recordPath}: ${e?.message ?? e}`);
    }
  };

  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });

    // 1. Install (only with --install and only when node_modules/next is missing).
    if (DO_INSTALL) {
      if (fs.existsSync(NEXT_PACKAGE_JSON)) {
        results.install = { ran: false, skipped: true, reason: "node_modules/next present" };
        console.log("install skipped: node_modules/next present");
      } else {
        if (!fs.existsSync(NPM_NODE_EXE) || !fs.existsSync(NPM_CLI_JS)) {
          console.error(`npm launcher not found (${NPM_NODE_EXE} / ${NPM_CLI_JS}); cannot --install`);
          exitCode = 2;
          results.prerequisiteMissing = true;
          throw { prereq: true };
        }
        if (!gate("install", ownPids, results).pass) { exitCode = EXIT_PENDING; throw new PendingSignal("install"); }
        const installLog = path.join(OUT_DIR, "install.log");
        const logFd = fs.openSync(installLog, "w");
        const started = Date.now();
        // Hidden node -> npm-cli.js; never npm.cmd or cmd.exe.
        const child = spawn(NPM_NODE_EXE, [NPM_CLI_JS, "ci", "--legacy-peer-deps"], {
          cwd: WEB_ROOT, stdio: ["ignore", logFd, logFd], windowsHide: true,
        });
        ownPids.push(child.pid);
        const code = await Promise.race([
          new Promise((resolve) => {
            child.once("exit", (c) => resolve(c ?? 1));
            child.once("error", () => resolve(1));
          }),
          sleep(INSTALL_TIMEOUT_MS).then(() => { killTree(child.pid); return -1; }),
        ]);
        fs.closeSync(logFd);
        results.install = { ran: true, pid: child.pid, exitCode: code, durationMs: Date.now() - started, log: "install.log" };
        console.log(`install exit=${code} durationMs=${results.install.durationMs} log=${installLog}`);
        if (code !== 0) throw new Error(`npm ci failed (exit ${code}); see ${installLog}`);
      }
    }

    if (!fs.existsSync(NEXT_PACKAGE_JSON)) {
      console.error(`node_modules/next missing at ${NEXT_PACKAGE_JSON}; rerun with --install (gated heavy stage; see README)`);
      exitCode = 2;
      results.prerequisiteMissing = true;
      throw { prereq: true };
    }

    // 2. Build (or reuse an existing build; missing build output exits 2).
    if (DO_BUILD) {
      if (!gate("build", ownPids, results).pass) { exitCode = EXIT_PENDING; throw new PendingSignal("build"); }
      const buildLog = path.join(OUT_DIR, "build.log");
      const logFd = fs.openSync(buildLog, "w");
      const started = Date.now();
      const child = spawn(process.execPath, [path.join(WEB_ROOT, "scripts", "build.mjs")], {
        cwd: WEB_ROOT, stdio: ["ignore", logFd, logFd], windowsHide: true,
      });
      ownPids.push(child.pid);
      const code = await Promise.race([
        new Promise((resolve) => {
          child.once("exit", (c) => resolve(c ?? 1));
          child.once("error", () => resolve(1));
        }),
        sleep(BUILD_TIMEOUT_MS).then(() => { killTree(child.pid); return -1; }),
      ]);
      fs.closeSync(logFd);
      results.build = { ran: true, pid: child.pid, exitCode: code, durationMs: Date.now() - started, log: "build.log" };
      console.log(`build exit=${code} durationMs=${results.build.durationMs} log=${buildLog}`);
      if (code !== 0) throw new Error(`production build failed (exit ${code}); see ${buildLog}`);
      if (!fs.existsSync(BUILD_ID_PATH)) throw new Error(`production build finished but ${BUILD_ID_PATH} is missing`);
      results.build.buildId = fs.readFileSync(BUILD_ID_PATH, "utf8").trim();
    } else {
      if (!fs.existsSync(BUILD_ID_PATH)) {
        console.error(`no production build at ${BUILD_ID_PATH}; run with --build (gated) or --install --build`);
        exitCode = 2;
        results.prerequisiteMissing = true;
        throw { prereq: true };
      }
      results.build = {
        ran: false,
        skipped: true,
        skipBuildFlag: SKIP_BUILD,
        existingBuildId: fs.readFileSync(BUILD_ID_PATH, "utf8").trim(),
      };
      console.log(`build skipped: reusing existing build ${results.build.existingBuildId}`);
    }

    // 3. Serve: hidden production server on an ephemeral free port.
    if (!gate("serve", ownPids, results).pass) { exitCode = EXIT_PENDING; throw new PendingSignal("serve"); }
    const port = await findPort();
    if (!port || !(await isPortFree(port))) throw new Error(`ephemeral port ${port} is not free`);
    const baseUrl = `http://127.0.0.1:${port}`;
    server = spawn(
      process.execPath,
      [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)],
      {
        cwd: WEB_ROOT,
        env: { ...process.env, MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9", NEXT_TELEMETRY_DISABLED: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    ownPids.push(server.pid);
    serverPid = server.pid;
    serverPort = port;
    results.server = {
      pid: server.pid,
      port,
      baseUrl,
      command: `next start --hostname 127.0.0.1 --port ${port}`,
      env: { MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9", NEXT_TELEMETRY_DISABLED: "1" },
    };
    let serverLog = "";
    server.on("error", (e) => { serverLog = `${serverLog}${String(e)}`.slice(-4000); });
    server.stdout.on("data", (d) => { serverLog = `${serverLog}${d}`.slice(-4000); });
    server.stderr.on("data", (d) => { serverLog = `${serverLog}${d}`.slice(-4000); });
    const deadline = Date.now() + 60000;
    let ready = false;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) throw new Error(`next server exited early (code ${server.exitCode}):\n${serverLog}`);
      try { if ((await rawGet(`${baseUrl}/settings/ai-models`)) === 200) { ready = true; break; } } catch { /* startup race */ }
      await sleep(150);
    }
    if (!ready) throw new Error(`next server not ready in 60s:\n${serverLog}`);
    console.log(`server ready pid=${server.pid} port=${port} url=${baseUrl}`);

    // 4. Browser: gate, load Playwright headless chromium only.
    if (!gate("browser", ownPids, results).pass) { exitCode = EXIT_PENDING; throw new PendingSignal("browser"); }
    let chromium;
    try {
      const loaded = loadChromium();
      chromium = loaded.chromium;
      results.playwrightModule = loaded.module;
    } catch (e) {
      console.error(`Playwright not available under web/node_modules (${e?.message ?? e}); npm ci is a gated heavy stage; see README`);
      exitCode = 2;
      results.prerequisiteMissing = true;
      throw { prereq: true };
    }
    browser = await chromium.launch({ headless: true });
    results.browser = { engine: "chromium", headless: true, version: typeof browser.version === "function" ? browser.version() : null };

    // 5. Four driven captures, each gated immediately before it starts.
    let anyFailed = false;
    for (const cap of CAPTURES) {
      if (!gate(`capture:${cap.name}`, ownPids, results).pass) {
        exitCode = EXIT_PENDING;
        throw new PendingSignal(`capture:${cap.name}`);
      }
      const rec = await captureOne(browser, baseUrl, cap, headSha, ownPids, results);
      results.captures.push(rec);
      const passed = rec.assertions.filter((a) => a.pass).length;
      console.log(
        `capture ${cap.name}: ${rec.pending ? "PENDING" : rec.allPassed ? "PASS" : "FAIL"} ` +
        `assertions=${passed}/${rec.assertions.length} bytes=${rec.fileSizeBytes ?? 0} ` +
        `freeRamGB=${rec.capturedAtRamGB ?? "?"} requests=${rec.requests.length} ` +
        `consoleErrors=${rec.consoleErrors.length} (unexpected=${rec.unexpectedConsoleErrors.length}) ` +
        `pageErrors=${rec.pageErrors.length}`,
      );
      for (const a of rec.assertions) {
        if (!a.pass) console.log(`  FAIL ${cap.name} :: ${a.id}: ${a.error ?? JSON.stringify(a.detail)}`);
      }
      if (rec.pending) {
        exitCode = EXIT_PENDING;
        throw new PendingSignal(rec.pendingStage ?? `capture:${cap.name}`);
      }
      if (!rec.allPassed) anyFailed = true;
    }
    if (anyFailed) exitCode = 1;
  } catch (e) {
    if (e instanceof PendingSignal || (e && e.pending)) {
      results.pending = true;
      results.pendingStage = e?.stage ?? null;
      console.log("PENDING: heavy-slot gate failed; stage aborted, nothing further started.");
    } else if (e && e.prereq) {
      results.prerequisiteMissing = true;
    } else {
      exitCode = 1;
      results.error = String(e?.stack ?? e).slice(0, 4000);
      console.error(results.error);
    }
  } finally {
    await finish();
  }
  if (exitCode !== 0) process.exitCode = exitCode;
}

main().catch((e) => {
  console.error(e?.stack ?? e);
  process.exitCode = 1;
});
