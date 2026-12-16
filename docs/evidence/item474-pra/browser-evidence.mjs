import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const WEB_ROOT = "D:/temp/opencode/mtos-474-pra/monolith/application/web";
const EVIDENCE_DIR = "D:/temp/opencode/mtos-474-pra/docs/evidence/item474-pra";
const SHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");
const OUT = path.join(EVIDENCE_DIR, "browser-evidence.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
const require = createRequire(path.join(WEB_ROOT, "package.json"));
const { chromium } = require("playwright");

const SEED_SESSION = {
  user: { id: "u-seed", email: "seed@example.com", display_name: "Seed Learner", email_verified: true },
  tenant: { id: "t-seed", name: "Seed Tenant", kind: "tenant" },
  memberships: [{ tenant_id: "t-seed", name: "Seed Tenant", role: "learner" }],
  csrf_token: "seed-csrf",
  permissions: ["learner"],
};

const SEED_AUTH_STATUS = {
  enabled: true,
  authenticated: true,
  user_id: "u-seed",
  username: "seed",
  is_admin: false,
  preset: "standard",
};

const SEED_ENROLLMENTS = [
  {
    id: "e1", release_id: "r1", course_id: "c1", learner_id: "u-seed", status: "active",
    resume_lesson_id: "l2", completed_lesson_ids: ["l1"], progress_percent: 38,
    current_lesson_id: "l2", current_lesson_title: "State Management",
    module_title: "Frontend Engineering", percent: 38, last_activity_at: "2026-04-28T10:00:00Z",
    counts: { modules: 4, lessons: 12, assessments: 3 },
    course_title: "Fullstack Engineering", title: "Fullstack Engineering",
  },
];

const SEED_COURSES = [
  { id: "c1", title: "Fullstack Engineering", creator_display_name: "Ada", module_count: 4, enrolled: true, grant_source: "enrolled", release_id: "r1" },
  { id: "c2", title: "Data Science Basics", creator_display_name: "Grace", module_count: 2, enrolled: false, grant_source: "shared", release_id: "r2" },
];

function findPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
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

async function waitForServer(baseUrl, child, state) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early:\n${state.output}`);
    try {
      if ((await rawGet(`${baseUrl}/signin`)) === 200) return;
    } catch {
      // startup race
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for server:\n${state.output}`);
}

function json(status, body) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}

async function attachTracking(page, net) {
  page.on("request", (request) => {
    const url = request.url();
    if (url.includes("/api/")) {
      net.events.push({ kind: "request", at: Date.now(), method: request.method(), url });
    }
  });
  page.on("response", async (response) => {
    const url = response.url();
    const chunk = url.match(/\/_next\/static\/chunks\/(.+?\.js)(?:\?|$)/);
    if (chunk) net.chunks.push(chunk[1]);
    if (url.includes("/api/")) {
      net.events.push({ kind: "response", at: Date.now(), status: response.status(), url });
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error") net.consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => net.pageErrors.push(String(error)));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    try {
      if (path.endsWith("/auth/session")) return route.fulfill(json(200, SEED_SESSION));
      if (path.endsWith("/auth/status")) return route.fulfill(json(200, SEED_AUTH_STATUS));
      if (path.endsWith("/ui/context")) return route.fulfill(json(200, {}));
      if (path.endsWith("/ui/preferences")) {
        if (method === "GET") return route.fulfill(json(200, { preferences: null }));
        return route.fulfill(json(200, { preferences: {} }));
      }
      // Legacy settings service probe (no /v1): the product backend 404s it.
      if (path === "/api/settings") return route.fulfill(json(404, { detail: "Not Found" }));
      if (path.endsWith("/enrollments")) {
        return route.fulfill(json(200, { items: SEED_ENROLLMENTS, next_cursor: null }));
      }
      if (path.endsWith("/courses/accessible")) return route.fulfill(json(200, { items: SEED_COURSES, next_cursor: null }));
      if (path.endsWith("/courses")) return route.fulfill(json(200, { items: SEED_COURSES, next_cursor: null }));
      if (path.endsWith("/catalog/listings")) return route.fulfill(json(200, { items: [] }));
      if (path.endsWith("/learning-profile")) return route.fulfill(json(200, { revision: 1, availability: [], preferences: {} }));
      if (path.endsWith("/agent/status")) return route.fulfill(json(200, { available: false, reason: "seed", model: null }));
      if (path.endsWith("/system/status")) return route.fulfill(json(404, { detail: "Not Found" }));
      if (url.pathname.startsWith("/api/v1/")) return route.fulfill(json(200, { items: [], next_cursor: null }));
      return route.fulfill(json(404, { detail: "Not Found" }));
    } catch {
      return route.fulfill(json(404, { detail: "Not Found" }));
    }
  });
}

function summarizeEvents(events) {
  const calls = events.filter((e) => e.kind === "request");
  const count = (fragment) => calls.filter((c) => c.url.includes(fragment)).length;
  const first = (fragment, kind) => events.find((e) => e.kind === kind && e.url.includes(fragment)) ?? null;
  const settingsProbeStart = first("/api/settings", "request");
  const settingsProbeResponse = events.find(
    (e) => e.kind === "response" && new URL(e.url).pathname.replace(/\/$/, "") === "/api/settings",
  ) ?? null;
  const prefsStart = first("/ui/preferences", "request") ?? first("/ui%2Fpreferences", "request");
  return {
    totalApiRequests: calls.length,
    enrollmentsCalls: count("/enrollments"),
    enrollmentsSummaryCalls: calls.filter((c) => c.url.includes("/enrollments") && c.url.includes("summary=true")).length,
    attemptsCalls: count("/attempts"),
    buildCalls: count("/build"),
    releasesCalls: count("/releases/"),
    settingsProbeCalls: calls.filter((c) => new URL(c.url).pathname.replace(/\/$/, "") === "/api/settings").length,
    uiPreferencesCalls: count("/ui/preferences"),
    // Serial-RTT evidence: the account read starts before the legacy probe answers.
    settingsProbeStartAt: settingsProbeStart?.at ?? null,
    uiPreferencesStartAt: prefsStart?.at ?? null,
    settingsProbeResponseAt: settingsProbeResponse?.at ?? null,
    preferencesStartedBeforeProbeResponse:
      prefsStart && settingsProbeResponse ? prefsStart.at <= settingsProbeResponse.at : null,
    startDeltaMs:
      prefsStart && settingsProbeStart ? prefsStart.at - settingsProbeStart.at : null,
    calls: calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`),
  };
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    return {
      tag: el.tagName,
      role: el.getAttribute("role"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: cs.boxShadow === "none" ? "none" : "present",
    };
  });
}

async function pageMetrics(page) {
  return page.evaluate(() => ({
    title: document.title,
    h1: [...document.querySelectorAll("h1")].map((el) => (el.textContent || "").trim()).slice(0, 3),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    bodyTextSample: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 240),
  }));
}

async function capture(browser, baseUrl, viewportName, viewport, route, shotSuffix, setup) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const netState = { events: [], chunks: [], consoleErrors: [], pageErrors: [] };
  await attachTracking(page, netState);
  await page.goto(`${baseUrl}${route}`, { waitUntil: "domcontentloaded", timeout: 45000 });
  if (setup) await setup(page);
  await page.waitForTimeout(2500);
  const metrics = await pageMetrics(page);
  const shotName = `${shotSuffix}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
  const result = {
    route,
    viewport,
    screenshot: `screenshots/${shotName}`,
    ...metrics,
    network: summarizeEvents(netState.events),
    chunkRequests: [...new Set(netState.chunks)],
    consoleErrors: netState.consoleErrors.slice(0, 10),
    pageErrors: netState.pageErrors.slice(0, 10),
  };
  await context.close();
  return result;
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const port = await findPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: WEB_ROOT,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const state = { exited: false, output: "" };
  child.stdout.on("data", (chunk) => { state.output = `${state.output}${String(chunk)}`.slice(-8000); });
  child.stderr.on("data", (chunk) => { state.output = `${state.output}${String(chunk)}`.slice(-8000); });
  child.once("exit", () => { state.exited = true; });

  let browser;
  try {
    await waitForServer(baseUrl, child, state);
    browser = await chromium.launch({ headless: true });
    const results = {
      serverPid: child.pid,
      port,
      seedMode: "All /api/** requests fulfilled by Playwright route handlers with seed data; no backend contacted.",
      viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } },
      pages: {},
      keyboardSelfTest: {},
    };
    const entries = Object.entries(results.viewports);

    for (const [name, viewport] of entries) {
      results.pages[name] = {};
      results.pages[name]["/settings/general"] = await capture(browser, baseUrl, name, viewport, "/settings/general", "settings-general");
      results.pages[name]["/discover"] = await capture(browser, baseUrl, name, viewport, "/discover", "discover");
      results.pages[name]["/learn/courses"] = await capture(browser, baseUrl, name, viewport, "/learn/courses", "learn-courses");
    }

    // General settings deep capture: expand Advanced, show the code preview, screenshot it.
    for (const [name, viewport] of entries) {
      const context = await browser.newContext({ viewport, colorScheme: "light" });
      const page = await context.newPage();
      const netState = { events: [], chunks: [], consoleErrors: [], pageErrors: [] };
      await attachTracking(page, netState);
      await page.goto(`${baseUrl}/settings/general`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForTimeout(2500);
      let advancedExpanded = false;
      try {
        const toggle = page.getByText(/Code blocks, conversation starters/).first();
        if (await toggle.isVisible({ timeout: 3000 })) {
          await toggle.click();
          advancedExpanded = true;
          await page.waitForTimeout(1500);
        }
      } catch { /* recorded below */ }
      const previewVisible = await page.evaluate(() => {
        const text = document.body.innerText || "";
        return {
          hasSyntaxTheme: text.includes("Syntax theme"),
          hasPreview: text.includes("Preview"),
          hasFibonacci: text.includes("fibonacci"),
          hasOneDark: text.includes("One Dark"),
        };
      });
      const shotName = `settings-general-advanced-${viewport.width}.png`;
      await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
      // Scroll the preview into view for a second shot when present.
      let previewShot = null;
      try {
        const preview = page.getByText("Syntax theme").first();
        if (await preview.isVisible({ timeout: 2000 })) {
          await preview.scrollIntoViewIfNeeded();
          await page.waitForTimeout(600);
          previewShot = `screenshots/settings-general-preview-${viewport.width}.png`;
          await page.screenshot({ path: path.join(SHOTS_DIR, path.basename(previewShot)), fullPage: false });
        }
      } catch { /* recorded */ }
      results.pages[name]["/settings/general#advanced"] = {
        screenshot: `screenshots/${shotName}`,
        previewScreenshot: previewShot,
        advancedExpanded,
        previewVisible,
        network: summarizeEvents(netState.events),
        chunkRequests: [...new Set(netState.chunks)],
        consoleErrors: netState.consoleErrors.slice(0, 10),
        pageErrors: netState.pageErrors.slice(0, 10),
      };
      await context.close();
    }

    // Keyboard self-test on General: Tab to the Syntax theme control, check focus visibility.
    results.keyboardSelfTest.general = {};
    for (const [name, viewport] of entries) {
      const context = await browser.newContext({ viewport, colorScheme: "light" });
      const page = await context.newPage();
      const netState = { events: [], chunks: [], consoleErrors: [], pageErrors: [] };
      await attachTracking(page, netState);
      await page.goto(`${baseUrl}/settings/general`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForTimeout(2500);
      try {
        const toggle = page.getByText(/Code blocks, conversation starters/).first();
        if (await toggle.isVisible({ timeout: 3000 })) { await toggle.click(); await page.waitForTimeout(800); }
      } catch { /* ignore */ }
      const stops = [];
      let reachedSyntaxTheme = false;
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        const active = await describeActive(page);
        stops.push(active);
        const hay = `${active?.ariaLabel ?? ""} ${active?.text ?? ""}`;
        if (/syntax|one dark|theme/i.test(hay) || active?.role === "combobox") { reachedSyntaxTheme = true; break; }
      }
      const focused = await describeActive(page);
      await page.screenshot({ path: path.join(SHOTS_DIR, `keyboard-general-syntax-theme-${viewport.width}.png`) });
      // Activate the control by keyboard and record the outcome.
      let activation = null;
      try {
        await page.keyboard.press("Enter");
        await page.waitForTimeout(700);
        activation = await describeActive(page);
        await page.screenshot({ path: path.join(SHOTS_DIR, `keyboard-general-syntax-theme-open-${viewport.width}.png`) });
        await page.keyboard.press("Escape");
      } catch (error) {
        activation = { error: String(error) };
      }
      results.keyboardSelfTest.general[name] = {
        viewport,
        tabStopCount: stops.length,
        reachedSyntaxThemeControl: reachedSyntaxTheme,
        focused,
        afterEnter: activation,
        pageErrors: netState.pageErrors.slice(0, 10),
      };
      await context.close();
    }

    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(`BROWSER_EVIDENCE_OK pid=${child.pid} out=${OUT}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (!state.exited) child.kill();
  }
}

main().catch((error) => {
  console.error(`BROWSER_EVIDENCE_FAILED ${error.stack || error}`);
  process.exitCode = 1;
});
