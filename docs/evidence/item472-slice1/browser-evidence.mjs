// Item 472 slice 1 browser evidence: shell bootstrap aggregate + Today aggregate.
// Runs against the production build artifact with a hidden `next start`, headless
// Chromium, and all /api/** requests fulfilled from seed fixtures in Playwright.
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

const mastery = [
  { topic: "Algebra", level: "strong", score: 0.91 },
  { topic: "Geometry", level: "developing", score: 0.55 },
];

const recommendation = { kind: "lesson", ref: "lesson-2", reason: "Practise variables next." };

const accessibleCourse = {
  id: "course-1",
  title: "Algebra Foundations",
  creator_display_name: "Alex Carter",
  module_count: 1,
  enrolled: true,
  grant_source: "enrolled",
  release_id: "release-1",
};

const learningProfile = {
  revision: 1,
  availability: [{ date: "2026-12-16", minutes: 30 }],
  preferences: { time_zone: "UTC" },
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

const planItems = [
  {
    lesson_id: "lesson-2",
    title: "Variables in practice",
    date: "2026-12-18",
    minutes: 30,
    kind: "lesson",
    status: "scheduled",
    rationale: "Builds on your goal with a short next step.",
  },
];

const pageOf = (items) => ({ items, next_cursor: null });

const todayAggregate = {
  streak,
  plan: planItems,
  enrollments: pageOf([enrollment1]),
  mastery,
  goals: pageOf([goal1]),
  recommendations: [recommendation],
  courses: pageOf([accessibleCourse]),
  profile: learningProfile,
  ratings: { items: [listing, listing2] },
  releases: { "release-1": release1 },
};

function seedResponse(pathname) {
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
  if (pathname === "/api/v1/plans/today") return { status: 200, body: planItems };
  if (pathname === "/api/v1/mastery/topics") return { status: 200, body: mastery };
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([goal1]) };
  if (pathname === "/api/v1/recommendations") return { status: 200, body: [recommendation] };
  if (pathname === "/api/v1/courses/accessible") {
    return { status: 200, body: pageOf([accessibleCourse]) };
  }
  if (pathname === "/api/v1/enrollments") return { status: 200, body: pageOf([enrollment1]) };
  if (pathname === "/api/v1/learning-profile") return { status: 200, body: learningProfile };
  if (pathname === "/api/v1/releases/release-1") return { status: 200, body: release1 };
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
  if (pathname === "/api/v1/catalog/listings") {
    return { status: 200, body: pageOf([listing, listing2]) };
  }
  if (pathname === "/api/v1/catalog/featured") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/collections") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/paths/following") return { status: 200, body: pageOf([]) };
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

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    return {
      tag: el.tagName,
      role: el.getAttribute("role"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 90),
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
      hasBriefing: document.querySelector('section[aria-label="Briefing"]') !== null,
      h1: [...document.querySelectorAll("h1")]
        .map((el) => (el.textContent || "").trim())
        .filter(Boolean)
        .slice(0, 5),
      bodyHasCourseTitle: (document.body.innerText || "").includes("Algebra Foundations"),
      bodyHasStreak: (document.body.innerText || "").includes("3 days"),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

const FALLBACK_ENDPOINTS = [
  "/api/v1/me/streak",
  "/api/v1/plans/today",
  "/api/v1/mastery/topics",
  "/api/v1/goals",
  "/api/v1/recommendations",
  "/api/v1/courses/accessible",
  "/api/v1/learning-profile",
  "/api/v1/catalog/listings",
  "/api/v1/enrollments",
];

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

function countSummary(apiCalls) {
  const count = (pathname) => countCalls(apiCalls, (p) => p === pathname);
  const releaseReads = apiCalls.filter((call) => call.pathname.startsWith("/api/v1/releases/"));
  const fallbackPanelCalls = Object.fromEntries(
    FALLBACK_ENDPOINTS.map((endpoint) => [endpoint, count(endpoint)]),
  );
  // /learning-profile is also read by AgentHomePage itself (the Today page's
  // timezone read), so on the aggregate path one such call is expected and it
  // is not evidence of a dashboard fallback. The other eight endpoints are
  // dashboard-only and must be zero on the aggregate path.
  const dashboardOnlyFallbackCalls = FALLBACK_ENDPOINTS.filter(
    (endpoint) => endpoint !== "/api/v1/learning-profile",
  ).reduce((sum, endpoint) => sum + count(endpoint), 0);
  return {
    bootstrapCallCount: count("/api/v1/ui/bootstrap"),
    sessionCallCount: count("/api/v1/auth/session"),
    contextCallCount: count("/api/v1/ui/context"),
    todayAggregateCallCount: count("/api/v1/me/today"),
    agentStatusCallCount: count("/api/v1/agent/status"),
    // The Today dashboard's own data reads: the aggregate plus the
    // pin-dependent /agent/status on the modern backend.
    dashboardAggregateAndAgentStatusCalls:
      count("/api/v1/me/today") + count("/api/v1/agent/status"),
    fallbackPanelCalls,
    dashboardOnlyFallbackCalls,
    sharedLearningProfileReads: count("/api/v1/learning-profile"),
    releaseReadCount: releaseReads.length,
    releaseReads: releaseReads.map((call) => call.path),
    noReleaseReads: releaseReads.length === 0,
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
      if (scenario.bootstrap === "missing") {
        return fulfill(404, { detail: "Not Found" });
      }
      if (scenario.bootstrap === "null-context") {
        return fulfill(200, { session: signedSession, context: null });
      }
      return fulfill(200, { session: signedSession, context: uiContext });
    }
    if (pathname === "/api/v1/auth/session") {
      return fulfill(200, signedSession);
    }
    if (pathname === "/api/v1/ui/context") {
      return fulfill(200, uiContext);
    }
    if (pathname === "/api/v1/me/today") {
      if (scenario.today === "missing") {
        return fulfill(404, { detail: "Not Found" });
      }
      return fulfill(200, todayAggregate);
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
  // /api/settings is a deliberate legacy 404 probe. The fallback scenarios
  // answer 404 on the route they are probing (the older-server path under
  // test), so that exact resource 404 is allowed there and nowhere else.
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

async function runScenario(browser, viewport, viewportName, baseUrl, scenarioName, scenario) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const tracker = { start: 0 };
  const net = await attachTracking(page, scenario, tracker);
  tracker.start = Date.now();
  const response = await page.goto(`${baseUrl}/learn/today`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page
    .waitForSelector('section[aria-label="Briefing"]', { timeout: 20000 })
    .catch(() => undefined);
  const contentMs = Date.now() - tracker.start;
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(700);
  const metrics = await pageMetrics(page);
  const shotName = `${scenarioName}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shotName), fullPage: false });
  const counts = countSummary(net.apiCalls);
  const allowedProbe404s = [
    ...(scenario.today === "missing" ? ["/api/v1/me/today"] : []),
    ...(scenario.bootstrap === "missing" ? ["/api/v1/ui/bootstrap"] : []),
  ];
  const unexpected = unexpectedConsoleErrors(net.consoleErrors, allowedProbe404s);
  const modernBootstrap =
    scenario.bootstrap === "modern" || scenario.bootstrap === "null-context"
      ? counts.bootstrapCallCount === 1 &&
        counts.sessionCallCount === 0 &&
        counts.contextCallCount === (scenario.bootstrap === "null-context" ? 1 : 0)
      : counts.bootstrapCallCount === 1 &&
        counts.sessionCallCount === 1 &&
        counts.contextCallCount === 1;
  const aggregatePath = scenario.today === "modern";
  const result = {
    scenario: scenarioName,
    route: "/learn/today",
    viewport,
    viewportName,
    screenshot: `screenshots/${shotName}`,
    status: response?.status() ?? 0,
    contentMs,
    ...metrics,
    ...counts,
    allApiCalls: summarizeCalls(net.apiCalls),
    apiCalls: net.apiCalls,
    unseededCalls: net.unseededCalls,
    consoleErrors: net.consoleErrors,
    unexpectedConsoleErrors: unexpected,
    pageErrors: net.pageErrors,
  };
  result.ok =
    result.status === 200 &&
    result.mainCount === 1 &&
    result.mainId === "platform-main" &&
    result.hasProductShell &&
    result.hasSectionNav &&
    result.hasBriefing &&
    result.bodyHasCourseTitle &&
    !result.horizontalOverflow &&
    modernBootstrap &&
    result.unseededCalls.length === 0 &&
    result.pageErrors.length === 0 &&
    unexpected.length === 0 &&
    (aggregatePath
      ? result.todayAggregateCallCount === 1 &&
        result.agentStatusCallCount === 1 &&
        result.dashboardOnlyFallbackCalls === 0 &&
        result.noReleaseReads
      : result.todayAggregateCallCount === 1 &&
        result.agentStatusCallCount === 1 &&
        result.dashboardOnlyFallbackCalls >= 8 &&
        result.releaseReadCount >= 1);
  if (!result.ok) result.failureReasons = buildFailureReasons(result, modernBootstrap, aggregatePath);
  await context.close();
  return result;
}

function buildFailureReasons(result, modernBootstrap, aggregatePath) {
  const reasons = [];
  if (result.status !== 200) reasons.push(`status=${result.status}`);
  if (result.mainCount !== 1) reasons.push(`mainCount=${result.mainCount}`);
  if (result.mainId !== "platform-main") reasons.push(`mainId=${result.mainId}`);
  if (!result.hasProductShell) reasons.push("no product shell");
  if (!result.hasSectionNav) reasons.push("no section nav");
  if (!result.hasBriefing) reasons.push("no briefing");
  if (!result.bodyHasCourseTitle) reasons.push("course title not rendered");
  if (result.horizontalOverflow) reasons.push("horizontal overflow");
  if (!modernBootstrap) reasons.push("bootstrap/session/context counts unexpected");
  if (result.unseededCalls.length) reasons.push(`unseeded=${result.unseededCalls.length}`);
  if (result.pageErrors.length) reasons.push(`pageErrors=${result.pageErrors.length}`);
  if (result.unexpectedConsoleErrors.length) reasons.push("unexpected console errors");
  if (aggregatePath) {
    if (result.todayAggregateCallCount !== 1) reasons.push("aggregate calls != 1");
    if (result.agentStatusCallCount !== 1) reasons.push("agent status calls != 1");
    if (result.dashboardOnlyFallbackCalls !== 0) reasons.push("fallback reads fired");
    if (!result.noReleaseReads) reasons.push("release reads fired");
  } else {
    if (result.todayAggregateCallCount !== 1) reasons.push("aggregate probe calls != 1");
    if (result.agentStatusCallCount !== 1) reasons.push("agent status calls != 1");
    if (result.dashboardOnlyFallbackCalls < 8) reasons.push("fallback reads missing");
    if (result.releaseReadCount < 1) reasons.push("fallback release reads missing");
  }
  return reasons;
}

async function runKeyboardCheck(browser, viewport, baseUrl) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const tracker = { start: 0 };
  const net = await attachTracking(
    page,
    { bootstrap: "modern", today: "modern" },
    tracker,
  );
  tracker.start = Date.now();
  await page.goto(`${baseUrl}/learn/today`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("section[aria-label=\"Briefing\"]", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(400);

  // Tab order through the top bar: record the first visible stops until both
  // Search and Account have been reached.
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  });
  const tabStops = [];
  for (let index = 0; index < 14; index++) {
    await page.keyboard.press("Tab");
    const active = await describeActive(page);
    tabStops.push(active);
    const name = `${active?.ariaLabel ?? ""} ${active?.text ?? ""}`;
    if (tabStops.some((stop) => `${stop?.ariaLabel ?? ""} ${stop?.text ?? ""}`.includes("Search")) &&
        tabStops.some((stop) => `${stop?.ariaLabel ?? ""} ${stop?.text ?? ""}`.includes("Account"))) {
      break;
    }
    if (!name && index > 3) break;
  }
  const searchReached = tabStops.some((stop) =>
    `${stop?.ariaLabel ?? ""} ${stop?.text ?? ""}`.includes("Search"),
  );
  const accountReached = tabStops.some((stop) =>
    `${stop?.ariaLabel ?? ""} ${stop?.text ?? ""}`.includes("Account"),
  );
  const focusVisible = tabStops.some((stop) => {
    if (!stop) return false;
    return (
      (stop.outlineStyle && stop.outlineStyle !== "none" && stop.outlineWidth !== "0px") ||
      stop.boxShadow === "present"
    );
  });

  // Account menu opens from the keyboard and closes back to the trigger.
  const trigger = page.getByRole("button", { name: "Account" });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(100);
  const menuVisible = await page.locator('ul[role="menu"]').first().isVisible().catch(() => false);
  const firstFocus = await describeActive(page);
  const menuShot = `keyboard-account-menu-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, menuShot), fullPage: false });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const menuClosed = !(await page.locator('ul[role="menu"]').first().isVisible().catch(() => false));
  const afterEscape = await describeActive(page);

  // Composer mount/focus: focus the Today composer field and confirm the
  // reference stays focused across a quiet window (no remount stealing focus).
  const composer = page
    .locator('section[aria-label="Briefing"] [role="textbox"], section[aria-label="Briefing"] textarea')
    .first();
  const composerExists = (await composer.count()) > 0;
  let composerFocusKept = false;
  let composerActiveBefore = null;
  let composerActiveAfter = null;
  if (composerExists) {
    await composer.focus();
    composerActiveBefore = await describeActive(page);
    await page.waitForTimeout(600);
    composerActiveAfter = await describeActive(page);
    composerFocusKept =
      composerActiveBefore?.tag === composerActiveAfter?.tag &&
      composerActiveBefore?.text === composerActiveAfter?.text;
  }

  const result = {
    viewport,
    tabStops,
    searchReached,
    accountReached,
    focusVisible,
    menuVisible,
    firstFocus,
    menuClosed,
    afterEscape,
    menuScreenshot: `screenshots/${menuShot}`,
    composerExists,
    composerActiveBefore,
    composerActiveAfter,
    composerFocusKept,
    pageErrors: net.pageErrors,
    unexpectedConsoleErrors: unexpectedConsoleErrors(net.consoleErrors),
  };
  result.ok =
    searchReached &&
    accountReached &&
    focusVisible &&
    menuVisible &&
    firstFocus?.role === "menuitem" &&
    menuClosed &&
    afterEscape?.ariaLabel === "Account" &&
    composerExists &&
    composerFocusKept &&
    net.pageErrors.length === 0 &&
    unexpectedConsoleErrors(net.consoleErrors).length === 0;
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
        modern: { bootstrap: "modern", today: "modern" },
        "aggregate-fallback": { bootstrap: "modern", today: "missing" },
        "bootstrap-404": { bootstrap: "missing", today: "modern" },
        "bootstrap-null-context": { bootstrap: "null-context", today: "modern" },
      },
      results: {},
      keyboard: {},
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
      results.keyboard[viewportName] = await runKeyboardCheck(browser, viewport, baseUrl);
      if (!results.keyboard[viewportName].ok) {
        results.failures.push(`keyboard ${viewportName}`);
      }
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    const compact = {};
    for (const [viewportName, scenarios] of Object.entries(results.results)) {
      compact[viewportName] = {};
      for (const [scenarioName, value] of Object.entries(scenarios)) {
        compact[viewportName][scenarioName] = {
          ok: value.ok,
          status: value.status,
          bootstrapCallCount: value.bootstrapCallCount,
          sessionCallCount: value.sessionCallCount,
          contextCallCount: value.contextCallCount,
          todayAggregateCallCount: value.todayAggregateCallCount,
          agentStatusCallCount: value.agentStatusCallCount,
          dashboardAggregateAndAgentStatusCalls: value.dashboardAggregateAndAgentStatusCalls,
          dashboardOnlyFallbackCalls: value.dashboardOnlyFallbackCalls,
          releaseReadCount: value.releaseReadCount,
          noReleaseReads: value.noReleaseReads,
          failureReasons: value.failureReasons,
        };
      }
    }
    console.log(
      JSON.stringify(
        {
          serverPid: results.serverPid,
          port: results.port,
          failures: results.failures,
          results: compact,
          keyboard: Object.fromEntries(
            Object.entries(results.keyboard).map(([vp, value]) => [
              vp,
              {
                ok: value.ok,
                searchReached: value.searchReached,
                accountReached: value.accountReached,
                focusVisible: value.focusVisible,
                menuVisible: value.menuVisible,
                menuClosed: value.menuClosed,
                composerExists: value.composerExists,
                composerFocusKept: value.composerFocusKept,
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
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
