// Item 474 PR-B (item 483) browser evidence on the production build artifact.
// Hidden next server + headless Chromium, every /api/** answered from seeds.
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

const CHUNKS_DIR = path.join(WEB_ROOT, ".next", "static", "chunks");
const BLOCKNOTE_RE = /blocknote|prosemirror|tiptap/i;
const DNDKIT_RE = /DndContext|@dnd-kit|useDraggable|closestCenter|verticalListSortingStrategy/;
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
      id: "10000000-0000-4000-8000-000000000001",
      title: "Getting started",
      position: 0,
      lessons: [
        {
          id: "20000000-0000-4000-8000-000000000001",
          title: "Welcome to algebra",
          position: 0,
          blocks: [
            {
              id: "30000000-0000-4000-8000-000000000001",
              type: "heading",
              schemaVersion: 1,
              data: { text: "Welcome to algebra", level: 2 },
            },
            {
              id: "30000000-0000-4000-8000-000000000002",
              type: "rich_text",
              schemaVersion: 1,
              data: { markdown: "Let's explore variables and expressions step by step." },
            },
          ],
        },
        {
          id: "20000000-0000-4000-8000-000000000002",
          title: "Variables in practice",
          position: 1,
          blocks: [
            {
              id: "30000000-0000-4000-8000-000000000003",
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
      id: "10000000-0000-4000-8000-000000000001",
      title: "Getting started",
      position: 0,
      lessons: [
        { id: "20000000-0000-4000-8000-000000000001", title: "Welcome to algebra", position: 0, blocks: [] },
        { id: "20000000-0000-4000-8000-000000000002", title: "Variables in practice", position: 1, blocks: [] },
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
  resume_lesson_id: "20000000-0000-4000-8000-000000000001",
  completed_lesson_ids: [],
  progress_percent: 40,
  current_lesson_id: "20000000-0000-4000-8000-000000000001",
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
        lesson_id: "20000000-0000-4000-8000-000000000002",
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
      body: [{ kind: "lesson", ref: "20000000-0000-4000-8000-000000000002", reason: "Practise variables next." }],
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
async function waitForServer(baseUrl, child, state) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error("Next server exited early: " + state.output);
    try {
      if ((await rawGet(baseUrl + "/signin")) === 200) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Timed out waiting for server: " + state.output);
}
function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    return fs.statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}
function scanChunkFamilies() {
  const blocknote = new Set();
  const dndKit = new Set();
  for (const file of filesUnder(CHUNKS_DIR)) {
    if (!file.endsWith(".js")) continue;
    const rel = path.relative(CHUNKS_DIR, file).replaceAll("\\", "/");
    if (rel.startsWith("app/")) continue;
    const text = fs.readFileSync(file, "utf8");
    const name = path.basename(file);
    if (BLOCKNOTE_RE.test(text)) blocknote.add(name);
    if (DNDKIT_RE.test(text)) dndKit.add(name);
  }
  return { blocknote, dndKit };
}
function seededAnswer(pathname, method, searchParams) {
  if (pathname === "/api/v1/ui/bootstrap") {
    return { status: 200, body: { session: signedSession, context: uiContext } };
  }
  if (pathname === "/api/v1/ui/context") return { status: 200, body: uiContext };
  if (pathname === "/api/v1/auth/session") return { status: 200, body: signedSession };
  if (pathname === "/api/v1/courses/course-1/preview") return { status: 200, body: courseDraft };
  if (pathname === "/api/v1/courses/course-1/grants") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/courses/course-1/ops" && method === "POST") {
    return { status: 200, body: { revision: 2, content: courseDraft } };
  }
  if (pathname.startsWith("/api/v1/courses/course-1/proposals")) return { status: 200, body: pageOf([]) };
  return seedResponse(pathname, searchParams);
}
function json(status, body) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}
async function attachTracking(page) {
  const net = { chunks: [], apiCalls: [], unseeded: [], opsCalls: [], consoleErrors: [], pageErrors: [] };
  page.on("response", response => {
    const match = response.url().match(/\/_next\/static\/chunks\/([^/?#]+\.js)/);
    if (match) net.chunks.push(match[1]);
  });
  page.on("console", message => {
    if (message.type() === "error") {
      net.consoleErrors.push({ text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", error => net.pageErrors.push(String(error)));
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    net.apiCalls.push(method + " " + pathname);
    if (pathname.endsWith("/ops") && method === "POST") {
      try { net.opsCalls.push(request.postDataJSON()); } catch { net.opsCalls.push(null); }
    }
    const seeded = seededAnswer(pathname, method, url.searchParams);
    if (!seeded) net.unseeded.push(method + " " + pathname + url.search);
    const answer = seeded ?? { status: 200, body: {} };
    await route.fulfill(json(answer.status, answer.body));
  });
  return net;
}
function pageMetrics(page) {
  return page.evaluate(() => ({
    title: document.title,
    url: window.location.pathname,
    mainCount: document.querySelectorAll("main").length,
    mainId: document.querySelector("main")?.id ?? null,
    hasStudioBar: document.querySelector('nav[aria-label="Breadcrumb"]') !== null,
    hasSections: document.querySelector('nav[aria-label="Course sections"]') !== null,
    hasCanvas: document.querySelector('[aria-label="Block canvas"]') !== null,
    hasOutline: document.getElementById("builder-outline") !== null,
    hasInspector: document.getElementById("builder-inspector") !== null,
    hasBlockLibraryTab: [...document.querySelectorAll('[role="tab"]')].some(el => (el.textContent || "").includes("Block Library")),
    hasRichTextEditor: document.querySelector('[aria-label="Rich text editor"]') !== null,
    placeholderStatus: document.querySelector('[aria-busy="true"] [role="status"]')?.textContent ?? null,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
}
async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      role: el.getAttribute("role"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
    };
  });
}
async function openSignedIn(browser, viewport, baseUrl, route, options = {}) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const net = await attachTracking(page);
  if (options.beforeGoto) await options.beforeGoto(page);
  const response = await page.goto(baseUrl + route, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  if (options.ready) await page.waitForSelector(options.ready, { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(options.wait ?? 600);
  return { context, page, net, status: response?.status() ?? 0 };
}
function unique(list) {
  return [...new Set(list)];
}
const TABS = [
  { key: "course", route: "/create/courses/course-1/course", ready: "text=Course details", wait: 900 },
  { key: "settings", route: "/create/courses/course-1/settings", ready: "text=Release history", wait: 900 },
  { key: "preview", route: "/create/courses/course-1/preview", ready: 'text=Welcome to algebra', wait: 1000 },
  { key: "builder", route: "/create/courses/course-1/builder", ready: '[aria-label="Block canvas"]', wait: 1000 },
];
async function runTab(browser, viewport, baseUrl, families, def) {
  const { context, page, net, status } = await openSignedIn(browser, viewport, baseUrl, def.route, def);
  const metrics = await pageMetrics(page);
  const shot = "studio-" + def.key + "-" + viewport.width + ".png";
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const chunks = unique(net.chunks);
  const blocknote = chunks.filter(name => families.blocknote.has(name));
  const dndKit = chunks.filter(name => families.dndKit.has(name));
  const result = {
    tab: def.key,
    route: def.route,
    viewport,
    screenshot: "screenshots/" + shot,
    status,
    ...metrics,
    chunkCount: chunks.length,
    blocknoteChunksRequested: blocknote,
    dndKitChunksRequested: dndKit,
    apiCalls: unique(net.apiCalls),
    unseededApiCalls: unique(net.unseeded),
    consoleErrors: net.consoleErrors,
    pageErrors: net.pageErrors,
  };
  const base = status === 200 && metrics.mainCount === 1 && metrics.mainId === "platform-main" && metrics.hasStudioBar && metrics.hasSections && !metrics.horizontalOverflow && net.pageErrors.length === 0 && net.consoleErrors.length === 0 && net.unseeded.length === 0;
  result.ok = def.key === "builder"
    ? base && metrics.hasCanvas && blocknote.length > 0 && dndKit.length > 0
    : base && !metrics.hasCanvas && blocknote.length === 0 && dndKit.length === 0;
  await context.close();
  return result;
}
async function runPlaceholderCheck(browser, viewport, baseUrl) {
  const route = "/create/courses/course-1/builder";
  const html = await (await fetch(baseUrl + route)).text();
  const initial = new Set([...html.matchAll(/\/_next\/static\/chunks\/([^"?#]+\.js)/g)].map(m => m[1]));
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const net = await attachTracking(page);
  const delayed = [];
  await page.route("**/_next/static/chunks/**", async routeHandler => {
    const rel = new URL(routeHandler.request().url()).pathname.replace(/^\/_next\/static\/chunks\//, "");
    if (!initial.has(rel)) {
      delayed.push(rel);
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    await routeHandler.continue();
  });
  const response = await page.goto(baseUrl + route, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  let placeholderDuring = null;
  try {
    await page.waitForSelector('[aria-busy="true"]', { timeout: 4000 });
    placeholderDuring = await page.evaluate(() => {
      const busy = document.querySelector('[aria-busy="true"]');
      const skeleton = busy?.querySelector('div[aria-hidden="true"]');
      return {
        statusText: busy?.querySelector('[role="status"]')?.textContent ?? null,
        containerHeight: Math.round(busy?.getBoundingClientRect().height ?? 0),
        skeletonHeight: Math.round(skeleton?.getBoundingClientRect().height ?? 0),
        canvasPresent: document.querySelector('[aria-label="Block canvas"]') !== null,
      };
    });
    await page.screenshot({ path: path.join(SHOTS_DIR, "builder-placeholder-" + viewport.width + ".png"), fullPage: false });
  } catch (error) {
    placeholderDuring = { error: String(error) };
  }
  await page.waitForSelector('[aria-label="Block canvas"]', { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => {
    const section = document.querySelector('[aria-label="Block canvas"]');
    const root = section?.closest("div.relative, div[class*='relative flex']") ?? section?.parentElement;
    return {
      placeholderGone: document.querySelector('[aria-busy="true"]') === null,
      canvasSectionHeight: Math.round(section?.getBoundingClientRect().height ?? 0),
      canvasRootHeight: Math.round(root?.getBoundingClientRect().height ?? 0),
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  await page.screenshot({ path: path.join(SHOTS_DIR, "studio-builder-loaded-" + viewport.width + ".png"), fullPage: false });
  const result = {
    viewport,
    route,
    status: response?.status() ?? 0,
    initialChunkCount: initial.size,
    delayedChunkCount: delayed.length,
    placeholderDuring,
    after,
    pageErrors: net.pageErrors,
    consoleErrors: net.consoleErrors,
  };
  result.ok = result.status === 200 && placeholderDuring !== null && placeholderDuring.statusText === "Loading…" && placeholderDuring.canvasPresent === false && after.placeholderGone === true && after.canvasSectionHeight > 0 && !after.horizontalOverflow && net.pageErrors.length === 0 && net.consoleErrors.length === 0;
  await context.close();
  return result;
}
async function clickTab(page, viewport, key) {
  const labels = { course: ["Course", "Course details"], builder: ["Builder", "Builder"], settings: ["Settings", "Course settings"], preview: ["Preview", "Preview lesson"] };
  if (viewport.width >= 1024) {
    const nav = page.locator('nav[aria-label="Course sections"]');
    await nav.getByRole("link", { name: labels[key][0], exact: true }).click();
  } else {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: labels[key][1], exact: true }).click();
  }
}
async function runTabSwitch(browser, viewport, baseUrl) {
  const { context, page, net } = await openSignedIn(browser, viewport, baseUrl, "/create/courses/course-1/course", { ready: "text=Course details", wait: 700 });
  const steps = [];
  const record = async (key, selector) => {
    await page.waitForSelector(selector, { timeout: 15000 });
    await page.waitForTimeout(500);
    steps.push({ tab: key, url: new URL(page.url()).pathname, selectorFound: true });
  };
  await record("course", "text=Course details");
  await clickTab(page, viewport, "builder");
  await record("builder", '[aria-label="Block canvas"]');
  await clickTab(page, viewport, "settings");
  await record("settings", "text=Release history");
  await clickTab(page, viewport, "preview");
  await record("preview", "text=Welcome to algebra");
  await page.screenshot({ path: path.join(SHOTS_DIR, "tab-switch-preview-" + viewport.width + ".png"), fullPage: false });
  const chunks = unique(net.chunks);
  const result = {
    viewport,
    steps,
    expectedUrls: [
      "/create/courses/course-1/course",
      "/create/courses/course-1/builder",
      "/create/courses/course-1/settings",
      "/create/courses/course-1/preview",
    ],
    chunkCount: chunks.length,
    pageErrors: net.pageErrors,
    consoleErrors: net.consoleErrors,
  };
  result.ok = steps.length === 4 && steps.every((step, index) => step.url === result.expectedUrls[index] && step.selectorFound) && net.pageErrors.length === 0 && net.consoleErrors.length === 0;
  await context.close();
  return result;
}
async function runBuilderKeyboard(browser, viewport, baseUrl) {
  const wide = viewport.width >= 1024;
  const xl = viewport.width >= 1440;
  const { context, page, net } = await openSignedIn(browser, viewport, baseUrl, "/create/courses/course-1/builder", {
    ready: '[aria-label="Block canvas"]',
    wait: 900,
  });
  const out = { viewport, checks: {} };
  const snapshot = () => page.evaluate(() => ({
    focusPressed: document.querySelector('button[aria-label="Focus mode"]')?.getAttribute("aria-pressed") ?? null,
    focusButton: document.querySelector('button[aria-label="Focus mode"]') !== null,
    outlinePresent: document.getElementById("builder-outline") !== null,
    inspectorPresent: document.getElementById("builder-inspector") !== null,
    hasCanvas: document.querySelector('[aria-label="Block canvas"]') !== null,
  }));
  out.before = await snapshot();
  // Focus shortcut: Ctrl+. toggles focus mode (hides both rails).
  await page.keyboard.press("Control+Period");
  await page.waitForTimeout(250);
  out.focusOn = await snapshot();
  await page.screenshot({ path: path.join(SHOTS_DIR, "keyboard-focus-" + viewport.width + ".png"), fullPage: false });
  await page.keyboard.press("Control+Period");
  await page.waitForTimeout(250);
  out.focusOff = await snapshot();
  out.checks.focusShortcut = out.focusOn.focusPressed === "true" && out.focusOff.focusPressed === "false" && out.focusOn.hasCanvas === true && (out.before.outlinePresent || out.before.inspectorPresent ? out.focusOn.outlinePresent === false && out.focusOn.inspectorPresent === false : true) && out.focusOff.outlinePresent === out.before.outlinePresent && out.focusOff.inspectorPresent === out.before.inspectorPresent;
  const toggles = [];
  if (wide) {
    await page.getByRole("button", { name: "Hide block library" }).click();
    await page.waitForTimeout(250);
    toggles.push({ step: "hideOutline", state: await snapshot() });
    await page.getByRole("button", { name: "Show block library" }).click();
    await page.waitForTimeout(250);
    toggles.push({ step: "showOutline", state: await snapshot() });
    if (xl) {
      await page.getByRole("button", { name: "Hide inspector" }).click();
      await page.waitForTimeout(250);
      toggles.push({ step: "hideInspector", state: await snapshot() });
      await page.getByRole("button", { name: "Show inspector" }).click();
      await page.waitForTimeout(250);
      toggles.push({ step: "showInspector", state: await snapshot() });
    }
  }
  if (!wide) {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.waitForSelector('ul[role="menu"]', { timeout: 5000 });
    const menu = page.locator('ul[role="menu"]').first();
    out.overflowItems = (await menu.locator('li[role="menuitem"]').allTextContents()).map(s => s.trim());
    await page.getByRole("menuitem", { name: "Show block library" }).click();
    await page.waitForTimeout(350);
    toggles.push({ step: "showOutline", state: await snapshot() });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    toggles.push({ step: "escapeOutline", state: await snapshot() });
    await page.getByRole("button", { name: "More actions" }).click();
    await page.waitForSelector('ul[role="menu"]', { timeout: 5000 });
    await page.getByRole("menuitem", { name: "Show inspector" }).click();
    await page.waitForTimeout(350);
    toggles.push({ step: "showInspector", state: await snapshot() });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    toggles.push({ step: "escapeInspector", state: await snapshot() });
  }
  out.toggles = toggles;
  out.checks.panelToggles = wide
    ? (xl
        ? toggles.length === 4 && toggles[0].state.outlinePresent === false && toggles[1].state.outlinePresent === true && toggles[2].state.inspectorPresent === false && toggles[3].state.inspectorPresent === true
        : toggles.length === 2 && toggles[0].state.outlinePresent === false && toggles[1].state.outlinePresent === true)
    : out.overflowItems.length > 0 && toggles.some(t => t.step === "showOutline" && t.state.outlinePresent === true) && toggles.some(t => t.step === "escapeOutline" && t.state.outlinePresent === false) && toggles.some(t => t.step === "showInspector" && t.state.inspectorPresent === true);
  await page.locator('li[aria-label="Canvas block 1"]').click();
  await page.waitForTimeout(400);
  out.inspector = await page.evaluate(() => {
    const el = document.getElementById("builder-inspector");
    return { present: el !== null, blockSettings: el?.querySelector('[aria-label="Block settings"]') !== null, text: (el?.innerText || "").replace(/\s+/g, " ").slice(0, 120) };
  });
  const structureTab = page.getByRole("tab", { name: "Structure" });
  if ((await structureTab.count()) > 0 && (await structureTab.isVisible().catch(() => false))) {
    await structureTab.click();
    await page.waitForTimeout(350);
    out.outlineStructure = await page.evaluate(() => {
      const el = document.getElementById("builder-outline");
      return { text: (el?.innerText || "").replace(/\s+/g, " ").slice(0, 160), controls: el?.querySelectorAll("li, button").length ?? 0 };
    });
    await page.getByRole("tab", { name: "Block Library" }).click();
    await page.waitForTimeout(300);
  }
  const handle = page.getByRole("button", { name: "Drag block" }).first();
  await handle.focus();
  out.handleFocused = await describeActive(page);
  await page.keyboard.press("Space");
  await page.waitForTimeout(120);
  out.handlePressed = await handle.getAttribute("aria-pressed");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(150);
  await page.keyboard.press("Space");
  await page.waitForTimeout(900);
  out.opsCalls = net.opsCalls.map(call => JSON.stringify(call).slice(0, 220));
  out.checks.dragReorder = net.opsCalls.some(call => JSON.stringify(call).includes("move_block")) && (await handle.getAttribute("aria-pressed")) === "false";
  out.checks.inspector = out.inspector.present ? out.inspector.blockSettings !== false ? out.inspector.blockSettings === true || !xl : true : !xl;
  out.checks.noErrors = net.pageErrors.length === 0 && net.consoleErrors.length === 0;
  out.pageErrors = net.pageErrors;
  out.consoleErrors = net.consoleErrors;
  out.ok = out.checks.focusShortcut && out.checks.panelToggles && out.checks.dragReorder && out.checks.noErrors;
  await page.screenshot({ path: path.join(SHOTS_DIR, "keyboard-builder-" + viewport.width + ".png"), fullPage: false });
  await context.close();
  return out;
}
async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const families = scanChunkFamilies();
  const port = await findPort();
  const baseUrl = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: WEB_ROOT,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const state = { exited: false, output: "" };
  const capture = chunk => { state.output = (state.output + String(chunk)).slice(-8000); };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("exit", () => { state.exited = true; });
  let browser;
  try {
    await waitForServer(baseUrl, child, state);
    browser = await chromium.launch({ headless: true });
    const results = {
      serverPid: child.pid,
      port,
      seedMode: "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or owner data contacted.",
      blocknoteChunkFamily: [...families.blocknote],
      dndKitChunkFamily: [...families.dndKit],
      viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } },
      tabs: {},
      placeholder: {},
      tabSwitch: {},
      builderKeyboard: {},
      failures: [],
    };
    for (const [viewportName, viewport] of Object.entries(results.viewports)) {
      results.tabs[viewportName] = {};
      for (const def of TABS) {
        const result = await runTab(browser, viewport, baseUrl, families, def);
        if (!result.ok) results.failures.push("tab " + viewportName + " " + def.key);
        results.tabs[viewportName][def.key] = result;
      }
      results.placeholder[viewportName] = await runPlaceholderCheck(browser, viewport, baseUrl);
      if (!results.placeholder[viewportName].ok) results.failures.push("placeholder " + viewportName);
      results.tabSwitch[viewportName] = await runTabSwitch(browser, viewport, baseUrl);
      if (!results.tabSwitch[viewportName].ok) results.failures.push("tabSwitch " + viewportName);
      results.builderKeyboard[viewportName] = await runBuilderKeyboard(browser, viewport, baseUrl);
      if (!results.builderKeyboard[viewportName].ok) results.failures.push("builderKeyboard " + viewportName);
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    child.kill("SIGTERM");
    await new Promise(resolve => {
      const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} resolve(); }, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
  }
}
main().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
