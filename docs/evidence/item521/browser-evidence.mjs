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

const CHAT_CONVERSATION = "494d4f40-d379-476a-9cec-50167f42cd52";
const LESSON_CONVERSATION = "1e8a126a-5874-42ff-acc4-a613cfad2052";
const CHAT_TASK = "a3debe92-1769-41b8-8c77-610c803b29d0";
const LESSON_TASK = "e9e361c1-4310-475a-8ddb-7cecda2881ba";
const ENROLLMENT = "enrollment-1";
const LESSON_ID = "lesson-1";
const AT = "2026-12-20T07:12:59.000000+00:00";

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
  as_of: "2026-12-20T07:00:00Z",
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
      key: "create",
      label: "Create",
      sections: [
        { key: "studio", label: "Studio", href: "/create", population: "my_drafts" },
        { key: "paths", label: "Path Builder", href: "/create/paths", population: "my_authored_paths" },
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

const release1 = {
  id: "release-1",
  course_id: "course-1",
  title: "Photosynthesis Basics",
  description: "A short seeded course for the activity drawer evidence.",
  release_number: 1,
  content_hash: "seed-hash-1",
  published_at: "2026-12-01T00:00:00Z",
  modules: [
    {
      id: "module-1",
      title: "Lesson 1",
      position: 0,
      lessons: [
        {
          id: LESSON_ID,
          title: "Lesson 1: How Plants Make Food",
          position: 0,
          blocks: [
            {
              id: "block-1",
              type: "rich_text",
              data: { markdown: "Plants make their own food by photosynthesis." },
            },
          ],
        },
      ],
    },
  ],
};

const lessonReader = {
  enrollment_id: ENROLLMENT,
  release_id: "release-1",
  lesson: {
    id: LESSON_ID,
    title: "Lesson 1: How Plants Make Food",
    position: 0,
    blocks: [
      {
        id: "block-1",
        type: "rich_text",
        data: { markdown: "Plants make their own food by photosynthesis." },
      },
    ],
  },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

const enrollment1 = {
  id: ENROLLMENT,
  release_id: "release-1",
  course_id: "course-1",
  learner_id: "user-1",
  status: "active",
  resume_lesson_id: LESSON_ID,
  completed_lesson_ids: [],
  progress_percent: 40,
  current_lesson_id: LESSON_ID,
  current_lesson_title: "Lesson 1: How Plants Make Food",
  module_title: "Lesson 1",
  percent: 40,
  last_activity_at: "2026-12-20T07:00:00Z",
  counts: { modules: 1, lessons: 1, assessments: 0 },
};

const goal1 = {
  id: "goal-1",
  title: "Finish Photosynthesis Basics",
  enrollment_id: ENROLLMENT,
  target_date: "2026-12-30",
  priority: 1,
  revision: 1,
  status: "active",
  progress: { done: 0, total: 2 },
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

const activitySessions = [
  {
    id: CHAT_CONVERSATION,
    mode: "chat",
    surface: "home_chat",
    title: "What should I study today?",
    status: "succeeded",
    started_at: "2026-12-20T07:12:59.411919+00:00",
    last_at: "2026-12-20T07:14:51.415540+00:00",
    counts: { turns: 2, events: 7, tools: 1, errors: 0, subagents: 0 },
    course_id: null,
    lesson_id: null,
    block_id: null,
    active_task_id: null,
  },
  {
    id: LESSON_CONVERSATION,
    mode: "teach",
    surface: "learner_chat",
    title: "Lesson 1: How Plants Make Food",
    status: "succeeded",
    started_at: "2026-12-19T09:35:40.514369+00:00",
    last_at: "2026-12-19T09:35:48.972024+00:00",
    counts: { turns: 1, events: 6, tools: 1, errors: 0, subagents: 0 },
    course_id: "course-1",
    lesson_id: LESSON_ID,
    block_id: null,
    active_task_id: null,
  },
];

const activityEvents = {
  [CHAT_CONVERSATION]: {
    events: [
      {
        task_id: CHAT_TASK,
        seq: 1,
        type: "run.started",
        payload: { mode: "chat", task_type: "home_chat", model: "seed-model", engine: "deepagents" },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:13:15.712000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 2,
        type: "input",
        payload: { kind: "message", text: "What should I study today?" },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:13:15.720000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 3,
        type: "tool_call",
        payload: { name: "quiz.present", label: "Using quiz.present", args: "Lesson 1", kind: "other", call_id: "seed-1" },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:14:01.536000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 4,
        type: "tool_result",
        payload: { ok: false, name: "quiz.present", call_id: "seed-1", summary: "Could not complete", duration_ms: 0 },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:14:01.540000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 5,
        type: "content",
        payload: { text: "Here is a quiz card for Lesson 1: How Plants Make Food." },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:14:40.000000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 6,
        type: "model.call",
        payload: { model: "seed-model", tokens_total: 1200, cost_usd: 0.001, duration_ms: 800 },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:14:45.000000+00:00",
      },
      {
        task_id: CHAT_TASK,
        seq: 7,
        type: "run.finished",
        payload: { status: "ok", duration_ms: 9500, tokens: 1200, cost_usd: 0.001 },
        span_id: CHAT_TASK,
        parent_span_id: null,
        created_at: "2026-12-20T07:14:51.415000+00:00",
      },
    ],
    next_cursor: null,
    truncated: false,
    total: 7,
  },
  [LESSON_CONVERSATION]: {
    events: [
      {
        task_id: LESSON_TASK,
        seq: 1,
        type: "run.started",
        payload: { mode: "teach", task_type: "learner_chat", model: "seed-model", engine: "deepagents" },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:40.600000+00:00",
      },
      {
        task_id: LESSON_TASK,
        seq: 2,
        type: "model.call",
        payload: { model: "seed-model", tokens_total: 800, cost_usd: 0.0005, duration_ms: 600 },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:41.600000+00:00",
      },
      {
        task_id: LESSON_TASK,
        seq: 3,
        type: "tool_call",
        payload: { name: "outline.read", label: "Reading the course outline", args: "", kind: "read", call_id: "seed-2" },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:42.000000+00:00",
      },
      {
        task_id: LESSON_TASK,
        seq: 4,
        type: "tool_result",
        payload: { ok: true, name: "outline.read", call_id: "seed-2", summary: "Outline read", duration_ms: 12 },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:42.020000+00:00",
      },
      {
        task_id: LESSON_TASK,
        seq: 5,
        type: "content",
        payload: { text: "Lesson 1 reply from the tutor." },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:48.500000+00:00",
      },
      {
        task_id: LESSON_TASK,
        seq: 6,
        type: "run.finished",
        payload: { status: "ok", duration_ms: 8200, tokens: 800, cost_usd: 0.0005 },
        span_id: LESSON_TASK,
        parent_span_id: null,
        created_at: "2026-12-19T09:35:48.972000+00:00",
      },
    ],
    next_cursor: null,
    truncated: false,
    total: 6,
  },
};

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
        enrollments: pageOf([enrollment1]),
        mastery: [
          { topic: "Photosynthesis", level: "developing", score: 0.55 },
          { topic: "Plant cells", level: "strong", score: 0.9 },
        ],
        goals: pageOf([goal1]),
        recommendations: [{ kind: "lesson", ref: LESSON_ID, reason: "Practise photosynthesis next." }],
        courses: pageOf([
          {
            id: "course-1",
            title: "Photosynthesis Basics",
            creator_display_name: "Alex Carter",
            module_count: 1,
            enrolled: true,
            grant_source: "enrolled",
            release_id: "release-1",
          },
        ]),
        profile: {
          revision: 1,
          availability: [{ date: "2026-12-20", minutes: 30 }],
          preferences: { time_zone: "UTC" },
        },
        ratings: { items: [] },
        releases: { "release-1": release1 },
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
  if (pathname === "/api/v1/mastery/topics") {
    return {
      status: 200,
      body: [
        { topic: "Photosynthesis", level: "developing", score: 0.55 },
        { topic: "Plant cells", level: "strong", score: 0.9 },
      ],
    };
  }
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([goal1]) };
  if (pathname === "/api/v1/recommendations") {
    return { status: 200, body: [{ kind: "lesson", ref: LESSON_ID, reason: "Practise photosynthesis next." }] };
  }
  if (pathname === "/api/v1/courses/accessible") {
    return {
      status: 200,
      body: pageOf([
        {
          id: "course-1",
          title: "Photosynthesis Basics",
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
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}`) return { status: 200, body: enrollment1 };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/lessons/${LESSON_ID}`) {
    return { status: 200, body: lessonReader };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/attempts`) {
    return { status: 200, body: { items: [], next_cursor: null } };
  }
  if (pathname.startsWith(`/api/v1/enrollments/${ENROLLMENT}/notes/`)) {
    const blockId = decodeURIComponent(pathname.split("/").pop() || "block-1");
    return {
      status: 200,
      body: {
        enrollment_id: ENROLLMENT,
        block_id: blockId,
        text: "",
        reflection: "",
        bookmarked: false,
        updated_at: null,
      },
    };
  }
  if (pathname === "/api/v1/learning-profile") {
    return {
      status: 200,
      body: {
        revision: 1,
        availability: [{ date: "2026-12-20", minutes: 30 }],
        preferences: { time_zone: "UTC" },
      },
    };
  }
  if (pathname === "/api/v1/releases/release-1") return { status: 200, body: release1 };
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
    return {
      status: 200,
      body: {
        items: [
          {
            id: CHAT_CONVERSATION,
            created_at: "2026-12-20T07:12:59.411919+00:00",
            last_message_at: "2026-12-20T07:14:51.415540+00:00",
            title: "What should I study today?",
            turns: 2,
          },
          {
            id: LESSON_CONVERSATION,
            created_at: "2026-12-19T09:35:40.514369+00:00",
            last_message_at: "2026-12-19T09:35:48.972024+00:00",
            title: "Lesson 1: How Plants Make Food",
            turns: 1,
          },
        ],
      },
    };
  }
  if (pathname === `/api/v1/agent/conversations/${CHAT_CONVERSATION}`) {
    return {
      status: 200,
      body: {
        id: CHAT_CONVERSATION,
        course_id: null,
        conversation_model: null,
        messages: [
          { role: "user", content: "What should I study today?" },
          { role: "assistant", content: "Let's start with Lesson 1: How Plants Make Food." },
        ],
      },
    };
  }
  if (pathname === `/api/v1/agent/conversations/${LESSON_CONVERSATION}`) {
    return {
      status: 200,
      body: {
        id: LESSON_CONVERSATION,
        course_id: "course-1",
        conversation_model: null,
        messages: [{ role: "assistant", content: "Lesson 1 reply from the tutor." }],
      },
    };
  }
  if (pathname === `/api/v1/agent/lesson-threads/${ENROLLMENT}/${LESSON_ID}`) {
    return { status: 200, body: { conversation_id: LESSON_CONVERSATION, turns: [] } };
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

function makeState(options = {}) {
  return {
    phase: "page",
    failEvents: Boolean(options.failEvents),
    emptyEvents: Boolean(options.emptyEvents),
    failSessions: Boolean(options.failSessions),
    requests: [],
    unseededCalls: [],
    consoleErrors: [],
    pageErrors: [],
  };
}

async function attachRoute(page, state) {
  page.on("console", (message) => {
    if (message.type() === "error") {
      state.consoleErrors.push({
        phase: state.phase,
        text: message.text(),
        url: message.location()?.url ?? null,
      });
    }
  });
  page.on("pageerror", (error) => state.pageErrors.push({ phase: state.phase, text: String(error) }));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    let status = 200;
    let body = {};
    let contentType = "application/json";
    if (pathname === "/api/v1/auth/session") {
      body = signedSession;
    } else if (pathname === "/api/v1/ui/context") {
      body = uiContext;
    } else if (pathname === "/api/v1/agent/activity/sessions") {
      if (state.failSessions) {
        status = 404;
        body = { code: "not_found", message: "Not found", details: {}, request_id: "seed-sessions-404" };
      } else {
        body = { sessions: activitySessions, next_cursor: null };
      }
    } else if (/^\/api\/v1\/agent\/activity\/sessions\/[^/]+\/events$/.test(pathname)) {
      const sessionId = pathname.split("/")[6];
      if (state.failEvents) {
        status = 404;
        body = { code: "not_found", message: "Not found", details: {}, request_id: "seed-events-404" };
      } else if (state.emptyEvents) {
        body = { events: [], next_cursor: null, truncated: false, total: 0 };
      } else {
        body = activityEvents[sessionId] ?? { events: [], next_cursor: null, truncated: false, total: 0 };
      }
    } else if (pathname.startsWith("/api/v1/agent/tasks/") && pathname.endsWith("/stream")) {
      contentType = "text/event-stream";
      body = 'event: stream_done\ndata: {"next_seq": 7}\n\n';
    } else {
      const seeded = seedResponse(pathname);
      if (!seeded) {
        state.unseededCalls.push({ phase: state.phase, method, path: `${pathname}${url.search}` });
        body = {};
      } else {
        status = seeded.status;
        body = seeded.body;
      }
    }
    state.requests.push({
      phase: state.phase,
      method,
      path: pathname,
      search: url.search,
      status,
    });
    await route.fulfill({
      status,
      contentType,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  });
}

async function openSignedIn(browser, viewport, baseUrl, route, options = {}) {
  const state = makeState(options);
  const context = await browser.newContext({ viewport, colorScheme: "light", timezoneId: "UTC" });
  const page = await context.newPage();
  await attachRoute(page, state);
  const response = await page.goto(`${baseUrl}${route}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(options.wait ?? 700);
  return { context, page, state, status: response?.status() ?? 0 };
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      role: el.getAttribute("role"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 100),
      insideDialog: Boolean(el.closest('[role="dialog"]')),
    };
  });
}

function pageMetrics(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    dialogs: document.querySelectorAll('[role="dialog"]').length,
  }));
}

function requestSummary(state, phase) {
  return state.requests
    .filter((entry) => entry.phase === phase)
    .map((entry) => `${entry.method} ${entry.path}${entry.search} -> ${entry.status}`);
}

function hasForbiddenDrawerCall(state) {
  return state.requests.some(
    (entry) =>
      (entry.path.startsWith("/api/v1/agent/tasks/") && entry.path.endsWith("/events")) ||
      /^\/api\/v1\/agent\/courses\/[^/]+\/build$/.test(entry.path) &&
        [CHAT_CONVERSATION, LESSON_CONVERSATION].includes(entry.path.split("/")[5]),
  );
}

async function runDrawerFlow(browser, viewport, baseUrl, viewportName) {
  const { context, page, state, status } = await openSignedIn(browser, viewport, baseUrl, "/learn/today");
  const failures = [];
  const activityButton = page.getByRole("button", { name: "Activity" });
  await activityButton.waitFor({ state: "visible", timeout: 20000 });
  const pageShot = `drawer-page-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, pageShot) });

  state.phase = "drawer-chat";
  const chatEventsResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/agent/activity/sessions/${CHAT_CONVERSATION}/events`) &&
      response.request().method() === "GET",
    { timeout: 15000 },
  );
  await activityButton.focus();
  const focusBeforeOpen = await describeActive(page);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Agent activity" });
  await dialog.waitFor({ state: "visible", timeout: 15000 });
  const chatEventsStatus = (await chatEventsResponse).status();
  const tree = dialog.getByRole("tree", { name: "Events" });
  await tree.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(400);
  const chatText = await dialog.innerText();
  const chatRows = await tree.getByRole("treeitem").count();
  const chatBreadcrumb = (await dialog.locator("p").first().innerText()).trim();
  const chatShot = `drawer-chat-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, chatShot) });
  const chatMetrics = await pageMetrics(page);
  if (chatEventsStatus !== 200) failures.push(`${viewportName} chat events status ${chatEventsStatus}`);
  if (chatText.includes("Could not load the activity") || chatText.includes("Try again")) {
    failures.push(`${viewportName} chat drawer shows error state`);
  }
  if (!chatText.includes("What should I study today?")) {
    failures.push(`${viewportName} chat drawer missing conversation title`);
  }
  if (chatRows < 4) failures.push(`${viewportName} chat tree has ${chatRows} rows`);
  if (!chatBreadcrumb.includes("chat") || !chatBreadcrumb.includes("What should I study today?")) {
    failures.push(`${viewportName} chat breadcrumb unexpected: ${chatBreadcrumb}`);
  }
  if (chatMetrics.horizontalOverflow) failures.push(`${viewportName} chat drawer horizontal overflow`);
  if (state.pageErrors.length) failures.push(`${viewportName} page errors: ${state.pageErrors.length}`);
  if (hasForbiddenDrawerCall(state)) failures.push(`${viewportName} forbidden legacy drawer call`);

  const select = dialog.getByRole("combobox", { name: "History" });
  await select.waitFor({ state: "visible", timeout: 5000 });
  state.phase = "drawer-switch";
  const lessonEventsResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/agent/activity/sessions/${LESSON_CONVERSATION}/events`) &&
      response.request().method() === "GET",
    { timeout: 15000 },
  );
  await select.selectOption(LESSON_CONVERSATION);
  const selectedAfterSwitch = await select.inputValue();
  const lessonEventsStatus = (await lessonEventsResponse).status();
  await page.waitForFunction(
    () => document.body.innerText.includes("teach › Lesson 1: How Plants Make Food"),
    { timeout: 10000 },
  );
  await page.waitForFunction(
    () => document.body.innerText.includes("outline.read") || document.body.innerText.includes("Lesson 1 reply from the tutor."),
    { timeout: 10000 },
  );
  await page.waitForTimeout(300);
  const lessonText = await dialog.innerText();
  const lessonRows = await tree.getByRole("treeitem").count();
  const lessonShot = `drawer-switched-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, lessonShot) });
  if (lessonEventsStatus !== 200) failures.push(`${viewportName} lesson events status ${lessonEventsStatus}`);
  if (lessonText.includes("Could not load the activity") || lessonText.includes("Try again")) {
    failures.push(`${viewportName} lesson drawer shows error state`);
  }
  if (!lessonText.includes("Lesson 1: How Plants Make Food")) {
    failures.push(`${viewportName} switched drawer missing lesson session title`);
  }
  if (lessonRows < 4) failures.push(`${viewportName} lesson tree has ${lessonRows} rows`);
  if (hasForbiddenDrawerCall(state)) failures.push(`${viewportName} forbidden legacy call after switch`);

  // Pointer detail open on the lesson session: detail pane shows the selected event.
  state.phase = "drawer-detail";
  const outlineRow = tree.getByRole("treeitem").filter({ hasText: /outline\.read|Reading the course outline/i }).first();
  const detailRow = (await outlineRow.count()) > 0 ? outlineRow : tree.getByRole("treeitem").first();
  await detailRow.click();
  const detail = dialog.getByRole("complementary", { name: "Detail" });
  await detail.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(200);
  const detailText = await detail.innerText();
  const detailShot = `drawer-detail-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, detailShot) });
  if (!detailText.includes("Detail") && detailText.length < 10) failures.push(`${viewportName} detail empty`);
  if (detailText.includes("Select an event to see its detail")) {
    failures.push(`${viewportName} detail pane still shows placeholder`);
  }

  // Close the pointer-opened detail before the keyboard path. Below `lg` the
  // detail is a second screen that hides the tree, so closing it is required
  // before row focus and ArrowDown navigation.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const drawerOpenAfterPointerDetailEscape = await dialog.isVisible().catch(() => false);
  if (!drawerOpenAfterPointerDetailEscape) {
    failures.push(`${viewportName} Escape on pointer detail closed the whole drawer`);
  }
  if (viewport.width < 1024) {
    await tree.waitFor({ state: "visible", timeout: 5000 });
  }

  // Keyboard path: session picker via keyboard, row navigation + Right opens detail, Escape closes detail then drawer, focus returns.
  state.phase = "keyboard";
  const keyboardResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/agent/activity/sessions/${CHAT_CONVERSATION}/events`) &&
      response.request().method() === "GET",
    { timeout: 15000 },
  );
  await select.focus();
  await page.keyboard.press("ArrowUp");
  await keyboardResponse;
  await page.waitForFunction(
    () => document.body.innerText.includes("chat › What should I study today?"),
    { timeout: 10000 },
  );
  const switchedByKeyboard = await select.inputValue();
  if (switchedByKeyboard !== CHAT_CONVERSATION) {
    failures.push(`${viewportName} keyboard picker did not switch to chat (${switchedByKeyboard})`);
  }
  await page.waitForTimeout(300);
  const firstRow = tree.getByRole("treeitem").first();
  await firstRow.focus();
  await page.keyboard.press("ArrowDown");
  const selectedAfterDown = await tree.locator('[role="treeitem"][aria-selected="true"]').count();
  await page.keyboard.press("ArrowRight");
  await detail.waitFor({ state: "visible", timeout: 5000 });
  const detailAfterRight = await detail.innerText();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const drawerStillOpenAfterDetailEscape = await dialog.isVisible().catch(() => false);
  const detailHiddenAfterEscape = await page.locator('[role="dialog"] [aria-label="Detail"]').last().evaluate(
    (node) => {
      const wrapper = node.parentElement;
      return !wrapper || wrapper.className.includes("hidden") || !wrapper.className.includes("lg:block");
    },
  ).catch(() => true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForTimeout(150);
  const focusAfterClose = await describeActive(page);
  if (selectedAfterDown < 1) failures.push(`${viewportName} ArrowDown did not select a row`);
  if (!detailAfterRight) failures.push(`${viewportName} ArrowRight detail empty`);
  if (!drawerStillOpenAfterDetailEscape) failures.push(`${viewportName} first Escape closed drawer instead of detail`);
  if (viewport.width < 1024 && !detailHiddenAfterEscape) {
    failures.push(`${viewportName} detail did not hide on Escape`);
  }
  if (focusAfterClose?.ariaLabel !== "Activity") {
    failures.push(`${viewportName} focus did not return to Activity: ${JSON.stringify(focusAfterClose)}`);
  }

  // Reopen to prove Tab stays inside the dialog and Escape still returns focus.
  await activityButton.focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  await tree.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(250);
  const focusOnOpen = await describeActive(page);
  const tabStops = [focusOnOpen];
  for (let i = 0; i < 7; i += 1) {
    await page.keyboard.press("Tab");
    tabStops.push(await describeActive(page));
  }
  const tabStayedInside = tabStops.every((stop) => stop?.insideDialog === true);
  if (!focusOnOpen?.insideDialog) failures.push(`${viewportName} focus did not move into dialog on open`);
  if (!tabStayedInside) failures.push(`${viewportName} Tab escaped the dialog focus trap`);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForTimeout(150);
  const focusAfterSecondClose = await describeActive(page);
  if (focusAfterSecondClose?.ariaLabel !== "Activity") {
    failures.push(`${viewportName} focus did not return after second close`);
  }

  const result = {
    viewport,
    viewportName,
    status,
    pageScreenshot: `screenshots/${pageShot}`,
    chat: {
      screenshot: `screenshots/${chatShot}`,
      eventsStatus: chatEventsStatus,
      breadcrumb: chatBreadcrumb,
      rows: chatRows,
      textHasTitle: chatText.includes("What should I study today?"),
      showsError: chatText.includes("Could not load the activity") || chatText.includes("Try again"),
      metrics: chatMetrics,
      requests: requestSummary(state, "drawer-chat"),
    },
    switched: {
      screenshot: `screenshots/${lessonShot}`,
      eventsStatus: lessonEventsStatus,
      rows: lessonRows,
      showsError: lessonText.includes("Could not load the activity") || lessonText.includes("Try again"),
      requests: requestSummary(state, "drawer-switch"),
      selectedValue: selectedAfterSwitch,
    },
    detail: {
      screenshot: `screenshots/${detailShot}`,
      textPreview: detailText.trim().replace(/\s+/g, " ").slice(0, 180),
      requests: requestSummary(state, "drawer-detail"),
    },
    keyboard: {
      focusBeforeOpen,
      focusOnOpen,
      tabStops,
      tabStayedInside,
      switchedByKeyboard,
      selectedAfterDown: selectedAfterDown > 0,
      detailOpenedByRight: Boolean(detailAfterRight),
      drawerStillOpenAfterDetailEscape,
      detailHiddenAfterEscape,
      focusAfterClose,
      focusAfterSecondClose,
      requests: requestSummary(state, "keyboard"),
    },
    allRequests: state.requests.map((entry) => ({
      phase: entry.phase,
      method: entry.method,
      path: `${entry.path}${entry.search}`,
      status: entry.status,
    })),
    unseededCalls: state.unseededCalls,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    forbiddenLegacyCalls: state.requests.filter(
      (entry) =>
        (entry.path.startsWith("/api/v1/agent/tasks/") && entry.path.endsWith("/events")) ||
        /^\/api\/v1\/agent\/courses\/[^/]+\/build$/.test(entry.path) &&
          [CHAT_CONVERSATION, LESSON_CONVERSATION].includes(entry.path.split("/")[5]),
    ),
    failures,
    ok: failures.length === 0 && state.pageErrors.length === 0 && state.unseededCalls.length === 0,
  };
  await context.close();
  return result;
}

async function runErrorState(browser, viewport, baseUrl, viewportName, mode) {
  const failEvents = mode === "error-404";
  const { context, page, state, status } = await openSignedIn(browser, viewport, baseUrl, "/learn/today", {
    failEvents,
    emptyEvents: mode === "empty",
  });
  const failures = [];
  const activityButton = page.getByRole("button", { name: "Activity" });
  await activityButton.waitFor({ state: "visible", timeout: 20000 });
  state.phase = mode;
  const eventsResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/agent/activity/sessions/${CHAT_CONVERSATION}/events`) &&
      response.request().method() === "GET",
    { timeout: 15000 },
  );
  await activityButton.click();
  const dialog = page.getByRole("dialog", { name: "Agent activity" });
  await dialog.waitFor({ state: "visible", timeout: 15000 });
  const eventsStatus = (await eventsResponse).status();
  await page.waitForTimeout(500);
  const text = await dialog.innerText();
  let retryRepeated = null;
  if (mode === "error-404") {
    if (!text.includes("Could not load the activity")) failures.push(`${viewportName} 404 missing error title`);
    if (!text.includes("Try again")) failures.push(`${viewportName} 404 missing Try again`);
    const retryResponse = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/v1/agent/activity/sessions/${CHAT_CONVERSATION}/events`) &&
        response.request().method() === "GET",
      { timeout: 10000 },
    );
    await dialog.getByRole("button", { name: "Try again" }).click();
    const retryStatus = (await retryResponse).status();
    retryRepeated = retryStatus === 404;
    if (!retryRepeated) failures.push(`${viewportName} retry did not repeat 404 (${retryStatus})`);
  } else {
    if (!text.includes("Nothing recorded for this task yet")) {
      failures.push(`${viewportName} empty state missing empty message`);
    }
    if (text.includes("Could not load the activity")) failures.push(`${viewportName} empty state showed error`);
  }
  if (hasForbiddenDrawerCall(state)) failures.push(`${viewportName} ${mode} forbidden legacy call`);
  if (state.pageErrors.length) failures.push(`${viewportName} ${mode} page errors`);
  const shot = `drawer-${mode}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot) });
  const metrics = await pageMetrics(page);
  if (metrics.horizontalOverflow) failures.push(`${viewportName} ${mode} horizontal overflow`);
  const result = {
    viewport,
    viewportName,
    mode,
    status,
    screenshot: `screenshots/${shot}`,
    eventsStatus,
    retryRepeated,
    textPreview: text.trim().replace(/\s+/g, " ").slice(0, 220),
    metrics,
    requests: requestSummary(state, mode),
    unseededCalls: state.unseededCalls,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    forbiddenLegacyCalls: hasForbiddenDrawerCall(state),
    failures,
    ok: failures.length === 0 && state.pageErrors.length === 0,
  };
  await context.close();
  return result;
}

async function runLessonSurface(browser, viewport, baseUrl, viewportName) {
  const { context, page, state, status } = await openSignedIn(
    browser,
    viewport,
    baseUrl,
    `/learn/courses/${ENROLLMENT}/lessons/${LESSON_ID}?mode=tutor`,
    { wait: 900 },
  );
  const failures = [];
  const entry = page.getByRole("button", { name: "Open agent activity" }).first();
  const entryVisible = await entry.isVisible().catch(() => false);
  if (!entryVisible) {
    failures.push(`${viewportName} lesson activity entry not visible`);
    const result = {
      viewport,
      viewportName,
      status,
      entryVisible,
      requests: state.requests.map((entry) => `${entry.phase} ${entry.method} ${entry.path}${entry.search} -> ${entry.status}`),
      unseededCalls: state.unseededCalls,
      consoleErrors: state.consoleErrors,
      pageErrors: state.pageErrors,
      failures,
      ok: false,
    };
    await context.close();
    return result;
  }
  state.phase = "lesson-drawer";
  const eventsResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/agent/activity/sessions/${CHAT_CONVERSATION}/events`) &&
      response.request().method() === "GET",
    { timeout: 15000 },
  );
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "Agent activity" });
  await dialog.waitFor({ state: "visible", timeout: 15000 });
  const eventsStatus = (await eventsResponse).status();
  const tree = dialog.getByRole("tree", { name: "Events" });
  await tree.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(300);
  const text = await dialog.innerText();
  if (eventsStatus !== 200) failures.push(`${viewportName} lesson surface events status ${eventsStatus}`);
  if (text.includes("Could not load the activity") || text.includes("Try again")) {
    failures.push(`${viewportName} lesson surface drawer shows error`);
  }
  if (hasForbiddenDrawerCall(state)) failures.push(`${viewportName} lesson surface forbidden legacy call`);
  const shot = `drawer-lesson-surface-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot) });
  const metrics = await pageMetrics(page);
  if (metrics.horizontalOverflow) failures.push(`${viewportName} lesson surface horizontal overflow`);
  const result = {
    viewport,
    viewportName,
    route: `/learn/courses/${ENROLLMENT}/lessons/${LESSON_ID}?mode=tutor`,
    status,
    entryVisible,
    screenshot: `screenshots/${shot}`,
    eventsStatus,
    rows: await tree.getByRole("treeitem").count(),
    showsError: text.includes("Could not load the activity") || text.includes("Try again"),
    metrics,
    requests: requestSummary(state, "lesson-drawer"),
    unseededCalls: state.unseededCalls,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    forbiddenLegacyCalls: hasForbiddenDrawerCall(state),
    failures,
    ok: failures.length === 0 && state.pageErrors.length === 0 && state.unseededCalls.length === 0,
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
        PLATFORM_AGENT_ACTIVITY_ENABLED: "true",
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
      headless: true,
      seedMode:
        "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or real owner data contacted. Activity routes mocked as enabled (PLATFORM_AGENT_ACTIVITY_ENABLED=true in server env).",
      viewports: {
        desktop: { width: 1440, height: 900 },
        mobile: { width: 390, height: 844 },
      },
      flows: {},
      errors: {},
      empty: {},
      lessonSurface: {},
      failures: [],
    };

    for (const [viewportName, viewport] of Object.entries(results.viewports)) {
      const flow = await runDrawerFlow(browser, viewport, baseUrl, viewportName);
      results.flows[viewportName] = flow;
      if (!flow.ok) results.failures.push(`${viewportName} drawer flow: ${flow.failures.join("; ")}`);
      const errorState = await runErrorState(browser, viewport, baseUrl, viewportName, "error-404");
      results.errors[viewportName] = errorState;
      if (!errorState.ok) results.failures.push(`${viewportName} error: ${errorState.failures.join("; ")}`);
      const emptyState = await runErrorState(browser, viewport, baseUrl, viewportName, "empty");
      results.empty[viewportName] = emptyState;
      if (!emptyState.ok) results.failures.push(`${viewportName} empty: ${emptyState.failures.join("; ")}`);
      const lessonSurface = await runLessonSurface(browser, viewport, baseUrl, viewportName);
      results.lessonSurface[viewportName] = lessonSurface;
      if (!lessonSurface.ok) {
        results.failures.push(`${viewportName} lesson surface: ${lessonSurface.failures.join("; ")}`);
      }
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify(
        {
          serverPid: results.serverPid,
          port: results.port,
          failures: results.failures,
          flows: Object.fromEntries(
            Object.entries(results.flows).map(([name, flow]) => [
              name,
              {
                ok: flow.ok,
                chatRows: flow.chat.rows,
                chatEventsStatus: flow.chat.eventsStatus,
                switchedRows: flow.switched.rows,
                switchedEventsStatus: flow.switched.eventsStatus,
                keyboard: {
                  tabStayedInside: flow.keyboard.tabStayedInside,
                  switchedByKeyboard: flow.keyboard.switchedByKeyboard,
                  focusAfterClose: flow.keyboard.focusAfterClose?.ariaLabel,
                },
                forbiddenLegacyCalls: flow.forbiddenLegacyCalls.length,
                unseededCalls: flow.unseededCalls,
                consoleErrors: flow.consoleErrors.length,
                pageErrors: flow.pageErrors.length,
              },
            ]),
          ),
          errors: Object.fromEntries(
            Object.entries(results.errors).map(([name, value]) => [
              name,
              { ok: value.ok, eventsStatus: value.eventsStatus, retryRepeated: value.retryRepeated },
            ]),
          ),
          empty: Object.fromEntries(
            Object.entries(results.empty).map(([name, value]) => [name, { ok: value.ok, eventsStatus: value.eventsStatus }]),
          ),
          lessonSurface: Object.fromEntries(
            Object.entries(results.lessonSurface).map(([name, value]) => [
              name,
              { ok: value.ok, entryVisible: value.entryVisible, eventsStatus: value.eventsStatus, rows: value.rows },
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
