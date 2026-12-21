// Headless nav-icon evidence for wave B4 (issue 583).
// Starts the production artifact with `next start`, fulfils every /api/** call
// from seeds, and checks the "My tutor" nav entry at 1440x900 and 390x844.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EVIDENCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(EVIDENCE_DIR, "../../../monolith/application/web");
const SHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");
const OUT = path.join(EVIDENCE_DIR, "browser-evidence.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
const require = createRequire(path.join(WEB_ROOT, "package.json"));
const { chromium } = require("playwright");

const ROUTE = "/learn/today";

const signedSession = {
  csrf_token: "seed-csrf",
  user: {
    id: "user-1",
    email: "learner@example.test",
    display_name: "Alex Carter",
    email_verified: true,
  },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-12-21T07:00:00Z",
  etag: "ctx-seed",
  ttl_seconds: 60,
  actor: {
    user_id: "user-1",
    display_name: "Alex Carter",
    email_verified: true,
    is_operator: false,
  },
  tenant: { id: "tenant-1", kind: "personal", name: "Personal", role: "owner" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", kind: "personal", role: "owner" }],
  capabilities: {
    learn: true,
    create: true,
    publish: true,
    discover: true,
    operate: false,
    agent: { available: true, reason: null, states: ["ready", "working", "needs_review", "failed"] },
    organization: { library: false, assignments: false, report: false, manage: false },
    catalog: { preview: true, review: "per_listing", report: true },
    commerce_available: false,
  },
  modes: [
    {
      key: "learn",
      label: "Learn",
      sections: [
        { key: "today", label: "My tutor", href: "/learn/today", population: "today" },
        { key: "courses", label: "My Courses", href: "/learn/courses", population: "my_enrollments" },
        { key: "paths", label: "My Paths", href: "/learn/paths", population: "my_enrollments" },
        { key: "progress", label: "Progress", href: "/learn/progress", population: "my_enrollments" },
      ],
    },
    {
      key: "discover",
      label: "Discover",
      sections: [{ key: "explore", label: "Explore", href: "/discover", population: "approved_listings" }],
    },
  ],
  labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
  unsupported: [
    { key: "commerce", reason: "not_implemented" },
    { key: "anonymous_preview", reason: "not_compiled" },
  ],
};

const streak = {
  current_days: 3,
  longest_days: 7,
  week: [{ date: "2026-12-21", active: true }],
};

const pageOf = (items) => ({ items, next_cursor: null });

function seedResponse(pathname) {
  if (pathname === "/api/settings") return { status: 404, body: { detail: "Not Found" } };
  if (pathname === "/api/v1/ui/bootstrap") {
    return { status: 200, body: { session: signedSession, context: uiContext } };
  }
  if (pathname === "/api/auth/status") {
    return {
      status: 200,
      body: {
        enabled: true,
        authenticated: true,
        user_id: "user-1",
        username: "learner@example.test",
        role: "owner",
        is_admin: false,
        preset: null,
        avatar: "",
        learning_policy: null,
      },
    };
  }
  if (pathname === "/api/v1/ui/preferences") return { status: 200, body: { preferences: null } };
  if (pathname === "/api/v1/me/today") {
    return {
      status: 200,
      body: {
        streak,
        plan: [],
        enrollments: pageOf([]),
        mastery: [],
        goals: pageOf([]),
        recommendations: [],
        courses: pageOf([]),
        profile: { revision: 1, availability: [], preferences: { time_zone: "UTC" } },
        ratings: { items: [] },
        releases: {},
      },
    };
  }
  if (pathname === "/api/v1/lesson-settings") {
    return { status: 200, body: { view: "tutor", lead: "kick_off_each_lesson" } };
  }
  if (pathname === "/api/v1/notifications/unread-count") return { status: 200, body: { count: 0 } };
  if (pathname === "/api/v1/notifications") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/onboarding") {
    return { status: 200, body: { state: "done", tutor_lead: "only_when_asked" } };
  }
  if (pathname === "/api/v1/memory/preferences") {
    return { status: 200, body: { personalization: true } };
  }
  if (pathname === "/api/v1/me/streak") return { status: 200, body: streak };
  if (pathname === "/api/v1/plans/today") return { status: 200, body: [] };
  if (pathname === "/api/v1/mastery/topics") return { status: 200, body: [] };
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/recommendations") return { status: 200, body: [] };
  if (pathname === "/api/v1/courses/accessible") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/enrollments") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/learning-profile") {
    return {
      status: 200,
      body: { revision: 1, availability: [], preferences: { time_zone: "UTC" } },
    };
  }
  if (pathname === "/api/v1/catalog/listings") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/plans") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/agent/status") {
    return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  }
  if (pathname === "/api/v1/agent/models") {
    return { status: 200, body: { options: [], default: null, default_source: "platform" } };
  }
  if (pathname === "/api/v1/agent/settings") {
    return { status: 200, body: { tutor_backend: null } };
  }
  if (pathname === "/api/v1/agent/home/conversations") {
    return { status: 200, body: { items: [] } };
  }
  return null;
}

function findPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

function rawGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(new Error("timeout")));
  });
}

async function waitForServer(baseUrl, state) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early:\n${state.output}`);
    try {
      if ((await rawGet(`${baseUrl}/signin`)) === 200) return;
    } catch {
      // startup race
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for server:\n${state.output}`);
}

function makeState() {
  return { requests: [], unseededCalls: [], consoleErrors: [], pageErrors: [] };
}

async function attachRoute(page, state) {
  page.on("console", message => {
    if (message.type() === "error") {
      state.consoleErrors.push({ text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", error => state.pageErrors.push({ text: String(error) }));
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const seeded = seedResponse(pathname);
    let status = 200;
    let body = {};
    if (pathname === "/api/v1/auth/session") {
      body = signedSession;
    } else if (pathname === "/api/v1/ui/context") {
      body = uiContext;
    } else if (seeded) {
      status = seeded.status;
      body = seeded.body;
    } else {
      state.unseededCalls.push({ method: request.method(), path: `${pathname}${url.search}` });
    }
    state.requests.push({ method: request.method(), path: pathname, search: url.search, status });
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

function metrics(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      tag: el.tagName,
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
      ariaLabel: el.getAttribute("aria-label"),
      href: el.getAttribute("href"),
      insideSectionNav: Boolean(el.closest('nav[aria-label="Section navigation"]')),
      focusVisible: el.matches(":focus-visible"),
      outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
    };
  });
}

async function runViewport(browser, viewport, viewportName, baseUrl) {
  const state = makeState();
  const context = await browser.newContext({ viewport, colorScheme: "light", timezoneId: "UTC" });
  const page = await context.newPage();
  await attachRoute(page, state);
  const failures = [];
  const response = await page.goto(`${baseUrl}${ROUTE}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(700);

  const nav = page.getByRole("navigation", { name: "Section navigation" });
  await nav.waitFor({ state: "visible", timeout: 15000 });
  const link = nav.getByRole("link", { name: "My tutor" });
  await link.waitFor({ state: "visible", timeout: 10000 });

  const icon = link.locator("svg");
  const iconClass = (await icon.getAttribute("class")) ?? "";
  const linkHref = await link.getAttribute("href");
  const ariaCurrent = await link.getAttribute("aria-current");
  const linkAriaLabel = await link.getAttribute("aria-label");
  const labelVisible = await link.locator("span").first().isVisible().catch(() => false);
  const surface = viewport.width >= 1024 ? "rail" : "row";
  const navBox = await nav.boundingBox();
  const linkBox = await link.boundingBox();

  if (!iconClass.includes("message-circle")) failures.push(`${viewportName} icon is not message-circle: ${iconClass}`);
  if (iconClass.includes("calendar")) failures.push(`${viewportName} icon still calendar: ${iconClass}`);
  if (linkHref !== "/learn/today") failures.push(`${viewportName} href ${linkHref}`);
  if (ariaCurrent !== "page") failures.push(`${viewportName} My tutor not current on ${ROUTE}: ${ariaCurrent}`);
  // The lg rail is icon-only when collapsed (the label lives in the tooltip and
  // aria-label); the sub-lg row always shows the label.
  if (surface === "rail" && linkAriaLabel !== "My tutor") {
    failures.push(`${viewportName} rail aria-label ${linkAriaLabel}`);
  }
  if (surface === "row" && !labelVisible) failures.push(`${viewportName} label not visible`);

  await nav.screenshot({ path: path.join(SHOTS_DIR, `nav-${viewport.width}.png`) });
  if (surface === "rail") {
    // The rail defaults to icon-only; expand it so the label beside the glyph is
    // in the evidence too, then collapse it again before the keyboard path.
    await nav.getByRole("button", { name: "Expand navigation" }).click();
    await page.waitForTimeout(200);
    await nav.screenshot({ path: path.join(SHOTS_DIR, `nav-expanded-${viewport.width}.png`) });
    await nav.getByRole("button", { name: "Collapse navigation" }).click();
    await page.waitForTimeout(200);
  }

  // Keyboard path: Tab from the document until the My tutor entry owns focus.
  // The TopNav brand link shares the /learn/today href, so the active element
  // must also sit inside the section navigation.
  await page.evaluate(() => document.body.focus());
  let tabStops = 0;
  let active = null;
  while (tabStops < 80) {
    await page.keyboard.press("Tab");
    tabStops += 1;
    active = await describeActive(page);
    if (active?.insideSectionNav && active?.href === "/learn/today") break;
  }
  if (!(active?.insideSectionNav && active?.href === "/learn/today")) {
    failures.push(`${viewportName} Tab never reached My tutor: ${JSON.stringify(active)}`);
  }
  if (!active?.focusVisible) failures.push(`${viewportName} focus not focus-visible: ${JSON.stringify(active)}`);
  if (!active?.outline || active.outline.startsWith("none") || active.outline.includes(" 0px ")) {
    failures.push(`${viewportName} no visible focus outline: ${JSON.stringify(active)}`);
  }
  await nav.screenshot({ path: path.join(SHOTS_DIR, `nav-focus-${viewport.width}.png`) });

  const pageMetrics = await metrics(page);
  if (pageMetrics.horizontalOverflow) failures.push(`${viewportName} horizontal overflow`);
  if (state.pageErrors.length) failures.push(`${viewportName} page errors: ${state.pageErrors.length}`);
  if (state.consoleErrors.length) failures.push(`${viewportName} console errors: ${state.consoleErrors.length}`);

  const result = {
    viewport,
    viewportName,
    route: ROUTE,
    status: response?.status() ?? 0,
    navScreenshot: `screenshots/nav-${viewport.width}.png`,
    focusScreenshot: `screenshots/nav-focus-${viewport.width}.png`,
    navBox,
    linkBox,
    myTutor: { href: linkHref, ariaCurrent, iconClass, labelVisible, surface, ariaLabel: linkAriaLabel },
    keyboard: { tabStops, active },
    metrics: pageMetrics,
    requests: state.requests.map(entry => `${entry.method} ${entry.path}${entry.search} -> ${entry.status}`),
    unseededCalls: state.unseededCalls,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    failures,
    ok: failures.length === 0,
  };
  await context.close();
  return result;
}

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
  child.stdout.on("data", chunk => {
    state.output = `${state.output}${String(chunk)}`.slice(-8000);
  });
  child.stderr.on("data", chunk => {
    state.output = `${state.output}${String(chunk)}`.slice(-8000);
  });
  child.once("exit", () => {
    state.exited = true;
  });

  let browser;
  try {
    await waitForServer(baseUrl, state);
    browser = await chromium.launch({ headless: true });
    const results = {
      serverPid: child.pid,
      port,
      headless: true,
      seedMode:
        "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or owner data contacted.",
      viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } },
      runs: {},
      failures: [],
    };
    for (const [viewportName, viewport] of Object.entries(results.viewports)) {
      const run = await runViewport(browser, viewport, viewportName, baseUrl);
      results.runs[viewportName] = run;
      if (!run.ok) results.failures.push(`${viewportName}: ${run.failures.join("; ")}`);
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify(
        {
          serverPid: results.serverPid,
          port: results.port,
          failures: results.failures,
          runs: Object.fromEntries(
            Object.entries(results.runs).map(([name, run]) => [
              name,
              {
                ok: run.ok,
                iconClass: run.myTutor.iconClass,
                ariaCurrent: run.myTutor.ariaCurrent,
                tabStops: run.keyboard.tabStops,
                focusVisible: run.keyboard.active?.focusVisible,
                outline: run.keyboard.active?.outline,
                horizontalOverflow: run.metrics.horizontalOverflow,
                consoleErrors: run.consoleErrors.length,
                pageErrors: run.pageErrors.length,
                unseededCalls: run.unseededCalls,
              },
            ]),
          ),
        },
        null,
        2,
      ),
    );
    if (results.failures.length > 0) process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    child.kill("SIGTERM");
    await new Promise(resolve => {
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

main().catch(error => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exitCode = 1;
});
