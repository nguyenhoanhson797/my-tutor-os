// Item 472 slice 2 browser evidence: lesson reads in one bootstrap + hover/focus prefetch.
// Runs against the production build artifact with a hidden `next start`, headless Chromium,
// and all /api/** requests fulfilled from seed fixtures in Playwright.
// No backend, database, Docker stack or owner data is contacted.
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
  as_of: "2026-11-06T09:30:00Z",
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
      ],
    },
    {
      key: "create",
      label: "Create",
      sections: [{ key: "studio", label: "Studio", href: "/create", population: "my_drafts" }],
    },
    {
      key: "discover",
      label: "Discover",
      sections: [
        { key: "explore", label: "Explore", href: "/discover", population: "approved_listings" },
      ],
    },
  ],
  labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
  unsupported: [
    { key: "commerce", reason: "not_implemented" },
    { key: "anonymous_preview", reason: "not_compiled" },
  ],
};

const enrollment = {
  id: "enrollment-1",
  release_id: "release-1",
  course_id: "course-1",
  learner_id: "user-1",
  status: "active",
  resume_lesson_id: "lesson-1",
  completed_lesson_ids: [],
  progress_percent: 40,
};

const release = {
  id: "release-1",
  course_id: "course-1",
  title: "Algebra Foundations",
  description: "A friendly start with variables, expressions and equations.",
  release_number: 1,
  content_hash: "seed-hash-1",
  published_at: "2026-12-01T00:00:00Z",
  modules: [
    {
      id: "module-1",
      title: "Getting started",
      position: 0,
      lessons: [
        {
          id: "lesson-1",
          title: "Welcome to algebra",
          position: 0,
          blocks: [
            { id: "block-h1", type: "heading", schemaVersion: 1, data: { text: "Welcome", level: 2 } },
            {
              id: "block-r1",
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "Two plus two is four." },
            },
            {
              id: "block-q1",
              type: "quiz.true_false",
              schemaVersion: 1,
              data: { prompt: "Is two plus two four?", answer: { value: true } },
            },
          ],
        },
        {
          id: "lesson-2",
          title: "Variables in practice",
          position: 1,
          blocks: [
            { id: "block-h2", type: "heading", schemaVersion: 1, data: { text: "Variables", level: 2 } },
            {
              id: "block-r2",
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "A variable holds a value." },
            },
          ],
        },
      ],
    },
  ],
};

function readerFor(lessonId) {
  const lesson = release.modules[0].lessons.find((item) => item.id === lessonId);
  return {
    enrollment_id: "enrollment-1",
    release_id: "release-1",
    lesson,
    asset_refs: [],
    progress: {
      completed_block_ids: [],
      resume_block_id: null,
      practice_state: {},
    },
    assessment_policy: { max_attempts: 3, feedback: "immediate" },
  };
}

const writtenNote = (blockId, text) => ({
  enrollment_id: "enrollment-1",
  block_id: blockId,
  text,
  reflection: "",
  bookmarked: false,
  updated_at: "2026-12-15T10:00:00Z",
});

function aggregateFor(lessonId) {
  return {
    enrollment,
    release,
    lesson: readerFor(lessonId),
    attempts: { items: [], next_cursor: null },
    notes: lessonId === "lesson-1" ? { "block-h1": writtenNote("block-h1", "Start here.") } : {},
    thread: { conversation_id: "thread-1", turns: [] },
    lesson_settings: { view: "lesson", lead: "only_when_asked" },
  };
}

const lessonSettings = { view: "lesson", lead: "only_when_asked" };

function seedResponse(pathname) {
  if (pathname === "/api/settings") return { status: 404, body: { detail: "Not Found" } };
  if (pathname === "/api/v1/ui/preferences") return { status: 200, body: { preferences: null } };
  if (pathname === "/api/v1/notifications/unread-count") return { status: 200, body: { count: 0 } };
  if (pathname === "/api/v1/notifications") {
    return { status: 200, body: { items: [], next_cursor: null } };
  }
  if (pathname === "/api/v1/onboarding") {
    return { status: 200, body: { state: "done", tutor_lead: "only_when_asked" } };
  }
  if (pathname === "/api/v1/memory/preferences") {
    return { status: 200, body: { personalization: true } };
  }
  if (pathname === "/api/v1/learning-profile") {
    return {
      status: 200,
      body: { revision: 1, availability: [], preferences: { time_zone: "UTC" } },
    };
  }
  if (pathname === "/api/v1/agent/status") {
    return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  }
  if (pathname === "/api/v1/lesson-settings") return { status: 200, body: lessonSettings };
  if (pathname === "/api/v1/enrollments/enrollment-1") return { status: 200, body: enrollment };
  if (pathname === "/api/v1/releases/release-1") return { status: 200, body: release };
  const lessonMatch = /^\/api\/v1\/enrollments\/enrollment-1\/lessons\/([^/]+)$/.exec(pathname);
  if (lessonMatch) return { status: 200, body: readerFor(lessonMatch[1]) };
  if (pathname === "/api/v1/enrollments/enrollment-1/attempts") {
    return { status: 200, body: { items: [], next_cursor: null } };
  }
  const noteMatch = /^\/api\/v1\/enrollments\/enrollment-1\/notes\/([^/]+)$/.exec(pathname);
  if (noteMatch) {
    const blockId = noteMatch[1];
    return {
      status: 200,
      body:
        blockId === "block-h1"
          ? writtenNote(blockId, "Start here.")
          : { ...writtenNote(blockId, ""), updated_at: null },
    };
  }
  if (pathname === "/api/v1/agent/lesson-threads/enrollment-1/lesson-1") {
    return { status: 200, body: { conversation_id: "thread-1", turns: [] } };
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

function pageMetrics(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main#platform-main");
    return {
      title: document.title,
      url: window.location.pathname,
      mainCount: document.querySelectorAll("main").length,
      mainId: main?.id ?? null,
      h1: [...document.querySelectorAll("h1")]
        .map((el) => (el.textContent || "").trim())
        .filter(Boolean)
        .slice(0, 5),
      bodyHasLessonTitle: (document.body.innerText || "").includes("Welcome to algebra"),
      bodyHasReading: (document.body.innerText || "").includes("Two plus two is four."),
      bodyHasQuiz: (document.body.innerText || "").includes("Is two plus two four?"),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

function countCalls(apiCalls, matcher) {
  return apiCalls.filter((call) => matcher(call.pathname)).length;
}

function summarizeCalls(apiCalls) {
  const byPath = new Map();
  for (const call of apiCalls) {
    const key = `${call.method} ${call.path}`;
    byPath.set(key, (byPath.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...byPath.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

const LEGACY_LESSON_READS = [
  "/api/v1/enrollments/enrollment-1",
  "/api/v1/releases/release-1",
  "/api/v1/enrollments/enrollment-1/lessons/lesson-1",
  "/api/v1/enrollments/enrollment-1/attempts",
  "/api/v1/enrollments/enrollment-1/notes/block-h1",
  "/api/v1/agent/lesson-threads/enrollment-1/lesson-1",
  "/api/v1/lesson-settings",
];

function countSummary(apiCalls) {
  const count = (pathname) => countCalls(apiCalls, (p) => p === pathname);
  const bootstrap = count("/api/v1/ui/bootstrap");
  const lessonBootstrap = count("/api/v1/enrollments/enrollment-1/lessons/lesson-1/bootstrap");
  const agentStatus = count("/api/v1/agent/status");
  const legacyReads = Object.fromEntries(
    LEGACY_LESSON_READS.map((endpoint) => [endpoint, count(endpoint)]),
  );
  return {
    shellBootstrapCallCount: bootstrap,
    lessonBootstrapCallCount: lessonBootstrap,
    agentStatusCallCount: agentStatus,
    // The lesson page's data reads before first content: the shell's opening read, the
    // lesson aggregate and the tutor's availability.
    lessonDataReadCount: bootstrap + lessonBootstrap + agentStatus,
    legacyLessonReads: legacyReads,
    legacyLessonReadTotal: Object.values(legacyReads).reduce((sum, value) => sum + value, 0),
  };
}

async function attachTracking(page, scenario, tracker) {
  const apiCalls = [];
  const unseededCalls = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push({ text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    apiCalls.push({
      method,
      pathname,
      path: `${pathname}${url.search}`,
      tMs: tracker.start ? Date.now() - tracker.start : null,
    });
    const fulfill = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (pathname === "/api/v1/ui/bootstrap") {
      return fulfill(200, { session: signedSession, context: uiContext });
    }
    if (pathname === "/api/v1/auth/session") return fulfill(200, signedSession);
    if (pathname === "/api/v1/ui/context") return fulfill(200, uiContext);
    const aggregateMatch =
      /^\/api\/v1\/enrollments\/enrollment-1\/lessons\/([^/]+)\/bootstrap$/.exec(pathname);
    if (aggregateMatch) {
      if (scenario.bootstrap === "missing") return fulfill(404, { detail: "Not Found" });
      return fulfill(200, aggregateFor(aggregateMatch[1]));
    }
    const seeded = seedResponse(pathname);
    if (!seeded) {
      unseededCalls.push({ method, path: `${pathname}${url.search}` });
      return fulfill(200, {});
    }
    return fulfill(seeded.status, seeded.body);
  });

  return { apiCalls, unseededCalls, consoleErrors, pageErrors };
}

function unexpectedConsoleErrors(errors, allowed404Paths = []) {
  return errors.filter((entry) => {
    if (!entry.url || !entry.text.includes("404")) return true;
    try {
      const pathname = new URL(entry.url).pathname;
      return pathname !== "/api/settings" && !allowed404Paths.includes(pathname);
    } catch {
      return !entry.url.includes("/api/settings");
    }
  });
}

function duplicateCalls(apiCalls) {
  const counts = new Map();
  for (const call of apiCalls) {
    const key = `${call.method} ${call.path}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, value]) => value > 1).map(([key, value]) => ({ key, value }));
}

async function openLesson(page, baseUrl, lessonId = "lesson-1") {
  await page.goto(`${baseUrl}/learn/courses/enrollment-1/lessons/${lessonId}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page
    .getByText("Two plus two is four.", { exact: false })
    .first()
    .waitFor({ timeout: 20000 });
}

async function runScenario(browser, viewport, viewportName, baseUrl, scenarioName, scenario) {
  const context = await browser.newContext({
    viewport,
    colorScheme: "light",
    ...(scenario.touch ? { hasTouch: true, isMobile: true } : {}),
  });
  const page = await context.newPage();
  const tracker = { start: 0 };
  const net = await attachTracking(page, scenario, tracker);
  tracker.start = Date.now();
  const response = await page.goto(`${baseUrl}/learn/courses/enrollment-1/lessons/lesson-1`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page
    .getByText("Two plus two is four.", { exact: false })
    .first()
    .waitFor({ timeout: 20000 });
  const contentMs = Date.now() - tracker.start;
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const metrics = await pageMetrics(page);
  const shotName = `${scenarioName}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
  const counts = countSummary(net.apiCalls);
  const allowedProbe404s = scenario.bootstrap === "missing" ? ["/api/v1/enrollments/enrollment-1/lessons/lesson-1/bootstrap"] : [];
  const unexpected = unexpectedConsoleErrors(net.consoleErrors, allowedProbe404s);
  const duplicates = duplicateCalls(net.apiCalls);
  const modern = scenario.bootstrap === "modern";
  const result = {
    scenario: scenarioName,
    route: "/learn/courses/enrollment-1/lessons/lesson-1",
    viewport,
    viewportName,
    screenshot: `screenshots/${shotName}`,
    status: response?.status() ?? 0,
    contentMs,
    ...metrics,
    ...counts,
    duplicates,
    allApiCalls: summarizeCalls(net.apiCalls),
    apiCalls: net.apiCalls,
    unseededCalls: net.unseededCalls,
    consoleErrors: net.consoleErrors,
    unexpectedConsoleErrors: unexpected,
    pageErrors: net.pageErrors,
  };
  result.ok =
    result.status === 200 &&
    // The lesson page nests its own landmark inside the shell's (pre-existing layout:
    // both the product shell and the player render a <main>), so the count is recorded
    // rather than asserted; the shell's main must be there.
    result.mainCount >= 1 &&
    result.mainId === "platform-main" &&
    result.bodyHasLessonTitle &&
    result.bodyHasReading &&
    result.bodyHasQuiz &&
    !result.horizontalOverflow &&
    result.shellBootstrapCallCount === 1 &&
    result.agentStatusCallCount === 1 &&
    result.unseededCalls.length === 0 &&
    result.pageErrors.length === 0 &&
    unexpected.length === 0 &&
    duplicates.length === 0 &&
    (modern
      ? result.lessonBootstrapCallCount === 1 &&
        result.lessonDataReadCount === 3 &&
        result.legacyLessonReadTotal === 0
      : result.lessonBootstrapCallCount === 1 && result.legacyLessonReadTotal >= 5);
  if (!result.ok) result.failureReasons = buildFailureReasons(result, modern);
  await context.close();
  return result;
}

function buildFailureReasons(result, modern) {
  const reasons = [];
  if (result.status !== 200) reasons.push(`status=${result.status}`);
  if (result.mainCount < 1) reasons.push(`mainCount=${result.mainCount}`);
  if (result.mainId !== "platform-main") reasons.push(`mainId=${result.mainId}`);
  if (!result.bodyHasLessonTitle) reasons.push("lesson title not rendered");
  if (!result.bodyHasReading) reasons.push("reading block not rendered");
  if (!result.bodyHasQuiz) reasons.push("quiz block not rendered");
  if (result.horizontalOverflow) reasons.push("horizontal overflow");
  if (result.shellBootstrapCallCount !== 1) reasons.push("shell bootstrap calls != 1");
  if (result.agentStatusCallCount !== 1) reasons.push("agent status calls != 1");
  if (result.unseededCalls.length) reasons.push(`unseeded=${result.unseededCalls.length}`);
  if (result.pageErrors.length) reasons.push(`pageErrors=${result.pageErrors.length}`);
  if (result.unexpectedConsoleErrors.length) reasons.push("unexpected console errors");
  if (result.duplicates.length) reasons.push(`duplicates=${JSON.stringify(result.duplicates)}`);
  if (modern) {
    if (result.lessonBootstrapCallCount !== 1) reasons.push("lesson bootstrap calls != 1");
    if (result.lessonDataReadCount !== 3) reasons.push(`lesson data reads=${result.lessonDataReadCount}`);
    if (result.legacyLessonReadTotal !== 0) reasons.push("legacy lesson reads fired");
  } else {
    if (result.lessonBootstrapCallCount !== 1) reasons.push("aggregate probe calls != 1");
    if (result.legacyLessonReadTotal < 5) reasons.push("fallback reads missing");
  }
  return reasons;
}

function bootstrapCallsFor(net, lessonId) {
  const pathname = `/api/v1/enrollments/enrollment-1/lessons/${lessonId}/bootstrap`;
  return net.apiCalls.filter((call) => call.pathname === pathname);
}

async function runPrefetchCheck(browser, viewport, viewportName, baseUrl, { touch = false } = {}) {
  const context = await browser.newContext({
    viewport,
    colorScheme: "light",
    ...(touch ? { hasTouch: true, isMobile: true } : {}),
  });
  const page = await context.newPage();
  const tracker = { start: 0 };
  const net = await attachTracking(page, { bootstrap: "modern" }, tracker);
  tracker.start = Date.now();
  await openLesson(page, baseUrl, "lesson-1");
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(400);

  const before = net.apiCalls.length;
  const hoverCapable = await page.evaluate(
    () =>
      window.matchMedia("(hover: hover)").matches && window.matchMedia("(pointer: fine)").matches,
  );

  // Reveal the outline if this width keeps it in a drawer: the Read face shows it from lg,
  // and below that it opens from the header's More actions menu.
  const lessonRow = () => page.getByRole("link", { name: /Variables in practice/ }).first();
  let row = lessonRow();
  if ((await row.count()) === 0) {
    const more = page.getByRole("button", { name: /More actions/ }).first();
    if ((await more.count()) > 0) {
      await more.click();
      await page.waitForTimeout(150);
      const item = page.getByRole("menuitem", { name: /Show lesson outline/ }).first();
      if ((await item.count()) > 0) {
        await item.click();
        await page.waitForTimeout(150);
      }
    }
    row = lessonRow();
  }
  const rowFound = (await row.count()) > 0;
  let hoverCalls = 0;
  let repeatHoverCalls = 0;
  if (rowFound) {
    await row.hover();
    await page.waitForTimeout(400);
    hoverCalls = bootstrapCallsFor(net, "lesson-2").length;
    await row.hover();
    await page.waitForTimeout(400);
    repeatHoverCalls = bootstrapCallsFor(net, "lesson-2").length;
  }

  // Keyboard: focus the same row (focus warms at once), then Enter opens the lesson.
  let focusCalls = 0;
  let afterOpenCalls = 0;
  let keyboardOpened = false;
  let focusShot = null;
  if (rowFound) {
    await row.focus();
    await page.waitForTimeout(250);
    focusCalls = bootstrapCallsFor(net, "lesson-2").length;
    const focusVisible = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      const cs = window.getComputedStyle(el);
      return {
        tag: el.tagName,
        text: (el.textContent || "").trim().slice(0, 60),
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        boxShadow: cs.boxShadow === "none" ? "none" : "present",
      };
    });
    focusShot = `prefetch-focus-${viewport.width}.png`;
    await page.screenshot({ path: path.join(SHOTS_DIR, focusShot), fullPage: false });
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/lessons\/lesson-2/, { timeout: 15000 }).catch(() => undefined);
    await page
      .getByText("A variable holds a value.", { exact: false })
      .first()
      .waitFor({ timeout: 20000 })
      .catch(() => undefined);
    keyboardOpened = page.url().includes("/lessons/lesson-2");
    afterOpenCalls = bootstrapCallsFor(net, "lesson-2").length;
    await page.screenshot({
      path: path.join(SHOTS_DIR, `prefetch-opened-${viewport.width}.png`),
      fullPage: false,
    });
  }

  const result = {
    viewport,
    viewportName,
    touch,
    hoverCapable,
    rowFound,
    hoverCalls,
    repeatHoverCalls,
    focusCalls,
    keyboardOpened,
    afterOpenBootstrapCalls: afterOpenCalls,
    newApiCalls: net.apiCalls.slice(before),
    unseededCalls: net.unseededCalls,
    pageErrors: net.pageErrors,
    unexpectedConsoleErrors: unexpectedConsoleErrors(net.consoleErrors),
  };
  result.ok =
    rowFound &&
    net.unseededCalls.length === 0 &&
    net.pageErrors.length === 0 &&
    unexpectedConsoleErrors(net.consoleErrors).length === 0 &&
    (touch
      ? hoverCalls === 0 && focusCalls === 0
      : hoverCalls === 1 &&
        repeatHoverCalls === 1 &&
        focusCalls === 1 &&
        keyboardOpened &&
        afterOpenCalls === 1);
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
      seedMode:
        "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or real owner data contacted.",
      viewports: {
        desktop: { width: 1440, height: 900 },
        mobile: { width: 390, height: 844 },
      },
      scenarios: {
        modern: { bootstrap: "modern" },
        "aggregate-fallback": { bootstrap: "missing" },
      },
      results: {},
      prefetch: {},
      failures: [],
    };
    for (const [viewportName, viewport] of Object.entries(results.viewports)) {
      results.results[viewportName] = {};
      for (const [scenarioName, scenario] of Object.entries(results.scenarios)) {
        const value = await runScenario(
          browser,
          viewport,
          viewportName,
          baseUrl,
          scenarioName,
          scenario,
        );
        results.results[viewportName][scenarioName] = value;
        if (!value.ok) results.failures.push(`${viewportName} ${scenarioName}`);
      }
      results.prefetch[viewportName] = await runPrefetchCheck(
        browser,
        viewport,
        viewportName,
        baseUrl,
        { touch: viewportName === "mobile" },
      );
      if (!results.prefetch[viewportName].ok) results.failures.push(`prefetch ${viewportName}`);
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    const compact = {};
    for (const [viewportName, scenarios] of Object.entries(results.results)) {
      compact[viewportName] = {};
      for (const [scenarioName, value] of Object.entries(scenarios)) {
        compact[viewportName][scenarioName] = {
          ok: value.ok,
          status: value.status,
          shellBootstrapCallCount: value.shellBootstrapCallCount,
          lessonBootstrapCallCount: value.lessonBootstrapCallCount,
          agentStatusCallCount: value.agentStatusCallCount,
          lessonDataReadCount: value.lessonDataReadCount,
          legacyLessonReadTotal: value.legacyLessonReadTotal,
          duplicates: value.duplicates,
          failureReasons: value.failureReasons,
        };
      }
    }
    const prefetchCompact = {};
    for (const [viewportName, value] of Object.entries(results.prefetch)) {
      prefetchCompact[viewportName] = {
        ok: value.ok,
        touch: value.touch,
        hoverCapable: value.hoverCapable,
        rowFound: value.rowFound,
        hoverCalls: value.hoverCalls,
        repeatHoverCalls: value.repeatHoverCalls,
        focusCalls: value.focusCalls,
        keyboardOpened: value.keyboardOpened,
        afterOpenBootstrapCalls: value.afterOpenBootstrapCalls,
      };
    }
    console.log(
      JSON.stringify(
        {
          serverPid: results.serverPid,
          port: results.port,
          failures: results.failures,
          results: compact,
          prefetch: prefetchCompact,
        },
        null,
        2,
      ),
    );
    if (results.failures.length > 0) process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    child.kill("SIGTERM");
    fs.writeFileSync(
      path.join(EVIDENCE_DIR, "browser-evidence-run.txt"),
      `serverPid=${child.pid} port=${port}\n${state.output}\n`,
    );
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
