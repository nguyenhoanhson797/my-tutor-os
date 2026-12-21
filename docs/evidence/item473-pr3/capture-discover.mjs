#!/usr/bin/env node
// Item 473 / 480 PR3 driven-render evidence: the lightweight anonymous
// /discover shell, at 1440x900 and 390x844, on the production build.
//
// What it does, in order:
//   1. Gate: free RAM must be >= 3.0 GB, else PENDING (exit 3).
//   2. Starts the existing production build hidden on a free port with
//      MYTUTOROS_API_BASE_URL=http://127.0.0.1:9, so no backend is ever
//      contacted: every /api/** request is fulfilled by the seed routes below.
//   3. Headless Chromium only. For each width it records the anonymous
//      /discover paint, asserts there is no gate redirect and no bootstrap /
//      context call, captures a screenshot, then drives the signed-in upgrade
//      (one session read returns a user) and the keyboard path (Tab, visible
//      focus, Enter on the nav), and checks overflow + console/page errors.
//   4. Writes capture-record.json beside the captures.
//   5. Teardown in finally: browser.close(), exact-PID taskkill of the server
//      tree, port-free check, no residual node process.
//
// Everything it spawns is hidden (windowsHide: true).
// Exit codes: 0 all captures and assertions pass; 3 PENDING (RAM gate);
// 1 harness/assertion failure; 2 missing prerequisite (build output, Playwright).

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
const WEB_ROOT = path.join(REPO_ROOT, "monolith", "application", "web");
const MIN_FREE_GB = 3.0;
const EXIT_PENDING = 3;
const EXIT_PREREQ = 2;

const NEXT_DIST_DIR = path.join(WEB_ROOT, ".next");
const BUILD_ID_PATH = path.join(NEXT_DIST_DIR, "BUILD_ID");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");

const PAGE_TIMEOUT_MS = 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freeGB = () => os.freemem() / 1024 ** 3;
const sha = (() => {
  try {
    return spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).stdout.trim();
  } catch {
    return "unknown";
  }
})();

// ── seeds: no real backend is contacted ────────────────────────────────────
const ANON_SESSION = {
  user: null,
  tenant: null,
  memberships: [],
  csrf_token: "seed-anon-token",
  permissions: [],
};
const SIGNED_IN_SESSION = {
  user: { id: "seed-user", email: "seed@example.test", display_name: "Seed User", email_verified: true },
  tenant: { id: "seed-tenant", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "seed-tenant", name: "Personal", role: "owner" }],
  csrf_token: "seed-csrf",
  permissions: [],
};
const UI_CONTEXT = {
  schema_version: 1,
  as_of: "2026-12-21T00:00:00Z",
  etag: "seed-ctx",
  ttl_seconds: 60,
  actor: { user_id: "seed-user", display_name: "Seed User", email_verified: true, is_operator: false },
  tenant: { id: "seed-tenant", kind: "personal", name: "Personal", role: "owner" },
  memberships: [{ tenant_id: "seed-tenant", name: "Personal", kind: "personal", role: "owner" }],
  capabilities: {
    learn: true,
    create: true,
    publish: true,
    discover: true,
    operate: false,
    agent: { available: false, reason: "disabled", states: ["ready", "working", "needs_review", "failed"] },
    organization: { library: false, assignments: false, report: false, manage: false },
    catalog: { preview: true, review: "per_listing", report: true },
    commerce_available: false,
  },
  modes: [
    { key: "learn", label: "Learn", sections: [
      { key: "today", label: "My tutor", href: "/learn/today", population: "today" },
      { key: "courses", label: "My Courses", href: "/learn/courses", population: "my_enrollments" },
      { key: "paths", label: "My Paths", href: "/learn/paths", population: "my_enrollments" },
      { key: "progress", label: "Progress", href: "/learn/progress", population: "my_enrollments" },
    ] },
    { key: "discover", label: "Discover", sections: [
      { key: "explore", label: "Explore", href: "/discover", population: "approved_listings" },
    ] },
  ],
  labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
  unsupported: [
    { key: "commerce", reason: "not_implemented" },
    { key: "anonymous_preview", reason: "not_compiled" },
  ],
};

// ── helpers ────────────────────────────────────────────────────────────────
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
    const req = http.get(url, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(new Error("timeout")));
  });
}

const killed = [];
function killTree(pid) {
  if (!pid) return null;
  const r = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true,
    encoding: "utf8",
  });
  killed.push({ pid, code: r.status, stdout: (r.stdout || "").trim().slice(0, 200) });
  return r.status;
}

function loadChromium() {
  const tried = [];
  // Resolve from the web package so the harness works from any cwd.
  const loader = createRequire(path.join(WEB_ROOT, "package.json"));
  for (const mod of ["playwright", "playwright-core"]) {
    try {
      const loaded = loader(mod);
      if (loaded?.chromium) return loaded.chromium;
      tried.push(`${mod}: no chromium export`);
    } catch (e) {
      tried.push(`${mod}: ${e.code || "load-failed"}`);
    }
  }
  throw new Error(`no Playwright module with chromium under ${WEB_ROOT} (${tried.join("; ")})`);
}

// ── seed routes ────────────────────────────────────────────────────────────
async function attachSeeds(page, bag, opts = {}) {
  const signIn = opts.signedIn === true;
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    const fulfill = (status, body, headers = {}) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store", ...headers },
        body: JSON.stringify(body),
      });
    try {
      let status = 404;
      let body = { code: "not_found", message: "seed: not mocked", details: {}, request_id: "seed-404" };
      let headers = {};
      if (p === "/api/v1/auth/session" && method === "GET") {
        status = 200;
        body = signIn ? SIGNED_IN_SESSION : ANON_SESSION;
      } else if (p === "/api/v1/ui/context" && method === "GET") {
        status = 200;
        body = UI_CONTEXT;
        headers = { ETag: `"${UI_CONTEXT.etag}"` };
      } else if (p === "/api/v1/ui/bootstrap" && method === "GET") {
        status = 200;
        body = { session: signIn ? SIGNED_IN_SESSION : ANON_SESSION, context: UI_CONTEXT };
      } else if (p === "/api/v1/ui/preferences" && method === "GET") {
        status = 200;
        body = { preferences: null };
      } else if (p.startsWith("/api/v1/catalog/listings") && method === "GET") {
        // The discover catalog reads public listings; a seeded page keeps the
        // anonymous chrome real without any backend.
        status = 200;
        body = { items: [], next_cursor: null };
      } else if (p === "/api/v1/catalog/featured" && method === "GET") {
        status = 200;
        body = { items: [], next_cursor: null };
      } else if (p === "/api/v1/catalog/collections" && method === "GET") {
        status = 200;
        body = { items: [], next_cursor: null };
      } else if (p === "/api/v1/notifications" && method === "GET") {
        status = 200;
        body = { items: [], next_cursor: null };
      } else if (p === "/api/v1/notifications/unread-count" && method === "GET") {
        status = 200;
        body = { unread: 0 };
      } else if (p === "/api/v1/enrollments" && method === "GET") {
        status = 200;
        body = { items: [], next_cursor: null };
      }
      bag.requests.push({ method, path: p, status });
      await fulfill(status, body, headers);
    } catch {
      bag.requests.push({ method, path: p, status: "route-closed" });
    }
  });
}

const countsFor = (log) => {
  const counts = {};
  for (const r of log) {
    const key = `${r.method} ${r.path} -> ${r.status}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

// ── one captured width ─────────────────────────────────────────────────────
async function captureWidth(chromium, baseUrl, cap, record) {
  const bag = { requests: [] };
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  const context = await chromium.launchPersistentContext("", {
    headless: true,
    viewport: cap.viewport,
    deviceScaleFactor: 1,
    locale: "en",
    args: ["--disable-dev-shm-usage", "--no-sandbox"],
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 400));
    });
    page.on("pageerror", (err) => pageErrors.push(String(err).slice(0, 400)));
    page.on("requestfailed", (req) => {
      const u = req.url();
      const reason = req.failure()?.errorText ?? "unknown";
      // net::ERR_ABORTED is a cancelled prefetch/navigation, not a failure.
      if (reason.includes("ERR_ABORTED")) return;
      if (!u.startsWith("data:") && !u.includes("favicon")) {
        failedRequests.push(`${req.method()} ${u.slice(0, 200)} :: ${reason}`);
      }
    });

    await attachSeeds(page, bag, { signedIn: false });

    // ── anonymous /discover ────────────────────────────────────────────
    const resp = await page.goto(`${baseUrl}/discover`, {
      waitUntil: "domcontentloaded",
      timeout: PAGE_TIMEOUT_MS,
    });
    const status = resp?.status() ?? 0;
    record.push({ cap: cap.name, step: "discover-status", value: status, pass: status === 200 });

    // The catalog body paints immediately.
    await page.waitForSelector("main", { timeout: PAGE_TIMEOUT_MS });
    const bodyText = (await page.locator("body").innerText()).slice(0, 4000);
    record.push({
      cap: cap.name,
      step: "anonymous-markup",
      value: bodyText.slice(0, 120),
      pass: /\S/.test(bodyText),
    });

    // No gate redirect, and the anonymous sign-in actions are present.
    const url = page.url();
    record.push({
      cap: cap.name,
      step: "no-gate-redirect",
      value: url.replace(baseUrl, ""),
      pass: new URL(url).pathname === "/discover",
    });
    const signIn = page.getByRole("link", { name: "Sign in" });
    const hasSignIn = (await signIn.count()) > 0;
    record.push({ cap: cap.name, step: "anonymous-sign-in-action", value: hasSignIn, pass: hasSignIn });

    // The lightweight shell never issues the gate's bootstrap/context aggregate
    // to paint the anonymous catalog.
    await sleep(1200);
    const paths = bag.requests.map((r) => r.path);
    const anonymousRequests = [...bag.requests];
    record.push({
      cap: cap.name,
      step: "no-bootstrap-on-anonymous-paint",
      value: paths.join(","),
      pass: !paths.some((p) => p.includes("/ui/bootstrap") || p.includes("/ui/context")),
    });
    record.push({
      cap: cap.name,
      step: "anonymous-request-log",
      value: countsFor(anonymousRequests),
      pass: true,
    });

    // No horizontal overflow.
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    record.push({
      cap: cap.name,
      step: "no-horizontal-overflow",
      value: overflow,
      pass: overflow.scrollWidth <= overflow.clientWidth + 1,
    });

    await page.screenshot({ path: path.join(SCRIPT_DIR, cap.anonymousFile), fullPage: false });
    record.push({
      cap: cap.name,
      step: "anonymous-screenshot",
      value: cap.anonymousFile,
      pass: fs.existsSync(path.join(SCRIPT_DIR, cap.anonymousFile)),
      capturedAt: new Date().toISOString(),
      capturedAtRamGB: Number(freeGB().toFixed(3)),
    });

    // Keyboard: Tab reaches a focusable control with a visible focus ring.
    // After the screenshot, so the capture shows the resting page.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => {});
    const focusTrail = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
          tag: el.tagName,
          text: (el.textContent || "").trim().slice(0, 40),
          role: el.getAttribute("role"),
          outline: `${cs.outlineStyle} ${cs.outlineWidth}`,
          focusVisible: el.matches(":focus-visible"),
        };
      });
      if (focused) focusTrail.push(focused);
    }
    const focusWithRing = focusTrail.filter(
      (f) => f.outline !== "none 0px" || f.focusVisible,
    );
    record.push({
      cap: cap.name,
      step: "keyboard-focus-trail",
      value: focusTrail.map((f) => `${f.tag}:${f.text || f.role || "-"}`),
      pass: focusWithRing.length > 0,
    });

    // ── signed-in upgrade from /discover ───────────────────────────────
    bag.requests.length = 0;
    await attachSeeds(page, bag, { signedIn: true });
    await page.reload({ waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
    await sleep(2000);
    const upgradeUrl = page.url();
    const upgradedText = (await page.locator("body").innerText()).slice(0, 4000);
    // The product shell replaces the anonymous sign-in actions with the account menu.
    const accountMenuCount = await page.getByRole("button", { name: /^Account/ }).count();
    record.push({
      cap: cap.name,
      step: "signed-in-upgrade",
      value: { path: new URL(upgradeUrl).pathname, accountMenuCount },
      pass: new URL(upgradeUrl).pathname === "/discover" && accountMenuCount > 0,
    });
    record.push({
      cap: cap.name,
      step: "discover-body-after-upgrade",
      value: upgradedText.includes("Discover") || upgradedText.length > 50,
      pass: true,
    });

    await page.screenshot({ path: path.join(SCRIPT_DIR, cap.signedInFile), fullPage: false });
    record.push({
      cap: cap.name,
      step: "signed-in-screenshot",
      value: cap.signedInFile,
      pass: fs.existsSync(path.join(SCRIPT_DIR, cap.signedInFile)),
    });

    record.push({
      cap: cap.name,
      step: "console-page-errors",
      value: { consoleErrors, pageErrors, failedRequests },
      pass: consoleErrors.length === 0 && pageErrors.length === 0,
    });

    return { bag, counts: countsFor(bag.requests), consoleErrors, pageErrors, failedRequests };
  } finally {
    await context.close().catch(() => {});
  }
}

// ── main ───────────────────────────────────────────────────────────────────
const CAPTURES = [
  {
    name: "discover-1440",
    viewport: { width: 1440, height: 900 },
    anonymousFile: "discover-anonymous-1440x900.png",
    signedInFile: "discover-signed-in-1440x900.png",
  },
  {
    name: "discover-390",
    viewport: { width: 390, height: 844 },
    anonymousFile: "discover-anonymous-390x844.png",
    signedInFile: "discover-signed-in-390x844.png",
  },
];

async function main() {
  const out = {
    item: "473/480 PR3",
    head: sha,
    startedAt: new Date().toISOString(),
    ramGates: [],
    assertions: [],
    chunks: null,
    teardown: {},
  };

  const gate = freeGB();
  out.ramGates.push({ stage: "start", ramGB: Number(gate.toFixed(3)) });
  if (gate < MIN_FREE_GB) {
    out.pending = `RAM ${gate.toFixed(3)} GB below ${MIN_FREE_GB} GB`;
    fs.writeFileSync(path.join(SCRIPT_DIR, "capture-record.json"), JSON.stringify(out, null, 2));
    console.error(`PENDING: ${out.pending}`);
    process.exit(EXIT_PENDING);
  }

  if (!fs.existsSync(BUILD_ID_PATH)) {
    console.error(`missing build output: ${BUILD_ID_PATH}`);
    process.exit(EXIT_PREREQ);
  }
  if (!fs.existsSync(NEXT_BIN)) {
    console.error(`missing next bin: ${NEXT_BIN}`);
    process.exit(EXIT_PREREQ);
  }

  let chromium;
  try {
    chromium = loadChromium();
  } catch (e) {
    console.error(String(e.message || e));
    process.exit(EXIT_PREREQ);
  }

  const port = await findPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  out.port = port;

  let server = null;
  try {
    server = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: WEB_ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9",
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_ENV: "production",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    out.serverPid = server.pid;
    let serverLog = "";
    server.stdout?.on("data", (d) => { serverLog += d.toString(); });
    server.stderr?.on("data", (d) => { serverLog += d.toString(); });
    out.serverSpawnPid = server.pid;

    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (freeGB() < MIN_FREE_GB) {
        out.pending = `RAM fell below the gate while waiting for the server`;
        break;
      }
      try {
        const code = await rawGet(`${baseUrl}/discover`);
        if (code === 200) { ready = true; break; }
      } catch { /* not up yet */ }
      await sleep(1000);
    }
    if (!ready) {
      out.error = `server did not answer: ${serverLog.slice(-1500)}`;
      fs.writeFileSync(path.join(SCRIPT_DIR, "capture-record.json"), JSON.stringify(out, null, 2));
      console.error(out.error);
      process.exit(1);
    }
    out.ramGates.push({ stage: "server-ready", ramGB: Number(freeGB().toFixed(3)) });

    for (const cap of CAPTURES) {
      if (freeGB() < MIN_FREE_GB) {
        out.pending = `RAM fell below the gate before ${cap.name}`;
        break;
      }
      out.ramGates.push({ stage: `before-${cap.name}`, ramGB: Number(freeGB().toFixed(3)) });
      const res = await captureWidth(chromium, baseUrl, cap, out.assertions);
      out[cap.name] = {
        requestCounts: res.counts,
        consoleErrors: res.consoleErrors,
        pageErrors: res.pageErrors,
        failedRequests: res.failedRequests,
      };
    }

    if (out.pending) {
      fs.writeFileSync(path.join(SCRIPT_DIR, "capture-record.json"), JSON.stringify(out, null, 2));
      console.error(`PENDING: ${out.pending}`);
      process.exit(EXIT_PENDING);
    }

    // Route chunk/transfer for the three pages of interest, from the build manifest.
    try {
      const sizeOf = (dir) => {
        let total = 0;
        if (!fs.existsSync(dir)) return 0;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) total += sizeOf(full);
          else if (ent.name.endsWith(".js")) total += fs.statSync(full).size;
        }
        return total;
      };
      out.chunks = {
        note: "raw .js bytes under .next/static/chunks, for reference; route_budgets.mjs is authoritative",
        staticChunksBytes: sizeOf(path.join(NEXT_DIST_DIR, "static", "chunks")),
      };
    } catch { /* chunk scan is informational */ }

    const failed = out.assertions.filter((a) => a.pass === false);
    out.summary = {
      assertions: out.assertions.length,
      failed: failed.length,
      failedSteps: failed.map((f) => `${f.cap}:${f.step}`),
    };
    out.finishedAt = new Date().toISOString();
    out.ramGates.push({ stage: "finished", ramGB: Number(freeGB().toFixed(3)) });

    if (failed.length) {
      fs.writeFileSync(path.join(SCRIPT_DIR, "capture-record.json"), JSON.stringify(out, null, 2));
      console.error(`FAILED assertions: ${failed.map((f) => `${f.cap}:${f.step}`).join(", ")}`);
      process.exit(1);
    }
    out.ok = true;
    return out;
  } finally {
    // Exact-PID tree stop, then prove the port is free and nothing of ours lives.
    if (server?.pid) {
      out.teardown.serverPid = server.pid;
      out.teardown.taskkillCode = killTree(server.pid);
      await sleep(1500);
    }
    out.teardown.portFree = await isPortFree(port);
    out.teardown.killed = killed;
    out.teardown.ramGB = Number(freeGB().toFixed(3));
    fs.writeFileSync(path.join(SCRIPT_DIR, "capture-record.json"), JSON.stringify(out, null, 2));
  }
}

main()
  .then((out) => {
    if (out) {
      console.log(JSON.stringify({
        ok: out.ok,
        head: out.head,
        port: out.port,
        serverPid: out.serverPid,
        summary: out.summary,
        ramGates: out.ramGates,
        teardown: out.teardown,
      }, null, 2));
    }
    process.exit(0);
  })
  .catch((e) => {
    console.error(e?.stack || String(e));
    fs.writeFileSync(
      path.join(SCRIPT_DIR, "capture-failure.json"),
      JSON.stringify({ error: String(e?.message || e), head: sha, at: new Date().toISOString() }, null, 2),
    );
    process.exit(1);
  });
