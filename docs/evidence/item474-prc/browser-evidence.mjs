// Item 474 PR-C (item 483) browser evidence on the production build artifact.
// Hidden next server + headless Chromium; every /api/** request is answered from
// seeds (no backend, database, Docker stack or owner data).
//
// Covers the PR-C behaviour contract at 1440x900 and 390x844:
//  (a) bare lesson link, /lesson-settings never answers -> Guided paints, no
//      blocking placeholder, no error;
//  (b) explicit ?mode=lesson / ?mode=tutor win immediately without waiting;
//  (c) saved view=lesson on a bare link: Guided first, Read applies;
//      saved view=tutor keeps Guided;
//  (d) /lesson-settings fails (500): Guided stays, no error, no blank;
//  (e) Read face renders Markdown through the deferred chunk: the prose
//      fallback shows first (chunk held at the network), then the Markdown;
//  (f) mode switch Read<->Guided keeps the URL in step (replaceState) and the
//      session store (a quiz answer) across the switch; ?mode= never saves;
//  (g) keyboard: the view switch is usable, focus survives a face switch,
//      Escape closes the context sheet / overflow menu, no horizontal overflow,
//      no console/page errors.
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

const ENROLLMENT = "enrollment-1";
const LESSON_ID = "lesson-1";
const LESSON_PATH = `/learn/courses/${ENROLLMENT}/lessons/${LESSON_ID}`;
const MARKDOWN_TEXT =
  "Plants make their own food by photosynthesis.\n\n1. Sunlight is captured.\n2. Water and carbon dioxide become sugar.\n\nSee [the study guide](https://example.org/guide).";

// Heavy chunk families, matched by runtime markers in the built files. The bare
// word "mermaid" also appears as a lesson-map content label, so it is not a safe
// marker; `mermaidAPI` is the library's own runtime symbol.
const CHUNKS_DIR = path.join(WEB_ROOT, ".next", "static", "chunks");
const MARKDOWN_RE = /remark-parse|micromark|mdast-util|react-markdown/i;
const MERMAID_RE = /mermaidAPI|sequenceDiagram|flowchart-elk/i;

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    return fs.statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

function scanChunkFamilies() {
  const markdown = new Map();
  const mermaid = new Map();
  for (const file of filesUnder(CHUNKS_DIR)) {
    if (!file.endsWith(".js")) continue;
    const name = path.basename(file);
    const text = fs.readFileSync(file, "utf8");
    if (MARKDOWN_RE.test(text)) markdown.set(name, Math.round(fs.statSync(file).size / 1024));
    if (MERMAID_RE.test(text)) mermaid.set(name, Math.round(fs.statSync(file).size / 1024));
  }
  return { markdown, mermaid };
}

const signedSession = {
  csrf_token: "seed-csrf",
  user: { id: "user-1", email: "learner@example.test", display_name: "Alex Carter", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-12-20T07:00:00Z",
  etag: "ctx-seed",
  ttl_seconds: 60,
  actor: { user_id: "user-1", display_name: "Alex Carter", email_verified: true, is_operator: false },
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
    { key: "create", label: "Create", sections: [{ key: "studio", label: "Studio", href: "/create", population: "my_drafts" }] },
    { key: "discover", label: "Discover", sections: [{ key: "explore", label: "Explore", href: "/discover", population: "approved_listings" }] },
  ],
  labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
  unsupported: [
    { key: "commerce", reason: "not_implemented" },
    { key: "anonymous_preview", reason: "not_compiled" },
  ],
};

const blocks = [
  { id: "block-1", type: "heading", schemaVersion: 1, data: { text: "Photosynthesis", level: 2 } },
  { id: "block-2", type: "rich_text", schemaVersion: 1, data: { markdown: MARKDOWN_TEXT } },
  {
    id: "block-3",
    type: "quiz.single_choice",
    schemaVersion: 1,
    data: {
      prompt: "What do plants capture from sunlight?",
      options: [
        { id: "a", text: "Energy" },
        { id: "b", text: "Minerals" },
      ],
    },
  },
];

const release1 = {
  id: "release-1",
  course_id: "course-1",
  title: "Photosynthesis Basics",
  description: "A short seeded course for item 474 PR-C lesson evidence.",
  release_number: 1,
  content_hash: "seed-hash-1",
  published_at: "2026-12-01T00:00:00Z",
  modules: [
    {
      id: "module-1",
      title: "Lesson 1",
      position: 0,
      lessons: [
        { id: LESSON_ID, title: "Lesson 1: How Plants Make Food", position: 0, blocks },
        { id: "lesson-2", title: "Lesson 2: Leaves and Light", position: 1, blocks: [] },
      ],
    },
  ],
};

const lessonReader = {
  enrollment_id: ENROLLMENT,
  release_id: "release-1",
  lesson: { id: LESSON_ID, title: "Lesson 1: How Plants Make Food", position: 0, blocks },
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
  counts: { modules: 1, lessons: 2, assessments: 1 },
};

const pageOf = items => ({ items, next_cursor: null });

function seedResponse(pathname, method) {
  if (pathname === "/api/settings") return { status: 404, body: { detail: "Not Found" } };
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
  if (pathname === "/api/v1/ui/bootstrap") return { status: 200, body: { session: signedSession, context: uiContext } };
  if (pathname === "/api/v1/ui/context") return { status: 200, body: uiContext };
  if (pathname === "/api/v1/auth/session") return { status: 200, body: signedSession };
  if (pathname === "/api/v1/ui/preferences") return { status: 200, body: { preferences: null } };
  if (pathname === "/api/v1/notifications/unread-count") return { status: 200, body: { count: 0 } };
  if (pathname === "/api/v1/notifications") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/onboarding") return { status: 200, body: { state: "done", tutor_lead: "only_when_asked" } };
  if (pathname === "/api/v1/memory/preferences") return { status: 200, body: { personalization: true } };
  if (pathname === "/api/v1/enrollments") return { status: 200, body: pageOf([enrollment1]) };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}`) return { status: 200, body: enrollment1 };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/lessons/${LESSON_ID}`) return { status: 200, body: lessonReader };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/attempts` && method === "GET") {
    return { status: 200, body: { items: [], next_cursor: null } };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/attempts` && method === "POST") {
    return {
      status: 200,
      body: {
        id: "attempt-1",
        block_id: "block-3",
        attempt_number: 1,
        score: 1,
        max_score: 1,
        passed: true,
        feedback: { message: "Correct", correct: true, explanation: "Sunlight carries energy." },
      },
    };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/progress` && method === "PUT") {
    return {
      status: 200,
      body: { completed_block_ids: ["block-1", "block-2"], completed_lesson_ids: [], progress_percent: 60, resume_lesson_id: LESSON_ID, practice_state: {} },
    };
  }
  if (pathname.startsWith(`/api/v1/enrollments/${ENROLLMENT}/notes/`)) {
    const blockId = decodeURIComponent(pathname.split("/").pop() || "block-1");
    return {
      status: 200,
      body: { enrollment_id: ENROLLMENT, block_id: blockId, text: "", reflection: "", bookmarked: false, updated_at: null },
    };
  }
  if (pathname === "/api/v1/releases/release-1") return { status: 200, body: release1 };
  if (pathname === "/api/v1/learning-profile") {
    return { status: 200, body: { revision: 1, availability: [{ date: "2026-12-20", minutes: 30 }], preferences: { time_zone: "UTC" } } };
  }
  if (pathname === "/api/v1/agent/status") return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  if (pathname === `/api/v1/agent/lesson-threads/${ENROLLMENT}/${LESSON_ID}`) {
    return { status: 200, body: { conversation_id: "lesson-conversation-1", turns: [] } };
  }
  if (pathname === "/api/v1/agent/models") return { status: 200, body: { options: [], default: null, default_source: "platform" } };
  if (pathname === "/api/v1/agent/settings") return { status: 200, body: { tutor_backend: null } };
  if (pathname === "/api/v1/agent/home/conversations") return { status: 200, body: { items: [] } };
  if (pathname === "/api/v1/plans/today") return { status: 200, body: [] };
  if (pathname === "/api/v1/plans") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/goals") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/me/streak") {
    return {
      status: 200,
      body: {
        current_days: 0,
        longest_days: 0,
        week: ["14", "15", "16", "17", "18", "19", "20"].map(day => ({ date: `2026-12-${day}`, active: false })),
      },
    };
  }
  if (pathname === "/api/v1/mastery/topics") return { status: 200, body: [] };
  if (pathname === "/api/v1/recommendations") return { status: 200, body: [] };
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
  if (pathname === "/api/v1/catalog/listings") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/newest") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/featured") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/collections") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/paths/following") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/assets") return { status: 200, body: pageOf([]) };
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

function makeState(options = {}) {
  return {
    phase: "page",
    lessonSettings: options.lessonSettings ?? "saved-tutor",
    settingsCalls: [],
    unseededCalls: [],
    consoleErrors: [],
    pageErrors: [],
    requests: [],
    chunks: [],
  };
}

function settingsAnswer(mode, method, state) {
  state.settingsCalls.push(method);
  if (mode === "never" && method === "GET") return { hang: true };
  if (mode === "fail" && method === "GET") {
    return {
      status: 500,
      body: { code: "internal_error", message: "seed settings failure", details: {}, request_id: "seed-settings-500" },
    };
  }
  if (mode === "fail") return { status: 500, body: { code: "internal_error", message: "seed save failure", details: {}, request_id: "seed-settings-put-500" } };
  if (mode === "saved-lesson") return { status: 200, body: { view: "lesson", lead: "kick_off_each_lesson" } };
  return { status: 200, body: { view: "tutor", lead: "kick_off_each_lesson" } };
}

async function attachRoute(page, state) {
  page.on("response", response => {
    const match = response.url().match(/\/_next\/static\/chunks\/([^/?#]+\.js)/);
    if (match) state.chunks.push(match[1]);
  });
  page.on("console", message => {
    if (message.type() === "error") {
      state.consoleErrors.push({ phase: state.phase, text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", error => state.pageErrors.push({ phase: state.phase, text: String(error) }));
  if (state.holdChunk) {
    // Hold one chunk at the network so the fallback that stands in for it is observable.
    await page.route("**/_next/static/chunks/**", async routeHandler => {
      if (routeHandler.request().url().includes(state.holdChunk)) {
        state.chunksHeld = true;
        await new Promise(resolve => {
          state.releaseChunk = resolve;
        });
      }
      await routeHandler.continue();
    });
  }
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    if (pathname === "/api/v1/lesson-settings") {
      const answer = settingsAnswer(state.lessonSettings, method, state);
      if (answer.hang) {
        state.requests.push({ phase: state.phase, method, path: pathname, status: "held" });
        return; // never answers: the request stays pending until the page closes
      }
      state.requests.push({ phase: state.phase, method, path: pathname, status: answer.status });
      await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
      return;
    }
    const seeded = seedResponse(pathname, method);
    if (!seeded) state.unseededCalls.push({ phase: state.phase, method, path: pathname + url.search });
    const answer = seeded ?? { status: 200, body: {} };
    state.requests.push({ phase: state.phase, method, path: pathname, status: answer.status });
    await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
}

function pageMetrics(page) {
  return page.evaluate(() => {
    const text = document.body.innerText;
    const radios = [...document.querySelectorAll('input[type="radio"]')].map(input => ({
      value: input.value,
      checked: input.checked,
      label: input.closest("label")?.textContent?.trim() ?? "",
    }));
    return {
      url: window.location.pathname + window.location.search + window.location.hash,
      title: document.title,
      mainId: document.querySelector("main")?.id ?? null,
      // Both faces carry a role="log" (the Read face's tutor dock has one too), so
      // the faces are told apart by their own structures: the Guided face owns the
      // lesson-map aside, the Read face owns the document footer action.
      hasGuidedStage: document.querySelector('aside[aria-label="Lesson map"]') !== null,
      hasReadArticle: text.includes("Mark lesson read"),
      loadingStatusCount: [...document.querySelectorAll('[role="status"]')].filter(el => (el.textContent || "").includes("Loading…")).length,
      roleStatusTexts: [...document.querySelectorAll('[role="status"]')].map(el => (el.textContent || "").trim().slice(0, 60)),
      alerts: [...document.querySelectorAll('[role="alert"]')].map(el => (el.textContent || "").trim().slice(0, 120)),
      bodyHasLessonError: text.includes("Lesson could not be loaded."),
      viewRadios: radios.filter(radio => radio.value === "lesson" || radio.value === "tutor"),
      activeViewRadio: radios.find(radio => radio.checked && (radio.value === "lesson" || radio.value === "tutor"))?.value ?? null,
      markdownParagraphs: [...document.querySelectorAll("p")].filter(el => (el.textContent || "").includes("Plants make their own food")).length,
      markdownOrderedList: Boolean([...document.querySelectorAll("ol")].find(el => (el.textContent || "").includes("Sunlight is captured"))),
      markdownLink: [...document.querySelectorAll('a[href^="https://example.org"]')].length,
      proseFallback: [...document.querySelectorAll("p")].filter(el => (el.className || "").includes("whitespace-pre-line")).length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      type: el.getAttribute("type"),
      value: el.getAttribute("value"),
      ariaLabel: el.getAttribute("aria-label"),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
    };
  });
}

async function openLesson(browser, viewport, baseUrl, route, settings, options = {}) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const state = makeState({ lessonSettings: settings });
  if (options.holdChunk) state.holdChunk = options.holdChunk;
  await attachRoute(page, state);
  const response = await page.goto(baseUrl + route, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("main#platform-main", { timeout: 20000 });
  if (options.ready) await page.waitForSelector(options.ready, { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(options.wait ?? 1200);
  return { context, page, state, status: response?.status() ?? 0 };
}

function unique(list) {
  return [...new Set(list)];
}

/** Which heavy families the page actually requested, from the live responses. */
function chunkFamilies(state, families) {
  const chunks = unique(state.chunks);
  return {
    chunkCount: chunks.length,
    markdown: chunks.filter(name => families.markdown.has(name)),
    mermaid: chunks.filter(name => families.mermaid.has(name)),
  };
}

const results = { measuredAt: new Date().toISOString(), head: process.env.PRC_HEAD ?? null, viewports: {}, flows: {}, failures: [] };

function recordFailures(name, checks) {
  for (const [key, ok] of Object.entries(checks)) {
    if (!ok) results.failures.push(`${name}: ${key}`);
  }
}

async function runNeverAnswers(browser, viewport, baseUrl, families) {
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, LESSON_PATH, "never", {
    ready: '[role="log"]',
    wait: 1500,
  });
  const metrics = await pageMetrics(page);
  const requested = chunkFamilies(state, families);
  const shot = `guided-never-settings-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const settingsGet = state.settingsCalls.filter(call => call === "GET").length;
  const checks = {
    httpStatus: status === 200,
    guidedPainted: metrics.hasGuidedStage,
    noReadFace: !metrics.hasReadArticle,
    noBlockingPlaceholder: metrics.loadingStatusCount === 0,
    noAlert: metrics.alerts.length === 0,
    noLessonError: !metrics.bodyHasLessonError,
    settingsGetStillHeld: settingsGet === 1,
    noSettingsSave: state.settingsCalls.every(call => call !== "PUT"),
    noHorizontalOverflow: !metrics.horizontalOverflow,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
    noUnseededCalls: state.unseededCalls.length === 0,
    noMarkdownChunk: requested.markdown.length === 0,
    noMermaidChunk: requested.mermaid.length === 0,
  };
  results.flows[`never-${viewport.width}`] = { viewport, screenshot: `screenshots/${shot}`, settingsGet, requested, checks, metrics, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors, unseeded: state.unseededCalls };
  recordFailures(`never-${viewport.width}`, checks);
  await context.close();
}

async function runExplicit(browser, viewport, baseUrl, mode, families) {
  const route = `${LESSON_PATH}?mode=${mode}`;
  const ready = mode === "lesson" ? "text=Mark lesson read" : '[role="log"]';
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, route, "never", { ready, wait: 1500 });
  const metrics = await pageMetrics(page);
  const requested = chunkFamilies(state, families);
  const shot = `${mode === "lesson" ? "read-explicit" : "guided-explicit"}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const checks = {
    httpStatus: status === 200,
    faceIsExplicit: mode === "lesson" ? metrics.hasReadArticle && !metrics.hasGuidedStage : metrics.hasGuidedStage && !metrics.hasReadArticle,
    noBlockingPlaceholder: metrics.loadingStatusCount === 0,
    noAlert: metrics.alerts.length === 0,
    settingsGetHeld: state.settingsCalls.filter(call => call === "GET").length === 1,
    neverSaves: state.settingsCalls.every(call => call !== "PUT"),
    urlKeepsMode: metrics.url.includes(`mode=${mode}`),
    noHorizontalOverflow: !metrics.horizontalOverflow,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
    noUnseededCalls: state.unseededCalls.length === 0,
    mermaidNotRequested: requested.mermaid.length === 0,
  };
  if (mode === "lesson") {
    checks.markdownRendered = metrics.markdownParagraphs > 0 && metrics.markdownOrderedList;
    checks.markdownLinkSafe = metrics.markdownLink === 1;
    checks.proseFallbackGone = metrics.proseFallback === 0;
    checks.markdownChunkRequested = requested.markdown.length > 0;
  } else {
    checks.noMarkdownChunk = requested.markdown.length === 0;
  }
  results.flows[`explicit-${mode}-${viewport.width}`] = { viewport, route, screenshot: `screenshots/${shot}`, requested, checks, metrics, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors, unseeded: state.unseededCalls };
  recordFailures(`explicit-${mode}-${viewport.width}`, checks);
  await context.close();
}

async function runSaved(browser, viewport, baseUrl, saved, families) {
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, LESSON_PATH, saved, {
    ready: '[role="log"]',
    wait: 1500,
  });
  const metrics = await pageMetrics(page);
  const requested = chunkFamilies(state, families);
  const shot = `saved-${saved === "saved-lesson" ? "read-after-guided" : "guided"}-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const checks = {
    httpStatus: status === 200,
    settingsRead: state.settingsCalls.filter(call => call === "GET").length === 1,
    neverSaves: state.settingsCalls.every(call => call !== "PUT"),
    noAlert: metrics.alerts.length === 0,
    noHorizontalOverflow: !metrics.horizontalOverflow,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
    noUnseededCalls: state.unseededCalls.length === 0,
    mermaidNotRequested: requested.mermaid.length === 0,
  };
  if (saved === "saved-lesson") {
    checks.readApplied = metrics.hasReadArticle && !metrics.hasGuidedStage;
    checks.urlStillBare = !metrics.url.includes("mode=");
    checks.markdownChunkRequested = requested.markdown.length > 0;
  } else {
    checks.guidedKept = metrics.hasGuidedStage && !metrics.hasReadArticle;
    checks.urlStillBare = !metrics.url.includes("mode=");
    checks.noMarkdownChunk = requested.markdown.length === 0;
  }
  results.flows[`saved-${saved}-${viewport.width}`] = { viewport, screenshot: `screenshots/${shot}`, requested, checks, metrics, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors, unseeded: state.unseededCalls };
  recordFailures(`saved-${saved}-${viewport.width}`, checks);
  await context.close();
}

async function runSettingsFail(browser, viewport, baseUrl, families) {
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, LESSON_PATH, "fail", {
    ready: '[role="log"]',
    wait: 1500,
  });
  const metrics = await pageMetrics(page);
  const requested = chunkFamilies(state, families);
  const shot = `settings-failed-guided-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const checks = {
    httpStatus: status === 200,
    guidedKept: metrics.hasGuidedStage && !metrics.hasReadArticle,
    noAlert: metrics.alerts.length === 0,
    noLessonError: !metrics.bodyHasLessonError,
    noBlockingPlaceholder: metrics.loadingStatusCount === 0,
    neverSaves: state.settingsCalls.every(call => call !== "PUT"),
    noHorizontalOverflow: !metrics.horizontalOverflow,
    // The only browser error expected is the deliberately failed settings read;
    // it must not reach the lesson UI (noAlert / noLessonError above).
    onlyTheSeededSettingsFailure:
      state.pageErrors.length === 0 &&
      state.consoleErrors.length > 0 &&
      state.consoleErrors.every(error => Boolean(error.url) && error.url.endsWith("/api/v1/lesson-settings")),
    noUnseededCalls: state.unseededCalls.length === 0,
    noMarkdownChunk: requested.markdown.length === 0,
  };
  results.flows[`settings-fail-${viewport.width}`] = { viewport, screenshot: `screenshots/${shot}`, requested, checks, metrics, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors, unseeded: state.unseededCalls };
  recordFailures(`settings-fail-${viewport.width}`, checks);
  await context.close();
}

async function runSwitchKeepsSession(browser, viewport, baseUrl) {
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, `${LESSON_PATH}?mode=lesson`, "saved-tutor", {
    ready: "text=Mark lesson read",
    wait: 1200,
  });
  // One lesson read at mount; switching faces must never read it again.
  const lessonReadsAtStart = state.requests.filter(entry => entry.path.endsWith(`/lessons/${LESSON_ID}`)).length;
  const readStart = await pageMetrics(page);
  // Answer the quiz on the Read face, so there is session-store state to survive.
  await page.getByRole("radio", { name: "Energy" }).first().click({ force: true });
  const answeredOnRead = await page.getByRole("radio", { name: "Energy" }).first().isChecked();
  await page.getByRole("radio", { name: "Guided" }).first().click({ force: true });
  await page.waitForSelector("text=Today:", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  const guidedMetrics = await pageMetrics(page);
  const guidedShot = `switch-guided-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, guidedShot), fullPage: false });
  await page.getByRole("radio", { name: "Read" }).first().click({ force: true });
  await page.waitForSelector("text=Mark lesson read", { timeout: 20000 });
  await page.waitForTimeout(600);
  const readAgain = await pageMetrics(page);
  const answerStillChecked = await page.getByRole("radio", { name: "Energy" }).first().isChecked();
  const readShot = `switch-read-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, readShot), fullPage: false });
  await page.getByRole("radio", { name: "Guided" }).first().click({ force: true });
  await page.waitForSelector("text=Today:", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  const back = await pageMetrics(page);
  const shot = `switch-back-guided-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const saves = state.settingsCalls.filter(call => call === "PUT").length;
  const lessonReadsAtEnd = state.requests.filter(entry => entry.path.endsWith(`/lessons/${LESSON_ID}`)).length;
  const checks = {
    httpStatus: status === 200,
    startedRead: readStart.hasReadArticle,
    guidedAfterSwitch: guidedMetrics.hasGuidedStage && !guidedMetrics.hasReadArticle,
    readBack: readAgain.hasReadArticle && !readAgain.hasGuidedStage,
    guidedBack: back.hasGuidedStage && !back.hasReadArticle,
    // The session store sits above both faces: the answer given on one face is
    // the answer shown on the other, and neither switch re-reads the lesson.
    answerSurvivesSwitch: answeredOnRead && answerStillChecked,
    lessonReadOnce: lessonReadsAtStart === 1 && lessonReadsAtEnd === 1,
    urlTracksGuided: guidedMetrics.url.includes("mode=tutor"),
    urlTracksRead: readAgain.url.includes("mode=lesson"),
    // Three in-page switches (lesson -> tutor -> lesson -> tutor): one PUT each.
    savesOnSwitch: saves === 3,
    markdownLoadedOnRead: readStart.markdownParagraphs > 0 && readAgain.markdownParagraphs > 0,
    noHorizontalOverflow: back.horizontalOverflow === false,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
    noUnseededCalls: state.unseededCalls.length === 0,
  };
  results.flows[`switch-${viewport.width}`] = {
    viewport,
    screenshots: [`screenshots/${guidedShot}`, `screenshots/${readShot}`, `screenshots/${shot}`],
    checks,
    readStart,
    guidedMetrics,
    readAgain,
    back,
    saves,
    lessonReadsAtStart,
    lessonReadsAtEnd,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    unseeded: state.unseededCalls,
  };
  recordFailures(`switch-${viewport.width}`, checks);
  await context.close();
}

/**
 * The deferred-chunk fallback, observed rather than assumed: the Markdown chunk
 * is held at the network, so the Read face must show the block's text as plain
 * prose, then swap in the rendered Markdown once the chunk is released.
 */
async function runMarkdownFallback(browser, viewport, baseUrl, families) {
  const markdownChunk = [...families.markdown.keys()][0];
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, `${LESSON_PATH}?mode=lesson`, "saved-tutor", {
    ready: "text=Mark lesson read",
    wait: 2000,
    holdChunk: markdownChunk,
  });
  const heldMetrics = await pageMetrics(page);
  const heldShot = `read-markdown-held-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, heldShot), fullPage: false });
  const chunkWasHeld = Boolean(state.chunksHeld);
  if (state.releaseChunk) state.releaseChunk();
  let releasedMetrics = heldMetrics;
  if (chunkWasHeld) {
    await page
      .waitForFunction(
        () =>
          [...document.querySelectorAll("p")].some(el => (el.textContent || "").includes("Plants make their own food")) &&
          [...document.querySelectorAll("ol")].some(el => (el.textContent || "").includes("Sunlight is captured")),
        { timeout: 25000 },
      )
      .catch(() => undefined);
    await page.waitForTimeout(300);
    releasedMetrics = await pageMetrics(page);
  }
  const releasedShot = `read-markdown-released-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, releasedShot), fullPage: false });
  const checks = {
    httpStatus: status === 200,
    readFacePaintedWhileHeld: heldMetrics.hasReadArticle,
    onTheHeldChunk: Boolean(markdownChunk) && chunkWasHeld,
    proseFallbackVisible: heldMetrics.proseFallback > 0,
    fallbackHasWords: heldMetrics.markdownParagraphs > 0,
    markdownNotYetRendered: heldMetrics.markdownOrderedList === false,
    noBlockingError: heldMetrics.alerts.length === 0,
    markdownRenderedAfterRelease: releasedMetrics.markdownOrderedList && releasedMetrics.markdownParagraphs > 0,
    proseFallbackGone: releasedMetrics.proseFallback === 0,
    markdownChunkRequested: chunkFamilies(state, families).markdown.length > 0,
    noHorizontalOverflow: releasedMetrics.horizontalOverflow === false,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
  };
  results.flows[`markdown-fallback-${viewport.width}`] = {
    viewport,
    heldChunk: markdownChunk,
    screenshots: [`screenshots/${heldShot}`, `screenshots/${releasedShot}`],
    checks,
    heldMetrics,
    releasedMetrics,
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
  };
  recordFailures(`markdown-fallback-${viewport.width}`, checks);
  await context.close();
}

async function runKeyboard(browser, viewport, baseUrl) {
  const { context, page, state, status } = await openLesson(browser, viewport, baseUrl, LESSON_PATH, "saved-tutor", {
    ready: '[role="log"]',
    wait: 1200,
  });
  const trace = [];
  // The view switch is a native radio group: focus the Read radio and press
  // Space, which is the keyboard path a learner actually has.
  const readRadio = page.getByRole("radio", { name: "Read" }).first();
  const readRadioCount = await readRadio.count();
  await readRadio.focus();
  trace.push({ step: "focus-read-radio", active: await describeActive(page) });
  await page.keyboard.press("Space");
  await page.waitForSelector("text=Mark lesson read", { timeout: 20000 });
  await page.waitForTimeout(700);
  // The face that owned the focused control just unmounted; focus must land on
  // the same switch in the new face, not on <body>.
  const afterSwitch = await describeActive(page);
  trace.push({ step: "after-space-switch-to-read", active: afterSwitch });
  const readMetrics = await pageMetrics(page);
  await page.keyboard.press("Tab");
  const afterTab = await describeActive(page);
  trace.push({ step: "tab-in-read", active: afterTab });
  const keyboardShot = `keyboard-read-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, keyboardShot), fullPage: false });
  // The mobile context sheet: its trigger opens a dialog and Escape closes it.
  // (Hidden at 1440, so this only asserts where the trigger exists.)
  const contextTrigger = page.getByRole("button", { name: /Lesson context/ });
  const hasTrigger = (await contextTrigger.count()) > 0;
  let escapeClosesSheet = null;
  if (hasTrigger) {
    await contextTrigger.first().click();
    await page.waitForTimeout(400);
    const sheetOpen = (await page.getByRole("dialog").count()) > 0;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const sheetClosed = (await page.getByRole("dialog").count()) === 0;
    const returned = await describeActive(page);
    trace.push({ step: "after-escape-sheet", active: returned });
    escapeClosesSheet = sheetOpen && sheetClosed && Boolean(returned) && returned.tag !== "BODY";
  }
  // The Read face's own overflow menu is keyboard reachable and Escape closes it.
  const moreActions = page.getByRole("button", { name: "More actions" }).first();
  let menuClosesOnEscape = null;
  if ((await moreActions.count()) > 0) {
    await moreActions.focus();
    trace.push({ step: "focus-more-actions", active: await describeActive(page) });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const menuOpen = (await page.getByRole("menu").count()) > 0;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const menuClosed = (await page.getByRole("menu").count()) === 0;
    const afterMenu = await describeActive(page);
    trace.push({ step: "after-escape-menu", active: afterMenu });
    menuClosesOnEscape = menuOpen && menuClosed && Boolean(afterMenu) && afterMenu.tag !== "BODY";
  }
  // Back to Guided, then confirm it paints.
  await page.getByRole("radio", { name: "Guided" }).first().click({ force: true });
  await page.waitForSelector("text=Today:", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const guidedMetrics = await pageMetrics(page);
  const shot = `keyboard-guided-${viewport.width}.png`;
  await page.screenshot({ path: path.join(SHOTS_DIR, shot), fullPage: false });
  const checks = {
    httpStatus: status === 200,
    readRadioFocusable: readRadioCount > 0,
    spaceSwitchedToRead: readMetrics.hasReadArticle && !readMetrics.hasGuidedStage,
    focusNotLostToBody: Boolean(afterSwitch) && afterSwitch.tag !== "BODY" && afterSwitch.value === "lesson",
    tabMovesFocus: Boolean(afterTab) && afterTab.tag !== "BODY",
    guidedBack: guidedMetrics.hasGuidedStage,
    escapeClosesSheet: escapeClosesSheet !== false,
    menuClosesOnEscape: menuClosesOnEscape !== false,
    noHorizontalOverflow: guidedMetrics.horizontalOverflow === false,
    noConsoleErrors: state.consoleErrors.length === 0 && state.pageErrors.length === 0,
  };
  results.flows[`keyboard-${viewport.width}`] = { viewport, screenshots: [`screenshots/${keyboardShot}`, `screenshots/${shot}`], checks, trace, escapeClosesSheet, menuClosesOnEscape, hasTrigger, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors };
  recordFailures(`keyboard-${viewport.width}`, checks);
  await context.close();
}

/**
 * Observation, not a pass/fail claim: the unsent composer draft is local state
 * inside the Guided transcript (which unmounts when Read shows), the same as on
 * main. The session store's answers do survive, and the switch flow proves that.
 */
async function observeDraft(browser, viewport, baseUrl) {
  const { context, page } = await openLesson(browser, viewport, baseUrl, `${LESSON_PATH}?mode=tutor`, "saved-tutor", {
    ready: '[role="log"]',
    wait: 1200,
  });
  const composer = page.getByRole("textbox", { name: "Ask the AI Companion about this lesson…" }).first();
  await composer.click();
  await composer.fill("unsent draft observation");
  await page.getByRole("radio", { name: "Read" }).first().click({ force: true });
  await page.waitForSelector("text=Mark lesson read", { timeout: 20000 });
  await page.waitForTimeout(400);
  await page.getByRole("radio", { name: "Guided" }).first().click({ force: true });
  await page.waitForSelector("text=Today:", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  const draftAfterRoundTrip = await page
    .getByRole("textbox", { name: "Ask the AI Companion about this lesson…" })
    .first()
    .inputValue();
  results.flows[`draft-observation-${viewport.width}`] = {
    viewport,
    draftAfterRoundTrip,
    note: "Unsent composer draft is local to the Guided transcript and does not survive a face switch; same on main (the transcript unmounts when Read shows). Session-store answers do survive (switch flow).",
  };
  await context.close();
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const families = scanChunkFamilies();
  if (families.markdown.size === 0) {
    throw new Error("No react-markdown chunk found in the build; nothing to hold or prove.");
  }
  results.families = {
    markdown: [...families.markdown.entries()].map(([name, kb]) => ({ name, rawKb: kb })),
    mermaid: [...families.mermaid.entries()].map(([name, kb]) => ({ name, rawKb: kb })),
  };
  const port = await findPort();
  const baseUrl = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: WEB_ROOT,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", MYTUTOROS_API_BASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const state = { exited: false, output: "" };
  const capture = chunk => {
    state.output = (state.output + String(chunk)).slice(-8000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("exit", () => {
    state.exited = true;
  });
  fs.writeFileSync(path.join(EVIDENCE_DIR, "logs", "browser-server-port.txt"), `${port}\n${child.pid}\n`);
  const browser = await chromium.launch({ headless: true });
  try {
    await waitForServer(baseUrl, state);
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      results.viewports[viewport.width] = viewport;
      await runNeverAnswers(browser, viewport, baseUrl, families);
      await runExplicit(browser, viewport, baseUrl, "lesson", families);
      await runExplicit(browser, viewport, baseUrl, "tutor", families);
      await runSaved(browser, viewport, baseUrl, "saved-lesson", families);
      await runSaved(browser, viewport, baseUrl, "saved-tutor", families);
      await runSettingsFail(browser, viewport, baseUrl, families);
      await runSwitchKeepsSession(browser, viewport, baseUrl);
      await observeDraft(browser, viewport, baseUrl);
      await runMarkdownFallback(browser, viewport, baseUrl, families);
      await runKeyboard(browser, viewport, baseUrl);
    }
  } finally {
    await browser.close();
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
  results.server = { baseUrlPort: port, pid: child.pid, seedMode: "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or owner data contacted." };
  results.logs = state.output ? state.output.slice(-2000) : "";
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ failures: results.failures, flowCount: Object.keys(results.flows).length }, null, 2));
  if (results.failures.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
