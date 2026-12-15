import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const WEB_ROOT = "D:/orca/workspaces/my-tutor-os/charybdis/monolith/application/web";
const EVIDENCE_DIR = "D:/orca/workspaces/my-tutor-os/charybdis/docs/evidence/item480-pr1";
const SHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");
const OUT = path.join(EVIDENCE_DIR, "browser-evidence.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
const require = createRequire(path.join(WEB_ROOT, "package.json"));
const { chromium } = require("playwright");

const anonymous = {
  csrf_token: "seed-csrf",
  user: null,
  tenant: null,
  memberships: [],
  permissions: [],
};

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
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early:\n${state.output}`);
    try {
      if ((await rawGet(`${baseUrl}/signin`)) === 200) return;
    } catch {
      // startup race
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for server:\n${state.output}`);
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    return {
      tag: el.tagName,
      id: el.id || null,
      name: el.getAttribute("name"),
      type: el.getAttribute("type"),
      role: el.getAttribute("role"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
      href: el.getAttribute("href"),
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: cs.boxShadow === "none" ? "none" : "present",
    };
  });
}

async function tabUntil(page, predicate, max = 12) {
  const stops = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const active = await describeActive(page);
    stops.push(active);
    if (active && predicate(active)) return { reached: true, stops };
  }
  return { reached: false, stops };
}

function pageMetrics(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main#platform-main");
    const topNav = document.querySelector('[aria-label="Product navigation"]');
    return {
      title: document.title,
      mainCount: document.querySelectorAll("main").length,
      mainId: main?.id ?? null,
      mainTabIndex: main?.getAttribute("tabindex") ?? null,
      hasProductShell: document.querySelector(".mt-product") !== null,
      hasProductNav: topNav !== null,
      hasShellTopbar: document.querySelector("header[class*='min-h-[var(--layout-topbar-height)]']") !== null,
      h1: [...document.querySelectorAll("h1")].map((el) => (el.textContent || "").trim()).slice(0, 4),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function attachNetworkTracking(page, handler) {
  const sessionCalls = [];
  const contextCalls = [];
  const otherApiCalls = [];
  const chunkNames = [];
  const antdChunkRequests = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on("response", (response) => {
    const url = response.url();
    const match = url.match(/\/_next\/static\/chunks\/([^/?#]+\.js)/);
    if (match) {
      const name = match[1];
      chunkNames.push(name);
      if (/^(?:1549|7835)-/.test(name)) antdChunkRequests.push(name);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === "/api/v1/auth/session") {
      sessionCalls.push(Date.now());
      const answer = handler.session();
      await route.fulfill(answer);
      return;
    }
    if (pathname === "/api/v1/ui/context") {
      contextCalls.push(Date.now());
      const answer = handler.context();
      await route.fulfill(answer);
      return;
    }
    otherApiCalls.push({ method: route.request().method(), path: pathname });
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  return { sessionCalls, contextCalls, otherApiCalls, chunkNames, antdChunkRequests, consoleErrors, pageErrors };
}

const okSession = () => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(anonymous),
});
const unauthorizedContext = () => ({
  status: 401,
  contentType: "application/json",
  body: JSON.stringify({ code: "unauthenticated", message: "No session.", details: {}, request_id: "seed-ctx" }),
});
const outageSession = () => ({
  status: 500,
  contentType: "application/json",
  body: JSON.stringify({
    code: "service_unavailable",
    message: "The session service is unavailable.",
    details: {},
    request_id: "seed-outage",
  }),
});
const outageContext = () => ({
  status: 500,
  contentType: "application/json",
  body: JSON.stringify({
    code: "service_unavailable",
    message: "The UI context service is unavailable.",
    details: {},
    request_id: "seed-outage-ctx",
  }),
});

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const port = await findPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: WEB_ROOT,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: "1",
        MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const state = { exited: false, output: "" };
  child.stdout.on("data", (chunk) => {
    state.output = `${state.output}${String(chunk)}`.slice(-8000);
  });
  child.stderr.on("data", (chunk) => {
    state.output = `${state.output}${String(chunk)}`.slice(-8000);
  });
  child.once("exit", () => {
    state.exited = true;
  });

  let browser;
  try {
    await waitForServer(baseUrl, child, state);
    browser = await chromium.launch({ headless: true });
    const results = {
      serverPid: child.pid,
      port,
      seedMode: "All /api/v1/** requests fulfilled by Playwright route handlers; no backend contacted.",
      viewports: {
        desktop: { width: 1440, height: 900 },
        mobile: { width: 390, height: 844 },
      },
      publicPages: {},
      keyboardSelfTest: {},
      outageGate: {},
    };
    const publicPages = ["/signin", "/signup", "/verify-email", "/privacy", "/terms", "/licenses"];
    const viewportEntries = Object.entries(results.viewports);

    for (const [viewportName, viewport] of viewportEntries) {
      results.publicPages[viewportName] = {};
      for (const route of publicPages) {
        const context = await browser.newContext({ viewport, colorScheme: "light" });
        const page = await context.newPage();
        const net = await attachNetworkTracking(page, { session: okSession, context: unauthorizedContext });
        await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle", timeout: 30000 });
        await page.waitForSelector("main#platform-main");
        await page.waitForTimeout(150);
        const metrics = await pageMetrics(page);
        const shotName = `public-${route.replace(/^\//, "")}-${viewport.width}.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
        const sessionCallCount = net.sessionCalls.length;
        const result = {
          route,
          viewport,
          screenshot: `screenshots/${shotName}`,
          ...metrics,
          sessionCallCount,
          contextCallCount: net.contextCalls.length,
          otherApiCalls: net.otherApiCalls,
          chunkCount: net.chunkNames.length,
          antdChunkRequests: net.antdChunkRequests,
          consoleErrors: net.consoleErrors,
          pageErrors: net.pageErrors,
        };
        results.publicPages[viewportName][route] = result;
        await context.close();
      }
    }

    // Keyboard self-test on /signin at both viewports: Tab order, typing, Shift+Tab, focus indicator.
    results.keyboardSelfTest.signin = {};
    for (const [viewportName, viewport] of viewportEntries) {
      const context = await browser.newContext({ viewport, colorScheme: "light" });
      const page = await context.newPage();
      const net = await attachNetworkTracking(page, { session: okSession, context: unauthorizedContext });
      await page.goto(`${baseUrl}/signin`, { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForSelector("main#platform-main");
      const initialStops = [];
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press("Tab");
        initialStops.push(await describeActive(page));
      }
      await page.evaluate(() => document.body.focus());
      const emailTab = await tabUntil(page, (active) => active.name === "email");
      const emailFocused = await describeActive(page);
      await page.keyboard.type("ada@example.com");
      await page.keyboard.press("Tab");
      const passwordFocused = await describeActive(page);
      await page.keyboard.type("correct horse battery");
      await page.keyboard.press("Shift+Tab");
      const backToEmail = await describeActive(page);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const afterPasswordTab = await describeActive(page);
      const formValues = await page.evaluate(() => {
        const form = document.querySelector("form");
        const email = form?.querySelector('input[name="email"]');
        const password = form?.querySelector('input[name="password"]');
        return {
          email: email instanceof HTMLInputElement ? email.value : null,
          passwordLength: password instanceof HTMLInputElement ? password.value.length : null,
          passwordType: password instanceof HTMLInputElement ? password.type : null,
        };
      });
      const result = {
        viewport,
        initialTabStops: initialStops,
        emailReachedByTab: emailTab.reached,
        emailTabStops: emailTab.stops,
        emailFocused,
        emailValueAfterTyping: formValues.email,
        passwordFocusedAfterTab: passwordFocused,
        passwordLengthAfterTyping: formValues.passwordLength,
        passwordType: formValues.passwordType,
        shiftTabReturnedToEmail: backToEmail.name === "email",
        afterSecondTabFromPassword: afterPasswordTab,
        sessionCallCountBeforeSubmit: net.sessionCalls.length,
        pageErrors: net.pageErrors,
      };
      results.keyboardSelfTest.signin[viewportName] = result;
      await page.screenshot({ path: path.join(SHOTS_DIR, `keyboard-signin-filled-${viewport.width}.png`) });
      await context.close();
    }

    // Outage gate: every /auth/session read answers HTTP 500; measure card time, calls, keyboard retry.
    results.outageGate = {};
    for (const [viewportName, viewport] of viewportEntries) {
      const context = await browser.newContext({ viewport, colorScheme: "light" });
      const page = await context.newPage();
      const net = await attachNetworkTracking(page, { session: outageSession, context: outageContext });
      const startedAt = Date.now();
      await page.goto(`${baseUrl}/learn/today`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.getByText("Unable to connect").waitFor({ state: "visible", timeout: 10000 });
      const appearedAt = Date.now();
      const elapsedMs = appearedAt - startedAt;
      await page.waitForTimeout(100);
      const metrics = await pageMetrics(page);
      const retryButtonVisible = await page.getByRole("button", { name: "Retry connection" }).isVisible();
      const callsAtCard = net.sessionCalls.length;
      const contextCallsAtCard = net.contextCalls.length;
      const shotName = `outage-gate-${viewport.width}.png`;
      await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });

      await page.evaluate(() => document.body.focus());
      const tabToRetry = await tabUntil(page, (active) => active.text.includes("Retry connection"), 8);
      const retryFocused = await describeActive(page);
      const callsBeforeRetry = net.sessionCalls.length;
      if (tabToRetry.reached) {
        await page.keyboard.press("Enter");
        await page.waitForTimeout(400);
      }
      const callsAfterKeyboardRetry = net.sessionCalls.length;
      const result = {
        route: "/learn/today",
        viewport,
        screenshot: `screenshots/${shotName}`,
        elapsedFromNavigationToCardMs: elapsedMs,
        retryButtonVisible,
        sessionCallsAtCard: callsAtCard,
        contextCallsAtCard,
        sessionCallTimestampsMs: net.sessionCalls.map((ts) => ts - startedAt),
        ...metrics,
        tabToRetryReached: tabToRetry.reached,
        tabStopsToRetry: tabToRetry.stops,
        retryFocused,
        keyboardRetryTriggeredNewSessionCall: callsAfterKeyboardRetry > callsBeforeRetry,
        sessionCallsAfterKeyboardRetry: callsAfterKeyboardRetry,
        consoleErrors: net.consoleErrors,
        pageErrors: net.pageErrors,
      };
      results.outageGate[viewportName] = result;
      await context.close();
    }

    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ publicPages: results.publicPages, keyboardSelfTest: results.keyboardSelfTest, outageGate: results.outageGate }, null, 2));
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 5000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});

