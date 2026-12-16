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

const anonymousSession = {
  csrf_token: "seed-anonymous-csrf",
  user: null,
  tenant: null,
  memberships: [],
  permissions: [],
};

function sectionsFor(kind, orgManage) {
  const learn = [
    { key: "today", label: "My tutor", href: "/learn/today", population: "today" },
    { key: "courses", label: "My Courses", href: "/learn/courses", population: "my_enrollments" },
    { key: "paths", label: "My Paths", href: "/learn/paths", population: "my_enrollments" },
    { key: "progress", label: "Progress", href: "/learn/progress", population: "my_enrollments" },
  ];
  if (orgManage) {
    learn.push({
      key: "organization",
      label: "Organization",
      href: "/organizations",
      population: "organization",
    });
  }
  if (kind === "learn") return learn;
  if (kind === "create") {
    return [
      { key: "studio", label: "Studio", href: "/create", population: "my_drafts" },
      { key: "paths", label: "Path Builder", href: "/create/paths", population: "my_authored_paths" },
    ];
  }
  if (kind === "discover") {
    return [{ key: "explore", label: "Explore", href: "/discover", population: "approved_listings" }];
  }
  return [{ key: "queue", label: "Queue", href: "/operator", population: "moderation_queue" }];
}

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
    { key: "learn", label: "Learn", sections: sectionsFor("learn", false) },
    { key: "create", label: "Create", sections: sectionsFor("create", false) },
    { key: "discover", label: "Discover", sections: sectionsFor("discover", false) },
  ],
  labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
  unsupported: [
    { key: "commerce", reason: "not_implemented" },
    { key: "anonymous_preview", reason: "not_compiled" },
  ],
};

const listing = {
  id: "listing-1",
  kind: "course",
  title: "Algebra Foundations",
  description: "A friendly start with variables, expressions and equations.",
  category: "math",
  language: "en",
  topic: "Math",
  level: "beginner",
  duration_minutes: 45,
  cover_url: null,
  rating_avg: 4.8,
  rating_count: 24,
  price: "free",
  module_count: 1,
  lesson_count: 2,
  assessment_count: 1,
  creator: { id: "user-1", display_name: "Alex Carter", avatar_url: null },
  state: "approved",
  commerce_available: false,
  release_id: "release-1",
};

const listing2 = {
  ...listing,
  id: "listing-2",
  title: "Study Skills",
  description: "Build a calm weekly study habit.",
  topic: "Habits",
  rating_avg: 4.5,
  rating_count: 11,
  duration_minutes: 30,
  release_id: "release-2",
};

const courseDraft = {
  id: "course-1",
  tenant_id: "tenant-1",
  title: "Algebra Foundations",
  description: "A friendly start with variables, expressions and equations.",
  revision: 1,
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
            {
              id: "block-1",
              type: "heading",
              schemaVersion: 1,
              data: { text: "Welcome to algebra", level: 2 },
            },
            {
              id: "block-2",
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "Let's explore variables and expressions step by step." },
            },
          ],
        },
        {
          id: "lesson-2",
          title: "Variables in practice",
          position: 1,
          blocks: [
            {
              id: "block-3",
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "Try writing a simple expression for each situation." },
            },
          ],
        },
      ],
    },
  ],
  objectives: ["Understand variables"],
  prerequisites: [],
  topic: "Math",
  level: "beginner",
  language: "en",
  visibility: "private",
};

const release1 = {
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
        { id: "lesson-1", title: "Welcome to algebra", position: 0, blocks: [] },
        { id: "lesson-2", title: "Variables in practice", position: 1, blocks: [] },
      ],
    },
  ],
};

const enrollment1 = {
  id: "enrollment-1",
  release_id: "release-1",
  course_id: "course-1",
  learner_id: "user-1",
  status: "active",
  resume_lesson_id: "lesson-1",
  completed_lesson_ids: [],
  progress_percent: 40,
  current_lesson_id: "lesson-1",
  current_lesson_title: "Welcome to algebra",
  module_title: "Getting started",
  percent: 40,
  last_activity_at: "2026-12-15T10:00:00Z",
  counts: { modules: 1, lessons: 2, assessments: 1 },
};

const goal1 = {
  id: "goal-1",
  title: "Finish Algebra Foundations",
  enrollment_id: "enrollment-1",
  target_date: "2026-12-30",
  priority: 1,
  revision: 1,
  status: "active",
  progress: { done: 1, total: 4 },
};

const plan1 = {
  id: "plan-1",
  goal_id: "goal-1",
  revision: 1,
  state: "proposed",
  schedule: {
    items: [
      {
        lesson_id: "lesson-2",
        title: "Variables in practice",
        date: "2026-12-18",
        minutes: 30,
        kind: "lesson",
        status: "scheduled",
        rationale: "Builds on your goal with a short next step.",
      },
    ],
    assumptions: ["30 minutes on weekdays"],
    unscheduled: [],
    rationale: "A steady start that fits your weekly goal.",
    personalization: true,
    availability: [{ date: "2026-12-18", minutes: 30 }],
  },
  created_at: "2026-12-16T09:00:00Z",
};

const streak = {
  current_days: 3,
  longest_days: 7,
  week: [
    { date: "2026-12-14", active: true },
    { date: "2026-12-15", active: true },
    { date: "2026-12-16", active: true },
    { date: "2026-12-17", active: false },
    { date: "2026-12-18", active: false },
    { date: "2026-12-19", active: false },
    { date: "2026-12-20", active: false },
  ],
};

const pageOf = (items) => ({ items, next_cursor: null });

function seedResponse(pathname, searchParams) {
  if (pathname === "/api/settings") {
    return { status: 404, body: { detail: "Not Found" } };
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
  if (pathname === "/api/v1/ui/preferences") {
    return { status: 200, body: { preferences: null } };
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
  if (pathname === "/api/v1/mastery/topics") {
    return {
      status: 200,
      body: [
        { topic: "Algebra", level: "strong", score: 0.91 },
        { topic: "Geometry", level: "developing", score: 0.55 },
      ],
    };
  }
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([goal1]) };
  if (pathname === "/api/v1/recommendations") {
    return {
      status: 200,
      body: [{ kind: "lesson", ref: "lesson-2", reason: "Practise variables next." }],
    };
  }
  if (pathname === "/api/v1/courses/accessible") {
    return {
      status: 200,
      body: pageOf([
        {
          id: "course-1",
          title: "Algebra Foundations",
          creator_display_name: "Alex Carter",
          module_count: 1,
          enrolled: true,
          grant_source: "enrolled",
          release_id: "release-1",
        },
      ]),
    };
  }
  if (pathname === "/api/v1/enrollments") return { status: 200, body: pageOf([enrollment1]) };
  if (pathname === "/api/v1/learning-profile") {
    return {
      status: 200,
      body: {
        revision: 1,
        availability: [{ date: "2026-12-16", minutes: 30 }],
        preferences: { time_zone: "UTC" },
      },
    };
  }
  if (pathname === "/api/v1/releases/release-1") return { status: 200, body: release1 };
  if (pathname === "/api/v1/courses/course-1") return { status: 200, body: courseDraft };
  if (pathname === "/api/v1/courses") return { status: 200, body: pageOf([courseDraft]) };
  if (pathname === "/api/v1/courses/course-1/releases") {
    return {
      status: 200,
      body: pageOf([
        {
          id: "release-1",
          course_id: "course-1",
          release_number: 1,
          content_hash: "seed-hash-1",
          published_at: "2026-12-01T00:00:00Z",
          title: "Algebra Foundations",
        },
      ]),
    };
  }
  if (pathname === "/api/v1/catalog/my-listings") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/assets") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/agent/courses/course-1/build") {
    return { status: 200, body: { build: null } };
  }
  if (pathname === "/api/v1/agent/status") {
    return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  }
  if (pathname === "/api/v1/agent/models") {
    return { status: 200, body: { options: [], default: null, default_source: "platform" } };
  }
  if (pathname === "/api/v1/agent/settings") {
    return { status: 200, body: { tutor_backend: null } };
  }
  if (pathname === "/api/v1/agent/home/conversations") return { status: 200, body: { items: [] } };
  if (pathname === "/api/v1/plans") return { status: 200, body: pageOf([plan1]) };
  if (pathname === "/api/v1/catalog/listings") {
    return { status: 200, body: pageOf([listing, listing2]) };
  }
  if (pathname === "/api/v1/catalog/featured") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/collections") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/paths/following") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/newest") return { status: 200, body: pageOf([listing, listing2]) };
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

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return fs.statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

function scanAntdChunks() {
  const chunksDir = path.join(WEB_ROOT, ".next", "static", "chunks");
  const names = new Set();
  const evidence = {};
  for (const file of filesUnder(chunksDir)) {
    if (!file.endsWith(".js")) continue;
    const content = fs.readFileSync(file, "utf8");
    if (/ant-design|@ant-design|cssinjs|@rc-component|rc-field-form|rc-picker|rc-virtual-list/.test(content)) {
      const name = path.basename(file);
      names.add(name);
      evidence[name] = { bytes: fs.statSync(file).size };
    }
  }
  return { names, evidence };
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
      ariaExpanded: el.getAttribute("aria-expanded"),
      ariaHaspopup: el.getAttribute("aria-haspopup"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 90),
      href: el.getAttribute("href"),
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: cs.boxShadow === "none" ? "none" : "present",
    };
  });
}

function pageMetrics(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main#platform-main");
    const topNav = document.querySelector('[aria-label="Product navigation"]');
    return {
      title: document.title,
      url: window.location.pathname,
      mainCount: document.querySelectorAll("main").length,
      mainId: main?.id ?? null,
      mainTabIndex: main?.getAttribute("tabindex") ?? null,
      hasProductShell: document.querySelector(".mt-product") !== null,
      hasProductNav: topNav !== null,
      hasSectionNav: document.querySelector('[aria-label="Section navigation"]') !== null,
      hasStudioBar: document.querySelector('nav[aria-label="Breadcrumb"]') !== null,
      hasShellTopbar:
        document.querySelector("header[class*='min-h-[var(--layout-topbar-height)]']") !== null,
      h1: [...document.querySelectorAll("h1")]
        .map((el) => (el.textContent || "").trim())
        .filter(Boolean)
        .slice(0, 5),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function attachNetworkTracking(page, handler, antdChunkNames) {
  const sessionCalls = [];
  const contextCalls = [];
  const otherApiCalls = [];
  const unseededCalls = [];
  const chunkNames = [];
  const antdChunkRequests = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on("response", (response) => {
    const match = response.url().match(/\/_next\/static\/chunks\/([^/?#]+\.js)/);
    if (!match) return;
    const name = match[1];
    chunkNames.push(name);
    if (antdChunkNames.has(name)) antdChunkRequests.push(name);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push({
        text: message.text(),
        url: message.location()?.url ?? null,
      });
    }
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    if (pathname === "/api/v1/auth/session") {
      sessionCalls.push(Date.now());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(handler.session()),
      });
      return;
    }
    if (pathname === "/api/v1/ui/context") {
      contextCalls.push(Date.now());
      const answer = handler.context();
      await route.fulfill({
        status: answer.status,
        contentType: "application/json",
        body: JSON.stringify(answer.body),
      });
      return;
    }
    otherApiCalls.push({ method, path: `${pathname}${url.search}` });
    const seeded = seedResponse(pathname, url.searchParams);
    if (!seeded) unseededCalls.push({ method, path: `${pathname}${url.search}` });
    const answer = seeded ?? { status: 200, body: {} };
    await route.fulfill({
      status: answer.status,
      contentType: "application/json",
      body: JSON.stringify(answer.body),
    });
  });

  return {
    sessionCalls,
    contextCalls,
    otherApiCalls,
    unseededCalls,
    chunkNames,
    antdChunkRequests,
    consoleErrors,
    pageErrors,
  };
}

function unexpectedConsoleErrors(errors) {
  return errors.filter((entry) => {
    if (!entry.url || !entry.text.includes("404")) return true;
    try {
      return new URL(entry.url).pathname !== "/api/settings";
    } catch {
      return !entry.url.includes("/api/settings");
    }
  });
}

async function openSignedInPage(browser, viewport, baseUrl, route, antdChunkNames, options = {}) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const net = await attachNetworkTracking(
    page,
    {
      session: () => signedSession,
      context: () => ({ status: 200, body: uiContext }),
    },
    antdChunkNames,
  );
  const response = await page.goto(`${baseUrl}${route}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  if (options.readySelector) {
    await page.waitForSelector(options.readySelector, { timeout: 15000 }).catch(() => undefined);
  }
  await page.waitForTimeout(options.wait ?? 500);
  return { context, page, net, status: response?.status() ?? 0 };
}

async function runAccountKeyboardTest(browser, viewport, baseUrl, antdChunkNames, viewportName) {
  const { context, page, net } = await openSignedInPage(
    browser,
    viewport,
    baseUrl,
    "/learn/today",
    antdChunkNames,
    { readySelector: 'button[aria-label="Account"]' },
  );
  const trigger = page.getByRole("button", { name: "Account" });
  await trigger.focus();
  const beforeOpen = await describeActive(page);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(80);
  const menuVisibleAfterArrowDown = await page.locator('ul[role="menu"]').first().isVisible();
  const firstFocus = await describeActive(page);
  await page.keyboard.press("ArrowDown");
  const secondFocus = await describeActive(page);
  await page.keyboard.press("End");
  const lastFocus = await describeActive(page);
  await page.keyboard.press("Home");
  const homeFocus = await describeActive(page);
  await page.keyboard.press("s");
  const typeaheadFocus = await describeActive(page);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  const languageFocus = await describeActive(page);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(80);
  const submenuVisible = await page.locator('ul[role="menu"] ul[role="menu"]').first().isVisible();
  const submenuFocus = await describeActive(page);
  await page.screenshot({
    path: path.join(SHOTS_DIR, `keyboard-account-menu-${viewport.width}.png`),
    fullPage: false,
  });
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(80);
  const backToTrigger = await describeActive(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const menuVisibleAfterEscape = await page.locator('ul[role="menu"]').first().isVisible().catch(() => false);
  const afterEscape = await describeActive(page);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  const reopenedWithEnter = await page.locator('ul[role="menu"]').first().isVisible();
  const triggerExpanded = await trigger.getAttribute("aria-expanded");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const closedAgain = !(await page.locator('ul[role="menu"]').first().isVisible().catch(() => false));
  const result = {
    viewport,
    beforeOpen,
    menuVisibleAfterArrowDown,
    firstFocus,
    secondFocus,
    lastFocus,
    homeFocus,
    typeaheadFocus,
    languageFocus,
    submenuVisible,
    submenuFocus,
    backToTrigger,
    menuVisibleAfterEscape,
    afterEscape,
    reopenedWithEnter,
    triggerExpanded,
    closedAgain,
    sessionCallCount: net.sessionCalls.length,
    contextCallCount: net.contextCalls.length,
    antdChunkRequests: net.antdChunkRequests,
    pageErrors: net.pageErrors,
    unexpectedConsoleErrors: unexpectedConsoleErrors(net.consoleErrors),
  };
  result.ok =
    result.menuVisibleAfterArrowDown &&
    result.firstFocus?.text?.includes("Notifications") === true &&
    result.secondFocus?.text?.includes("Settings") === true &&
    result.lastFocus?.text?.includes("Sign out") === true &&
    result.homeFocus?.text?.includes("Notifications") === true &&
    result.typeaheadFocus?.text?.includes("Settings") === true &&
    result.languageFocus?.text?.includes("Language") === true &&
    result.submenuVisible &&
    result.submenuFocus?.role === "menuitem" &&
    result.backToTrigger?.text?.includes("Language") === true &&
    !result.menuVisibleAfterEscape &&
    result.afterEscape?.tag === "BUTTON" &&
    result.afterEscape?.ariaLabel === "Account" &&
    result.reopenedWithEnter &&
    result.triggerExpanded === "true" &&
    result.closedAgain &&
    result.antdChunkRequests.length === 0 &&
    result.pageErrors.length === 0 &&
    result.unexpectedConsoleErrors.length === 0;
  await context.close();
  return result;
}

async function runStudioKeyboardTest(browser, viewport, baseUrl, antdChunkNames) {
  const { context, page, net } = await openSignedInPage(
    browser,
    viewport,
    baseUrl,
    "/create/courses/course-1/builder",
    antdChunkNames,
    { readySelector: 'button[aria-label="More actions"]', wait: 700 },
  );
  const trigger = page.getByRole("button", { name: "More actions" });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(80);
  const menuVisible = await page.locator('ul[role="menu"]').first().isVisible();
  const firstFocus = await describeActive(page);
  const menuItems = await page.locator('ul[role="menu"] > li[role="menuitem"], ul[role="menu"] ul[role="group"] > li[role="menuitem"]').allTextContents();
  await page.keyboard.press("End");
  const lastFocus = await describeActive(page);
  await page.keyboard.press("Home");
  const homeFocus = await describeActive(page);
  await page.keyboard.press("p");
  const typeaheadFocus = await describeActive(page);
  await page.keyboard.press("ArrowDown");
  const nextFocus = await describeActive(page);
  await page.screenshot({
    path: path.join(SHOTS_DIR, `keyboard-builder-menu-${viewport.width}.png`),
    fullPage: false,
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const closed = !(await page.locator('ul[role="menu"]').first().isVisible().catch(() => false));
  const afterEscape = await describeActive(page);
  const result = {
    viewport,
    menuItems: menuItems.map((text) => text.trim()),
    menuVisible,
    firstFocus,
    lastFocus,
    homeFocus,
    typeaheadFocus,
    nextFocus,
    closed,
    afterEscape,
    sessionCallCount: net.sessionCalls.length,
    contextCallCount: net.contextCalls.length,
    antdChunkRequests: net.antdChunkRequests,
    pageErrors: net.pageErrors,
    unexpectedConsoleErrors: unexpectedConsoleErrors(net.consoleErrors),
  };
  result.ok =
    result.menuVisible &&
    result.firstFocus?.text?.includes("Course details") === true &&
    result.lastFocus?.text?.includes("Create course") === true &&
    result.homeFocus?.text?.includes("Course details") === true &&
    result.typeaheadFocus?.text?.includes("Preview lesson") === true &&
    result.nextFocus?.role === "menuitem" &&
    result.closed &&
    result.afterEscape?.tag === "BUTTON" &&
    result.afterEscape?.ariaLabel === "More actions" &&
    result.antdChunkRequests.length === 0 &&
    result.pageErrors.length === 0 &&
    result.unexpectedConsoleErrors.length === 0;
  await context.close();
  return result;
}

async function runAnonymousDiscover(browser, viewport, baseUrl, antdChunkNames, viewportName) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const net = await attachNetworkTracking(
    page,
    {
      session: () => anonymousSession,
      context: () => ({
        status: 401,
        body: {
          code: "unauthenticated",
          message: "No session.",
          details: {},
          request_id: "seed-anon-ctx",
        },
      }),
    },
    antdChunkNames,
  );
  const response = await page.goto(`${baseUrl}/discover`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const metrics = await pageMetrics(page);
  await page.screenshot({
    path: path.join(SHOTS_DIR, `anonymous-discover-${viewport.width}.png`),
    fullPage: false,
  });
  const languageButton = page.getByRole("button", { name: "Language" });
  const visible = await languageButton.isVisible().catch(() => false);
  const keyboard = { visible };
  if (visible) {
    await languageButton.focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(80);
    keyboard.menuVisible = await page.locator('ul[role="menu"]').first().isVisible();
    keyboard.firstFocus = await describeActive(page);
    await page.keyboard.press("End");
    keyboard.lastFocus = await describeActive(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
    keyboard.closed =
      !(await page.locator('ul[role="menu"]').first().isVisible().catch(() => false));
    keyboard.afterEscape = await describeActive(page);
    keyboard.ok =
      keyboard.menuVisible &&
      keyboard.firstFocus?.role === "menuitem" &&
      keyboard.lastFocus?.role === "menuitem" &&
      keyboard.closed &&
      keyboard.afterEscape?.tag === "BUTTON" &&
      keyboard.afterEscape?.ariaLabel === "Language";
  } else {
    keyboard.ok = viewport.width < 640;
  }
  const result = {
    route: "/discover",
    viewport,
    viewportName,
    status: response?.status() ?? 0,
    ...metrics,
    sessionCallCount: net.sessionCalls.length,
    contextCallCount: net.contextCalls.length,
    antdChunkRequests: net.antdChunkRequests,
    consoleErrors: net.consoleErrors,
    unexpectedConsoleErrors: unexpectedConsoleErrors(net.consoleErrors),
    pageErrors: net.pageErrors,
    languageSwitcher: keyboard,
    ok:
      (response?.status() ?? 0) === 200 &&
      metrics.hasProductShell &&
      metrics.hasProductNav &&
      metrics.mainCount === 1 &&
      net.contextCalls.length === 0 &&
      net.antdChunkRequests.length === 0 &&
      net.pageErrors.length === 0 &&
      unexpectedConsoleErrors(net.consoleErrors).length === 0 &&
      keyboard.ok,
  };
  await context.close();
  return result;
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const antd = scanAntdChunks();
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
      antdChunkDetection: antd.evidence,
      antdChunkNames: [...antd.names],
      viewports: {
        desktop: { width: 1440, height: 900 },
        mobile: { width: 390, height: 844 },
      },
      everydayRoutes: {},
      publicPages: {},
      keyboardSelfTest: { accountMenu: {}, builderMenu: {} },
      anonymousDiscover: {},
      failures: [],
    };

    const everydayRoutes = [
      { route: "/learn/today", name: "today", wait: 900 },
      { route: "/learn/courses", name: "courses", wait: 700 },
      { route: "/learn/progress", name: "progress", wait: 700 },
      { route: "/learn/planner", name: "planner", wait: 900 },
      { route: "/settings/general", name: "settings-general", wait: 900 },
      { route: "/discover", name: "discover", wait: 700 },
      {
        route: "/create/courses/course-1/builder",
        name: "builder",
        readySelector: 'button[aria-label="More actions"]',
        wait: 900,
      },
    ];
    const publicRoutes = ["/signin", "/signup", "/verify-email", "/privacy", "/terms", "/licenses"];

    for (const [viewportName, viewport] of Object.entries(results.viewports)) {
      results.everydayRoutes[viewportName] = {};
      for (const item of everydayRoutes) {
        const { context, page, net, status } = await openSignedInPage(
          browser,
          viewport,
          baseUrl,
          item.route,
          antd.names,
          item,
        );
        const metrics = await pageMetrics(page);
        const shotName = `${item.name}-${viewport.width}.png`;
        await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
        const unexpected = unexpectedConsoleErrors(net.consoleErrors);
        const result = {
          route: item.route,
          viewport,
          screenshot: `screenshots/${shotName}`,
          status,
          ...metrics,
          sessionCallCount: net.sessionCalls.length,
          contextCallCount: net.contextCalls.length,
          otherApiCalls: net.otherApiCalls,
          unseededCalls: net.unseededCalls,
          chunkCount: net.chunkNames.length,
          antdChunkRequests: net.antdChunkRequests,
          consoleErrors: net.consoleErrors,
          unexpectedConsoleErrors: unexpected,
          pageErrors: net.pageErrors,
        };
        result.ok =
          result.status === 200 &&
          result.mainCount === 1 &&
          result.mainId === "platform-main" &&
          result.hasProductShell &&
          (item.name === "builder" ? result.hasStudioBar : result.hasSectionNav) &&
          !result.horizontalOverflow &&
          result.antdChunkRequests.length === 0 &&
          result.pageErrors.length === 0 &&
          result.unexpectedConsoleErrors.length === 0 &&
          result.unseededCalls.length === 0;
        if (!result.ok) results.failures.push(`everyday ${viewportName} ${item.route}`);
        results.everydayRoutes[viewportName][item.route] = result;
        await context.close();
      }

      results.publicPages[viewportName] = {};
      for (const route of publicRoutes) {
        const context = await browser.newContext({ viewport, colorScheme: "light" });
        const page = await context.newPage();
        const net = await attachNetworkTracking(
          page,
          {
            session: () => anonymousSession,
            context: () => ({
              status: 401,
              body: {
                code: "unauthenticated",
                message: "No session.",
                details: {},
                request_id: "seed-public-ctx",
              },
            }),
          },
          antd.names,
        );
        const response = await page.goto(`${baseUrl}${route}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await page.waitForSelector("main#platform-main", { timeout: 20000 });
        await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(2);
        const metrics = await pageMetrics(page);
        const sessionLimit = route === "/signup" ? 1 : 0;
        const unexpected = unexpectedConsoleErrors(net.consoleErrors);
        const result = {
          route,
          viewport,
          status: response?.status() ?? 0,
          ...metrics,
          sessionCallCount: net.sessionCalls.length,
          contextCallCount: net.contextCalls.length,
          antdChunkRequests: net.antdChunkRequests,
          consoleErrors: net.consoleErrors,
          unexpectedConsoleErrors: unexpected,
          pageErrors: net.pageErrors,
        };
        result.ok =
          result.status === 200 &&
          result.mainCount === 1 &&
          result.mainId === "platform-main" &&
          !result.hasProductShell &&
          !result.hasProductNav &&
          !result.hasShellTopbar &&
          !result.horizontalOverflow &&
          result.sessionCallCount <= sessionLimit &&
          result.contextCallCount === 0 &&
          result.antdChunkRequests.length === 0 &&
          result.pageErrors.length === 0 &&
          result.unexpectedConsoleErrors.length === 0;
        if (!result.ok) results.failures.push(`public ${viewportName} ${route}`);
        results.publicPages[viewportName][route] = result;
        await context.close();
      }

      results.keyboardSelfTest.accountMenu[viewportName] = await runAccountKeyboardTest(
        browser,
        viewport,
        baseUrl,
        antd.names,
        viewportName,
      );
      if (!results.keyboardSelfTest.accountMenu[viewportName].ok) {
        results.failures.push(`keyboard accountMenu ${viewportName}`);
      }
      results.keyboardSelfTest.builderMenu[viewportName] = await runStudioKeyboardTest(
        browser,
        viewport,
        baseUrl,
        antd.names,
      );
      if (!results.keyboardSelfTest.builderMenu[viewportName].ok) {
        results.failures.push(`keyboard builderMenu ${viewportName}`);
      }
      results.anonymousDiscover[viewportName] = await runAnonymousDiscover(
        browser,
        viewport,
        baseUrl,
        antd.names,
        viewportName,
      );
      if (!results.anonymousDiscover[viewportName].ok) {
        results.failures.push(`anonymous discover ${viewportName}`);
      }
    }

    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify(
        {
          serverPid: results.serverPid,
          port: results.port,
          antdChunkNames: results.antdChunkNames,
          failures: results.failures,
          everyday: Object.fromEntries(
            Object.entries(results.everydayRoutes).map(([vp, routes]) => [
              vp,
              Object.fromEntries(
                Object.entries(routes).map(([route, value]) => [
                  route,
                  {
                    status: value.status,
                    ok: value.ok,
                    antdChunkRequests: value.antdChunkRequests,
                    screenshot: value.screenshot,
                    h1: value.h1,
                    horizontalOverflow: value.horizontalOverflow,
                    unseededCalls: [...new Set(value.unseededCalls.map((call) => call.path))],
                  },
                ]),
              ),
            ]),
          ),
          publicPages: Object.fromEntries(
            Object.entries(results.publicPages).map(([vp, routes]) => [
              vp,
              Object.fromEntries(
                Object.entries(routes).map(([route, value]) => [
                  route,
                  {
                    ok: value.ok,
                    sessionCallCount: value.sessionCallCount,
                    contextCallCount: value.contextCallCount,
                    antdChunkRequests: value.antdChunkRequests,
                  },
                ]),
              ),
            ]),
          ),
          keyboard: {
            accountMenu: Object.fromEntries(
              Object.entries(results.keyboardSelfTest.accountMenu).map(([vp, value]) => [
                vp,
                { ok: value.ok, first: value.firstFocus?.text, last: value.lastFocus?.text, typeahead: value.typeaheadFocus?.text, submenu: value.submenuFocus?.text, afterEscape: value.afterEscape?.ariaLabel },
              ]),
            ),
            builderMenu: Object.fromEntries(
              Object.entries(results.keyboardSelfTest.builderMenu).map(([vp, value]) => [
                vp,
                { ok: value.ok, first: value.firstFocus?.text, last: value.lastFocus?.text, typeahead: value.typeaheadFocus?.text, afterEscape: value.afterEscape?.ariaLabel },
              ]),
            ),
          },
          anonymousDiscover: Object.fromEntries(
            Object.entries(results.anonymousDiscover).map(([vp, value]) => [
              vp,
              {
                ok: value.ok,
                sessionCallCount: value.sessionCallCount,
                contextCallCount: value.contextCallCount,
                antdChunkRequests: value.antdChunkRequests,
                languageSwitcher: value.languageSwitcher,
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
