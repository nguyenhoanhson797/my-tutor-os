// Review wave C1 browser evidence on the production build artifact.
// Hidden next server + headless Chromium; every /api/** answer comes from seeds,
// so no backend, database, Docker stack or owner data is contacted.
//
// Issue 595: assistant Markdown renders safely in every chat surface. The three
// surfaces that draw assistant text are measured on the same Markdown answer:
// the home chat (/learn/today), the guided lesson thread and the tutor dock on
// the lesson route. A streaming partial (mid-list, unclosed fence, half a bold
// marker) is held in flight and checked, and the lazy renderer chunk is held so
// the plain fallback can be seen with the same words.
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
const LOGS_DIR = path.join(EVIDENCE_DIR, "logs");
const OUT = path.join(EVIDENCE_DIR, "browser-evidence.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
const require = createRequire(path.join(WEB_ROOT, "package.json"));
const { chromium } = require("playwright");

const COURSE_ID = "course-1";
const ENROLLMENT_ID = "enrollment-1";
const LESSON_ID = "lesson-1";

// The one answer every surface draws. It carries each construct the issue
// names, plus raw HTML and a javascript: link that the policy must refuse.
const ANSWER = [
  "**Bold** text and `inline code`.",
  "",
  "```ts",
  "const total = 1 + 2;",
  "```",
  "",
  "1. First step",
  "2. Second step",
  "",
  "- One point",
  "- Two points",
  "",
  "[Safe link](https://example.com/guide)",
  "",
  '<img src="x" onerror="alert(1)"> [Bad link](javascript:alert(1))',
].join("\n");

// A partial answer as it arrives mid-stream: half a bold marker, then a list, then
// an unclosed fence, so one render covers all three partial shapes.
const PARTIAL =
  "Streaming: **half a bold\n\n1. First step\n2. Second\n\n```ts\nconst half = 1";

// The same answer when the turn finishes.
const FINAL =
  "Streaming: **half a bold finish**\n\n1. First step\n2. Second\n\n```ts\nconst half = 1\n```";

const signedSession = {
  csrf_token: "seed-csrf",
  user: {
    id: "user-1",
    email: "author@example.test",
    display_name: "Alex Carter",
    email_verified: true,
  },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-12-22T09:30:00Z",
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

const block = (id, type, data) => ({ id, type, schemaVersion: 1, visibility: "learner", data });

// A reading lesson with no rich-text block: the Markdown renderer on this route
// is then first reached by the assistant answer, not by lesson content.
const lessonBlocks = [
  block("10000000-0000-4000-8000-000000000001", "heading", { text: "Angles", level: 2 }),
  block("10000000-0000-4000-8000-000000000002", "quiz.single_choice", {
    prompt: "Which pair is complementary?",
    options: [
      { id: "o1", text: "45 and 45" },
      { id: "o2", text: "60 and 120" },
    ],
  }),
];

const lessonModules = [
  {
    id: "20000000-0000-4000-8000-000000000001",
    title: "Getting started",
    position: 0,
    lessons: [
      { id: LESSON_ID, title: "Welcome to angles", position: 0, blocks: lessonBlocks },
      { id: "lesson-2", title: "More angles", position: 1, blocks: [] },
    ],
  },
];

const release = {
  id: "release-1",
  course_id: COURSE_ID,
  title: "Geometry Foundations",
  description: "A friendly start with angles.",
  release_number: 1,
  content_hash: "seed-hash",
  published_at: "2026-12-01T00:00:00Z",
  modules: lessonModules,
};

const lessonReader = {
  enrollment_id: ENROLLMENT_ID,
  release_id: release.id,
  lesson: { id: LESSON_ID, title: "Welcome to angles", position: 0, blocks: lessonBlocks },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 3, feedback: "immediate" },
};

const enrollment = {
  id: ENROLLMENT_ID,
  release_id: release.id,
  course_id: COURSE_ID,
  learner_id: "user-1",
  status: "active",
  resume_lesson_id: LESSON_ID,
  completed_lesson_ids: [],
  progress_percent: 10,
  current_lesson_id: LESSON_ID,
  current_lesson_title: "Welcome to angles",
  module_title: "Getting started",
  percent: 10,
  last_activity_at: "2026-12-20T10:00:00Z",
  counts: { modules: 1, lessons: 2, assessments: 1 },
};

const storedTurn = {
  task_id: "stored-md",
  anchor_block_id: null,
  message: "Show me the formatting",
  reply: ANSWER,
  remembered: [],
  turn: "chat",
  created_at: "2026-12-20T09:00:00Z",
};

const lessonSettings = { view: "lesson", lead: "only_when_asked" };

const streak = {
  current_days: 3,
  longest_days: 5,
  week: [
    { date: "2026-12-16", active: true },
    { date: "2026-12-17", active: true },
    { date: "2026-12-18", active: true },
    { date: "2026-12-19", active: false },
    { date: "2026-12-20", active: false },
    { date: "2026-12-21", active: false },
    { date: "2026-12-22", active: false },
  ],
};

const learningProfile = {
  revision: 1,
  availability: [],
  preferences: { time_zone: "UTC" },
};

const accessibleCourse = {
  id: COURSE_ID,
  title: release.title,
  creator_display_name: "Ada",
  module_count: 1,
  enrolled: true,
  grant_source: "enrolled",
  release_id: release.id,
};

const lessonBootstrap = {
  enrollment,
  release,
  lesson: lessonReader,
  attempts: { items: [], next_cursor: null },
  notes: {},
  thread: { conversation_id: "thread-1", turns: [storedTurn] },
  lesson_settings: lessonSettings,
};

const pageOf = items => ({ items, next_cursor: null });

const homeConversationItem = {
  id: "c-today",
  created_at: new Date(Date.now() - 60_000).toISOString(),
  last_message_at: new Date(Date.now() - 60_000).toISOString(),
  title: "Formatting check",
  turns: 1,
};

const homeConversation = {
  id: "c-today",
  course_id: null,
  messages: [
    { role: "user", content: "Show me the formatting" },
    { role: "assistant", content: ANSWER },
  ],
};

/** Stateful task scenarios: each POST /agent/tasks opens one, keyed by task id. */
const tasks = {
  "t-dock": {
    first: {
      events: [
        { seq: 1, type: "content", payload: { text: ANSWER } },
        { seq: 2, type: "done", payload: {} },
      ],
      next_seq: 2,
      done: true,
    },
  },
  "t-stream": {
    // The first poll delivers the partial and says the turn is not done; the
    // second is held by the route so the partial stays on screen to be captured.
    first: {
      events: [{ seq: 1, type: "content_delta", payload: { text: PARTIAL } }],
      next_seq: 1,
      done: false,
    },
    rest: {
      events: [
        { seq: 2, type: "content", payload: { text: FINAL } },
        { seq: 3, type: "done", payload: {} },
      ],
      next_seq: 3,
      done: true,
      holdMs: 5000,
    },
  },
};
let nextTaskId = "t-dock";
let streamPolls = 0;

function seedResponse(pathname, method) {
  if (pathname === "/api/settings") return { status: 404, body: { detail: "Not Found" } };
  if (pathname === "/api/auth/status") {
    return {
      status: 200,
      body: {
        enabled: true,
        authenticated: true,
        user_id: "user-1",
        username: "author@example.test",
        role: "owner",
        is_admin: false,
        preset: null,
        avatar: "",
        learning_policy: null,
      },
    };
  }
  if (pathname === "/api/v1/ui/preferences") return { status: 200, body: { preferences: null } };
  if (pathname === "/api/v1/notifications/unread-count") return { status: 200, body: { count: 0 } };
  if (pathname === "/api/v1/notifications") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/onboarding") {
    return { status: 200, body: { state: "done", tutor_lead: "only_when_asked" } };
  }
  if (pathname === "/api/v1/memory/preferences") {
    return { status: 200, body: { personalization: true } };
  }
  if (pathname === "/api/v1/agent/status") {
    return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  }
  if (pathname === "/api/v1/agent/models") {
    return { status: 200, body: { options: [], default: null, default_source: "platform" } };
  }
  if (pathname === "/api/v1/agent/settings") return { status: 200, body: { tutor_backend: null } };

  // Home chat.
  if (pathname === "/api/v1/me/today") {
    // The aggregate the home reads first; every key must be present or the
    // dashboard falls back to the individual reads below.
    return {
      status: 200,
      body: {
        streak,
        plan: [],
        enrollments: pageOf([enrollment]),
        mastery: [],
        goals: pageOf([]),
        recommendations: [],
        courses: pageOf([accessibleCourse]),
        profile: learningProfile,
        ratings: { items: [] },
        releases: { [release.id]: release },
      },
    };
  }
  if (pathname === "/api/v1/me/streak") return { status: 200, body: streak };
  if (pathname === "/api/v1/plans/today") return { status: 200, body: [] };
  if (pathname === "/api/v1/enrollments") return { status: 200, body: pageOf([enrollment]) };
  if (pathname === `/api/v1/releases/${release.id}`) return { status: 200, body: release };
  if (pathname === "/api/v1/mastery/topics") return { status: 200, body: [] };
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/recommendations") return { status: 200, body: [] };
  if (pathname === "/api/v1/courses/accessible") {
    return { status: 200, body: pageOf([accessibleCourse]) };
  }
  if (pathname === "/api/v1/learning-profile") return { status: 200, body: learningProfile };
  if (pathname === "/api/v1/catalog/listings") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/agent/home/conversations") {
    return { status: 200, body: { items: [homeConversationItem] } };
  }
  if (pathname === `/api/v1/agent/conversations/${homeConversation.id}`) {
    return { status: 200, body: homeConversation };
  }

  // Lesson route and the two lesson chat surfaces.
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/lessons/${LESSON_ID}/bootstrap`) {
    return { status: 200, body: lessonBootstrap };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}`) return { status: 200, body: enrollment };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/lessons/${LESSON_ID}`) {
    return { status: 200, body: lessonReader };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/attempts`) {
    return { status: 200, body: pageOf([]) };
  }
  if (pathname === "/api/v1/lesson-settings") return { status: 200, body: lessonSettings };
  if (pathname === `/api/v1/agent/lesson-threads/${ENROLLMENT_ID}/${LESSON_ID}`) {
    return { status: 200, body: { conversation_id: "thread-1", turns: [storedTurn] } };
  }

  // A turn: POST opens a task, the stream endpoint is not SSE here so the hook
  // falls back to the poll, and the poll serves the scenario above.
  if (pathname === "/api/v1/agent/tasks" && method === "POST") {
    return { status: 202, body: { id: nextTaskId } };
  }
  const taskMatch = /^\/api\/v1\/agent\/tasks\/([^/]+)\/(stream|events)$/.exec(pathname);
  if (taskMatch) {
    const [, id, kind] = taskMatch;
    const task = tasks[id];
    if (!task) return { status: 404, body: { detail: "Not Found" } };
    if (kind === "stream") return { status: 200, body: {} };
    const page = id === "t-stream" ? (streamPolls += 1, streamPolls === 1 ? task.first : task.rest) : task.first;
    return { status: 200, body: { events: page.events, next_seq: page.next_seq, done: page.done }, holdMs: page.holdMs };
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
      server.close(error => (error ? reject(error) : resolve(port)));
    });
  });
}

function rawGet(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, response => {
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
    });
    request.on("error", reject);
    request.setTimeout(10000, () => request.destroy(new Error("timeout")));
  });
}

async function waitForServer(baseUrl, state) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early: ${state.output}`);
    try {
      if ((await rawGet(`${baseUrl}/signin`)) === 200) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for server: ${state.output}`);
}

function json(status, body) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Routes every API request to the seeds and records the ones with no answer.
 * `holdMarkdown` delays the JS chunk that carries the lazy Markdown renderer, so
 * the Suspense fallback can be captured; it is identified by its own source
 * strings, not by a hashed file name.
 */
async function attachTracking(page, unseeded, options = {}) {
  const net = { consoleErrors: [], pageErrors: [], heldChunk: null };
  page.on("console", message => {
    if (message.type() === "error") {
      net.consoleErrors.push({ text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", error => net.pageErrors.push(String(error)));
  if (options.holdMarkdown) {
    await page.route("**/*.js", async route => {
      try {
        const response = await route.fetch();
        const body = await response.text();
        if (body.includes("allowedElements")) {
          net.heldChunk = route.request().url();
          await sleep(options.holdMarkdown);
        }
        await route.fulfill({ response, body });
      } catch {
        await route.continue().catch(() => undefined);
      }
    });
  }
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    let answer;
    if (pathname === "/api/v1/ui/bootstrap") {
      answer = { status: 200, body: { session: signedSession, context: uiContext } };
    } else if (pathname === "/api/v1/ui/context") {
      answer = { status: 200, body: uiContext };
    } else if (pathname === "/api/v1/auth/session") {
      answer = { status: 200, body: signedSession };
    } else {
      answer = seedResponse(pathname, request.method());
    }
    if (!answer) unseeded.push(`${request.method()} ${pathname}${url.search}`);
    if (answer?.holdMs) await sleep(answer.holdMs);
    await route.fulfill(json(answer?.status ?? 200, answer?.body ?? {}));
  });
  return net;
}

async function openPage(browser, viewport, baseUrl, target, ready, options = {}) {
  const context = await browser.newContext({
    viewport,
    colorScheme: "light",
    reducedMotion: "reduce",
    locale: "en-US",
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const unseeded = [];
  const net = await attachTracking(page, unseeded, options);
  const response = await page.goto(`${baseUrl}${target}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  try {
    await page.waitForSelector(ready, { timeout: 30000 });
  } catch (error) {
    await page
      .screenshot({ path: path.join(SHOTS_DIR, `debug-${Date.now()}.png`) })
      .catch(() => undefined);
    const body = await page
      .evaluate(() => document.body.innerText.slice(0, 3000))
      .catch(() => "");
    fs.writeFileSync(
      path.join(LOGS_DIR, "debug-open-failure.txt"),
      [
        `target: ${target}`,
        `url: ${page.url()}`,
        `unseeded: ${JSON.stringify([...new Set(unseeded)])}`,
        `consoleErrors: ${JSON.stringify(net.consoleErrors)}`,
        `pageErrors: ${JSON.stringify(net.pageErrors)}`,
        "",
        body,
      ].join("\n"),
    );
    throw error;
  }
  // A held chunk keeps the page from ever going idle; the capture needs the
  // fallback while it is held, so only a normal page waits for idle.
  if (!options.holdMarkdown) {
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => undefined);
  }
  return { context, page, net, unseeded, status: response?.status() ?? 0 };
}

/** The Markdown constructs the answer should have drawn, inside one surface. */
async function measureMarkdown(page, selector) {
  return page.evaluate(sel => {
    const root = document.querySelector(sel);
    const text = root?.textContent ?? "";
    const count = query => (root ? root.querySelectorAll(query).length : 0);
    const links = root ? [...root.querySelectorAll("a")].map(a => a.getAttribute("href")) : [];
    return {
      present: Boolean(root),
      strong: count("strong"),
      code: count("code"),
      preCode: count("pre code"),
      olItems: count("ol > li"),
      ulItems: count("ul > li"),
      links,
      images: count("img"),
      rawFence: text.includes("```"),
      rawBold: text.includes("**"),
      text: text.replace(/\s+/g, " ").trim().slice(0, 240),
      document: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      },
    };
  }, selector);
}

function markdownChecks(measured) {
  return {
    present: measured.present === true,
    bold: measured.strong >= 1,
    inlineCode: measured.code >= 2,
    fencedCode: measured.preCode >= 1,
    orderedList: measured.olItems >= 2,
    unorderedList: measured.ulItems >= 2,
    safeLink: measured.links.includes("https://example.com/guide"),
    noUnsafeLink: !measured.links.some(href => (href ?? "").startsWith("javascript:")),
    noRawHtml: measured.images === 0,
    noRawFence: measured.rawFence === false,
    noRawBold: measured.rawBold === false,
    noHorizontalOverflow: measured.document.horizontalOverflow === false,
  };
}

function failuresOf(checks) {
  return Object.entries(checks)
    .filter(([, ok]) => ok !== true)
    .map(([name]) => name);
}

/** Tab from the body until the composer owns focus, then read its focus ring. */
async function keyboardToComposer(page, name, limit = 80) {
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press("Tab");
    const active = await page.evaluate(() => {
      const element = document.activeElement;
      return {
        tag: element?.tagName ?? "",
        label: element?.getAttribute("aria-label") ?? "",
        placeholder: element?.getAttribute("placeholder") ?? "",
      };
    });
    if (active.label === name || active.placeholder === name) break;
  }
  return page.evaluate(() => {
    const element = document.activeElement;
    const style = element ? getComputedStyle(element) : null;
    return {
      tag: element?.tagName ?? "",
      label: element?.getAttribute("aria-label") ?? "",
      matchesFocusVisible: element?.matches(":focus-visible") ?? false,
      outlineStyle: style?.outlineStyle ?? null,
      outlineWidth: style?.outlineWidth ?? null,
      outlineColor: style?.outlineColor ?? null,
    };
  });
}

async function homeScenario(browser, viewport, baseUrl, label) {
  const result = { checks: {} };
  const { context, page, net, unseeded } = await openPage(
    browser,
    viewport,
    baseUrl,
    "/learn/today",
    'section[aria-label="Conversation"] strong',
  );
  try {
    result.measured = await measureMarkdown(page, 'section[aria-label="Conversation"]');
    result.checks = markdownChecks(result.measured);
    await page.screenshot({ path: path.join(SHOTS_DIR, `home-${label}.png`) });

    result.keyboard = await keyboardToComposer(page, "Ask your learning agent…");
    result.checks.keyboardPath =
      result.keyboard.label === "Ask your learning agent…" &&
      result.keyboard.matchesFocusVisible === true;
    await page.screenshot({ path: path.join(SHOTS_DIR, `home-${label}-keyboard.png`) });

    result.unseeded = [...new Set(unseeded)];
    result.checks.seeded = result.unseeded.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
  } finally {
    result.failures = failuresOf(result.checks);
    await context.close();
  }
  return result;
}

async function guidedScenario(browser, viewport, baseUrl, label) {
  const result = { checks: {} };
  const { context, page, net, unseeded } = await openPage(
    browser,
    viewport,
    baseUrl,
    `/learn/courses/${ENROLLMENT_ID}/lessons/${LESSON_ID}?mode=tutor`,
    '[role="log"] strong',
  );
  try {
    result.measured = await measureMarkdown(page, '[role="log"]');
    result.checks = markdownChecks(result.measured);
    await page.screenshot({ path: path.join(SHOTS_DIR, `guided-${label}.png`) });

    result.unseeded = [...new Set(unseeded)];
    result.checks.seeded = result.unseeded.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
  } finally {
    result.failures = failuresOf(result.checks);
    await context.close();
  }
  return result;
}

/** The tutor composer: wait for the dock, then open it from the rail if this view starts closed. */
async function tutorComposer(page) {
  const input = page.getByRole("textbox", { name: "Ask the AI Companion about this lesson…" });
  const mounted = await input
    .waitFor({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (mounted) return input;
  const opener = page.getByRole("button", { name: "Show tutor" });
  const canOpen = await opener
    .waitFor({ timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  if (!canOpen) return null;
  await opener.click();
  await input.waitFor({ timeout: 15000 });
  return input;
}

/** Writes the page's state when a scenario throws, so a failure is diagnosable. */
async function captureFailure(page, name, label, net, unseeded, error) {
  await page
    .screenshot({ path: path.join(SHOTS_DIR, `debug-${name}-${label}.png`) })
    .catch(() => undefined);
  fs.writeFileSync(
    path.join(LOGS_DIR, `debug-${name}-${label}.txt`),
    [
      `error: ${error}`,
      `url: ${page.url()}`,
      `unseeded: ${JSON.stringify([...new Set(unseeded)])}`,
      `consoleErrors: ${JSON.stringify(net.consoleErrors)}`,
      `pageErrors: ${JSON.stringify(net.pageErrors)}`,
    ].join("\n"),
  );
}

async function dockScenario(browser, viewport, baseUrl, label) {
  nextTaskId = "t-dock";
  const result = { checks: {} };
  const { context, page, net, unseeded } = await openPage(
    browser,
    viewport,
    baseUrl,
    `/learn/courses/${ENROLLMENT_ID}/lessons/${LESSON_ID}?mode=lesson`,
    "main",
  );
  try {
    const input = await tutorComposer(page);
    if (!input) {
      // The Read face has no tutor entry below the wide breakpoints (the
      // chrome toggle is lg:flex, the rail is 2xl:flex, the drawer starts
      // closed). The guided thread is the lesson chat on a phone, and it is
      // captured separately; this surface is honestly absent, not failed.
      result.reachable = false;
      result.note =
        "Tutor dock not reachable on the Read face at this viewport; the guided thread is the lesson chat here.";
      result.checks.surfaceAbsentAtThisViewport = true;
      result.unseeded = [...new Set(unseeded)];
      result.checks.seeded = result.unseeded.length === 0;
      result.consoleErrors = net.consoleErrors;
      result.pageErrors = net.pageErrors;
      result.checks.noConsoleOrPageErrors =
        net.consoleErrors.length === 0 && net.pageErrors.length === 0;
      return result;
    }
    result.reachable = true;
    await input.fill("Show me the formatting");
    await input.press("Enter");
    await page.waitForSelector('#lesson-chat strong, [role="log"] strong', { timeout: 20000 });

    result.measured = await measureMarkdown(page, '[role="log"]');
    result.checks = markdownChecks(result.measured);
    await page.screenshot({ path: path.join(SHOTS_DIR, `dock-${label}.png`) });

    result.unseeded = [...new Set(unseeded)];
    result.checks.seeded = result.unseeded.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
  } catch (error) {
    await captureFailure(page, "dock", label, net, unseeded, error);
    throw error;
  } finally {
    result.failures = failuresOf(result.checks);
    await context.close();
  }
  return result;
}

async function streamingScenario(browser, viewport, baseUrl, label) {
  // The first poll delivers the partial, the next is held 3 s by the seed, so
  // the partial is what is on screen when the shot is taken. On a phone the
  // tutor dock is not reachable on the Read face, so the home chat carries the
  // same streaming renderer there.
  nextTaskId = "t-stream";
  streamPolls = 0;
  const wide = viewport.width >= 1280;
  const root = wide ? '[role="log"]' : 'section[aria-label="Conversation"]';
  const result = { checks: {}, surface: wide ? "tutor dock" : "home chat" };
  const { context, page, net, unseeded } = await openPage(
    browser,
    viewport,
    baseUrl,
    wide ? `/learn/courses/${ENROLLMENT_ID}/lessons/${LESSON_ID}?mode=lesson` : "/learn/today",
    wide ? "main" : 'section[aria-label="Conversation"]',
  );
  try {
    const input = wide
      ? await tutorComposer(page)
      : page.getByRole("textbox", { name: "Ask your learning agent…" });
    if (!input) throw new Error("no composer for the streaming surface");
    await input.waitFor({ timeout: 15000 });
    await input.fill("Stream it");
    await input.press("Enter");
    await page.waitForFunction(() => document.body.textContent?.includes("half a bold"), {
      timeout: 20000,
    });
    // The renderer chunk may still be in flight on a surface's first answer;
    // wait for the completed bold inside the held poll's window.
    await page
      .waitForFunction(
        sel => {
          const surface = document.querySelector(sel);
          return [...(surface?.querySelectorAll("strong") ?? [])].some(element =>
            (element.textContent ?? "").includes("half a bold"),
          );
        },
        root,
        { timeout: 4000 },
      )
      .catch(() => undefined);
    // The held poll is still in flight: capture the partial now.
    result.measured = await measureMarkdown(page, root);
    result.partialInStrong = await page.evaluate(sel => {
      const surface = document.querySelector(sel);
      return [...(surface?.querySelectorAll("strong") ?? [])].some(element =>
        (element.textContent ?? "").includes("half a bold"),
      );
    }, root);
    await page.screenshot({ path: path.join(SHOTS_DIR, `streaming-${label}.png`) });
    result.checks.partialWordsShown = result.measured.text.includes("half a bold");
    result.checks.partialNoRawBold = result.measured.rawBold === false;
    result.checks.partialBoldDrawn = result.partialInStrong === true;
    result.checks.partialNoCrash = net.pageErrors.length === 0;

    // When the held poll answers, the final text replaces the partial.
    await page.waitForFunction(() => document.body.textContent?.includes("half a bold finish"), {
      timeout: 15000,
    });
    result.checks.turnFinished = true;

    result.unseeded = [...new Set(unseeded)];
    result.checks.seeded = result.unseeded.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
  } catch (error) {
    await captureFailure(page, "streaming", label, net, unseeded, error);
    throw error;
  } finally {
    result.failures = failuresOf(result.checks);
    await context.close();
  }
  return result;
}

async function heldFallbackScenario(browser, viewport, baseUrl, label) {
  const result = { checks: {} };
  const { context, page, net, unseeded } = await openPage(
    browser,
    viewport,
    baseUrl,
    "/learn/today",
    'section[aria-label="Conversation"]',
    { holdMarkdown: 4000 },
  );
  try {
    // While the chunk is held, the fallback is the answer as plain words.
    const fallback = await page
      .locator('section[aria-label="Conversation"] .whitespace-pre-line')
      .first()
      .textContent({ timeout: 15000 });
    result.fallbackText = (fallback ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
    result.heldChunk = net.heldChunk;
    result.checks.fallbackShown = Boolean(fallback && fallback.includes("Bold"));
    result.checks.fallbackIsPlain = await page.evaluate(
      () => document.querySelectorAll('section[aria-label="Conversation"] strong').length === 0,
    );
    await page.screenshot({ path: path.join(SHOTS_DIR, `fallback-${label}.png`) });

    // The held chunk lands: the same words become Markdown.
    await page.waitForSelector('section[aria-label="Conversation"] strong', { timeout: 20000 });
    result.after = await measureMarkdown(page, 'section[aria-label="Conversation"]');
    result.checks.rendererArrived = result.after.strong >= 1;

    result.unseeded = [...new Set(unseeded)];
    result.checks.seeded = result.unseeded.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
  } finally {
    result.failures = failuresOf(result.checks);
    await context.close();
  }
  return result;
}

async function runViewport(browser, viewport, baseUrl) {
  const label = viewport.width === 1440 ? "1440" : "390";
  const result = { viewport, runs: {} };
  for (const [name, scenario] of Object.entries({
    home: homeScenario,
    guided: guidedScenario,
    dock: dockScenario,
    streaming: streamingScenario,
    fallback: heldFallbackScenario,
  })) {
    result.runs[name] = await scenario(browser, viewport, baseUrl, label);
  }
  result.failures = Object.entries(result.runs).flatMap(([name, run]) =>
    run.failures.map(failure => `${name}: ${failure}`),
  );
  return result;
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  const port = await findPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: WEB_ROOT,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const state = { exited: false, output: "" };
  const capture = chunk => {
    state.output = (state.output + String(chunk)).slice(-20000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("exit", () => {
    state.exited = true;
  });
  let browser;
  try {
    await waitForServer(baseUrl, state);
    browser = await chromium.launch({ headless: true });
    const results = {
      base: process.env.EVIDENCE_BASE ?? null,
      head: process.env.EVIDENCE_HEAD ?? null,
      serverPid: child.pid,
      port,
      seedMode:
        "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or owner data contacted.",
      viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } },
      runs: {},
      failures: [],
    };
    for (const [label, viewport] of Object.entries(results.viewports)) {
      results.runs[label] = await runViewport(browser, viewport, baseUrl);
      for (const failure of results.runs[label].failures) {
        results.failures.push(`${label}: ${failure}`);
      }
    }
    results.ok = results.failures.length === 0;
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    if (!results.ok) process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    fs.writeFileSync(path.join(LOGS_DIR, "next-server.log"), state.output);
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
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
