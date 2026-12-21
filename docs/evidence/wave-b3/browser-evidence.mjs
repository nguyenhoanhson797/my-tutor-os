// Review wave B3 browser evidence on the production build artifact.
// Hidden next server + headless Chromium, every /api/** answered from seeds.
// Compares the builder Preview with the learner lesson route (issue 594):
// the outline is fixed or floats in the same cases, and the reading boxes
// (beam, sheet, block widths) measure the same.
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
  as_of: "2026-12-21T09:30:00Z",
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

// The same lesson on both surfaces: prose keeps the reading measure, flashcards
// keep the wider content measure, and a quiz is the learner's practice card.
const authorBlocks = [
  block("30000000-0000-4000-8000-000000000001", "heading", {
    text: "Variables",
    level: 2,
  }),
  block("30000000-0000-4000-8000-000000000002", "rich_text", {
    markdown:
      "A variable is a name for a value we do not know yet. This paragraph is deliberately long enough to fill the reading measure on a wide screen and to wrap over several lines on a phone, so the two surfaces can be measured on the same text.",
  }),
  block("30000000-0000-4000-8000-000000000003", "flashcards", {
    cards: [
      {
        id: "c1",
        front: "Expression",
        back: "Numbers and operations without an equals sign",
      },
    ],
  }),
  block("30000000-0000-4000-8000-000000000004", "quiz.single_choice", {
    prompt: "Which one is a variable?",
    options: [
      { id: "o1", text: "x" },
      { id: "o2", text: "7" },
    ],
    answer: { option_id: "o1" },
    explanation: "x stands for an unknown value.",
  }),
  block("30000000-0000-4000-8000-000000000005", "rich_text", {
    markdown:
      "Keep reading: an expression combines numbers, variables and operations. The next card is a flashcard, and the question after it checks one idea at a time.",
  }),
  block("30000000-0000-4000-8000-000000000006", "callout", {
    title: "Key idea",
    markdown: "A variable is a name for a value we do not know yet.",
    variant: "info",
  }),
  block("30000000-0000-4000-8000-000000000007", "rich_text", {
    markdown:
      "One more paragraph so both surfaces scroll at 1440 and 390: the reading column is longer than the viewport, which keeps the scrollbar and the measured widths the same on both pages.",
  }),
];

/** The learner projection: answers and explanations never reach the learner. */
function learnerBlocks() {
  const strip = value => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => key !== "answer" && key !== "explanation")
          .map(([key, item]) => [key, strip(item)]),
      );
    }
    return value;
  };
  return authorBlocks.map(item => ({ ...item, data: strip(item.data) }));
}

const lessonModules = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    title: "Getting started",
    position: 0,
    lessons: [
      {
        id: LESSON_ID,
        title: "Welcome to algebra",
        position: 0,
        blocks: learnerBlocks(),
      },
      {
        id: "lesson-2",
        title: "Variables in practice",
        position: 1,
        blocks: [],
      },
    ],
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    title: "Practice",
    position: 1,
    lessons: [{ id: "lesson-3", title: "Expressions", position: 0, blocks: [] }],
  },
];

const courseDraft = {
  id: COURSE_ID,
  tenant_id: "tenant-1",
  title: "Algebra Foundations",
  description: "A friendly start with variables, expressions and equations.",
  revision: 1,
  modules: lessonModules,
  objectives: ["Understand variables"],
  prerequisites: [],
  topic: "Math",
  level: "beginner",
  language: "en",
  visibility: "private",
  assessment_policy: { max_attempts: 3, feedback: "immediate" },
};

const release = {
  id: "release-1",
  course_id: COURSE_ID,
  title: courseDraft.title,
  description: courseDraft.description,
  release_number: 1,
  content_hash: "seed-hash",
  published_at: "2026-12-01T00:00:00Z",
  modules: lessonModules,
};

const lessonReader = {
  enrollment_id: ENROLLMENT_ID,
  release_id: release.id,
  lesson: {
    id: LESSON_ID,
    title: "Welcome to algebra",
    position: 0,
    blocks: learnerBlocks(),
  },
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
  progress_percent: 0,
};

const lessonSettings = { view: "lesson", lead: "only_when_asked" };

const lessonBootstrap = {
  enrollment,
  release,
  lesson: lessonReader,
  attempts: { items: [], next_cursor: null },
  notes: {},
  thread: { conversation_id: "conversation-1", turns: [] },
  lesson_settings: lessonSettings,
};

const pageOf = items => ({ items, next_cursor: null });

function seedResponse(pathname) {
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
  // The builder's Preview.
  if (pathname === `/api/v1/courses/${COURSE_ID}`) return { status: 200, body: courseDraft };
  if (pathname === `/api/v1/courses/${COURSE_ID}/preview`) return { status: 200, body: courseDraft };
  if (pathname === "/api/v1/courses") return { status: 200, body: pageOf([courseDraft]) };
  if (pathname === "/api/v1/assets") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/my-listings") return { status: 200, body: pageOf([]) };
  if (pathname === `/api/v1/courses/${COURSE_ID}/releases`) return { status: 200, body: pageOf([]) };
  if (pathname === `/api/v1/courses/${COURSE_ID}/grants`) return { status: 200, body: pageOf([]) };
  if (pathname === `/api/v1/agent/courses/${COURSE_ID}/build`) {
    return { status: 200, body: { build: null } };
  }
  // The learner lesson route.
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/lessons/${LESSON_ID}/bootstrap`) {
    return { status: 200, body: lessonBootstrap };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}`) return { status: 200, body: enrollment };
  if (pathname === `/api/v1/releases/${release.id}`) return { status: 200, body: release };
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/lessons/${LESSON_ID}`) {
    return { status: 200, body: lessonReader };
  }
  if (pathname === `/api/v1/enrollments/${ENROLLMENT_ID}/attempts`) {
    return { status: 200, body: pageOf([]) };
  }
  if (pathname === "/api/v1/lesson-settings") return { status: 200, body: lessonSettings };
  if (pathname.startsWith("/api/v1/agent/lesson-threads/")) {
    return { status: 200, body: lessonBootstrap.thread };
  }
  // Both surfaces.
  if (pathname === "/api/v1/agent/status") {
    return { status: 200, body: { available: true, reason: null, model: "seed-model" } };
  }
  if (pathname === "/api/v1/agent/models") {
    return { status: 200, body: { options: [], default: null, default_source: "platform" } };
  }
  if (pathname === "/api/v1/agent/settings") return { status: 200, body: { tutor_backend: null } };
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

async function waitForServer(baseUrl, child, state) {
  const deadline = Date.now() + 45000;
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

async function attachTracking(page, unseeded) {
  const net = { consoleErrors: [], pageErrors: [] };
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
    let answer;
    if (pathname === "/api/v1/ui/bootstrap") {
      answer = { status: 200, body: { session: signedSession, context: uiContext } };
    } else if (pathname === "/api/v1/ui/context") {
      answer = { status: 200, body: uiContext };
    } else if (pathname === "/api/v1/auth/session") {
      answer = { status: 200, body: signedSession };
    } else {
      answer = seedResponse(pathname);
    }
    if (!answer) unseeded.push(`${request.method()} ${pathname}${url.search}`);
    await route.fulfill(json(answer?.status ?? 200, answer?.body ?? {}));
  });
  return net;
}

async function openPage(browser, viewport, baseUrl, target, ready) {
  const context = await browser.newContext({
    viewport,
    colorScheme: "light",
    reducedMotion: "reduce",
    locale: "en-US",
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const unseeded = [];
  const net = await attachTracking(page, unseeded);
  const response = await page.goto(`${baseUrl}${target}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector(ready, { timeout: 25000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  return { context, page, net, unseeded, status: response?.status() ?? 0 };
}

async function measureSurface(page) {
  return page.evaluate(() => {
    const panel = document.getElementById("lesson-outline");
    const beam = document.querySelector(".max-w-content-feature");
    const sheet = beam?.querySelector(".space-y-6.p-panel");
    const boxes = sheet
      ? [...sheet.querySelectorAll(":scope > [id^='block-']")]
      : [];
    const round = value => Math.round(value);
    const rect = element => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { left: round(box.left), top: round(box.top), width: round(box.width), height: round(box.height) };
    };
    const style = element => (element ? getComputedStyle(element) : null);
    const panelStyle = style(panel);
    return {
      panel: panel
        ? {
            present: true,
            position: panelStyle.position,
            width: round(panel.getBoundingClientRect().width),
            left: round(panel.getBoundingClientRect().left),
            role: panel.getAttribute("role"),
            ariaModal: panel.getAttribute("aria-modal"),
          }
        : { present: false },
      scrims: [...document.querySelectorAll("div[aria-hidden='true']")].filter(element =>
        element.className.includes("bg-overlay"),
      ).length,
      beam: beam
        ? {
            maxWidth: style(beam).maxWidth,
            padding: [
              style(beam).paddingTop,
              style(beam).paddingRight,
              style(beam).paddingBottom,
              style(beam).paddingLeft,
            ],
            rect: rect(beam),
          }
        : null,
      sheet: sheet
        ? {
            marginTop: style(sheet).marginTop,
            padding: style(sheet).paddingTop,
            rowGap: style(sheet).rowGap,
            borderRadius: style(sheet).borderRadius,
            rect: rect(sheet),
          }
        : null,
      boxes: boxes.map(node => ({
        id: node.id,
        maxWidth: style(node).maxWidth,
        width: round(node.getBoundingClientRect().width),
        className: node.className,
      })),
      // `space-y-6` is a margin on each following box, so the visual gap is
      // the honest measure of the sheet's spacing (rowGap stays "normal").
      blockGaps: boxes.slice(1).map((node, index) =>
        round(node.getBoundingClientRect().top - boxes[index].getBoundingClientRect().bottom),
      ),
      document: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      },
    };
  });
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function compareSurface(preview, learner) {
  return {
    beamPadding: same(preview.beam?.padding, learner.beam?.padding),
    beamMaxWidth: same(preview.beam?.maxWidth, learner.beam?.maxWidth),
    sheetPadding: same(preview.sheet?.padding, learner.sheet?.padding),
    sheetGap: same(preview.sheet?.rowGap, learner.sheet?.rowGap),
    blockGaps: same(preview.blockGaps, learner.blockGaps),
    sheetRadius: same(preview.sheet?.borderRadius, learner.sheet?.borderRadius),
    sheetMarginTop: same(preview.sheet?.marginTop, learner.sheet?.marginTop),
    sheetWidth: same(preview.sheet?.rect?.width, learner.sheet?.rect?.width),
    blockIds: same(
      preview.boxes.map(box => box.id),
      learner.boxes.map(box => box.id),
    ),
    blockMaxWidths: same(
      preview.boxes.map(box => box.maxWidth),
      learner.boxes.map(box => box.maxWidth),
    ),
    blockWidths: same(
      preview.boxes.map(box => box.width),
      learner.boxes.map(box => box.width),
    ),
  };
}

/** Tab until the control with this accessible name owns focus (a real keyboard path). */
async function tabTo(page, name, limit = 60) {
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press("Tab");
    const active = await page.evaluate(() => {
      const element = document.activeElement;
      return {
        label: element?.getAttribute("aria-label") ?? "",
        text: (element?.textContent ?? "").trim().slice(0, 60),
        tag: element?.tagName ?? "",
      };
    });
    if (active.label === name || active.text === name) return active;
  }
  return null;
}

async function keyboardPreviewOutline(page) {
  const opener = await tabTo(page, "Course outline");
  const focusStyle = await page.evaluate(() => {
    const element = document.activeElement;
    const style = element ? getComputedStyle(element) : null;
    return {
      matchesFocusVisible: element?.matches(":focus-visible") ?? false,
      outlineStyle: style?.outlineStyle ?? null,
      outlineWidth: style?.outlineWidth ?? null,
      outlineColor: style?.outlineColor ?? null,
    };
  });
  await page.screenshot({ path: path.join(SHOTS_DIR, "preview-390-keyboard-focus.png") });
  await page.keyboard.press("Enter");
  await page.waitForSelector('#lesson-outline[role="dialog"]', { timeout: 5000 });
  const afterOpen = await page.evaluate(() => {
    const panel = document.getElementById("lesson-outline");
    return {
      inside: panel?.contains(document.activeElement) ?? false,
      activeLabel: document.activeElement?.getAttribute("aria-label") ?? null,
    };
  });
  await page.keyboard.press("Shift+Tab");
  const afterWrap = await page.evaluate(() => {
    const panel = document.getElementById("lesson-outline");
    return { inside: panel?.contains(document.activeElement) ?? false };
  });
  await page.keyboard.press("Escape");
  await page.waitForSelector("#lesson-outline", { state: "detached", timeout: 5000 });
  const afterClose = await page.evaluate(() => ({
    openerFocused: (document.activeElement?.textContent ?? "").trim() === "Course outline",
  }));
  return { opener, focusStyle, afterOpen, afterWrap, afterClose };
}

async function learnerOutlineOpen(page) {
  const menu = page.getByRole("button", { name: "More actions" });
  await menu.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Show lesson outline" });
  await item.waitFor({ timeout: 5000 });
  await item.focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector('#lesson-outline[role="dialog"]', { timeout: 5000 });
}

async function runViewport(browser, viewport, baseUrl) {
  const label = viewport.width === 1440 ? "1440" : "390";
  const result = { viewport, checks: {}, unseeded: [] };
  const preview = await openPage(
    browser,
    viewport,
    baseUrl,
    `/create/courses/${COURSE_ID}/preview`,
    ".max-w-content-feature",
  );
  try {
    result.previewStatus = preview.status;
    result.preview = await measureSurface(preview.page);
    await preview.page.screenshot({ path: path.join(SHOTS_DIR, `preview-${label}.png`) });
    result.checks.previewNoHorizontalOverflow = result.preview.document.horizontalOverflow === false;

    if (viewport.width === 390) {
      result.previewKeyboard = await keyboardPreviewOutline(preview.page);
      result.checks.previewKeyboardPath =
        result.previewKeyboard.focusStyle.matchesFocusVisible === true &&
        result.previewKeyboard.afterOpen.inside === true &&
        result.previewKeyboard.afterWrap.inside === true &&
        result.previewKeyboard.afterClose.openerFocused === true;
      await preview.page.screenshot({ path: path.join(SHOTS_DIR, `preview-390-after-escape.png`) });
      await preview.page.keyboard.press("Escape");
      await preview.page.waitForSelector("#lesson-outline", { state: "detached", timeout: 5000 });
    }

    result.previewUnseeded = [...new Set(preview.unseeded)];
    result.checks.previewSeeded =
      result.previewUnseeded.length === 0;
    result.checks.previewNoConsoleOrPageErrors =
      preview.net.consoleErrors.length === 0 && preview.net.pageErrors.length === 0;
    result.previewConsoleErrors = preview.net.consoleErrors;
    result.previewPageErrors = preview.net.pageErrors;
  } finally {
    await preview.context.close();
  }

  const learner = await openPage(
    browser,
    viewport,
    baseUrl,
    `/learn/courses/${ENROLLMENT_ID}/lessons/${LESSON_ID}?mode=lesson`,
    "main .max-w-content-feature",
  );
  try {
    result.learnerStatus = learner.status;
    result.learner = await measureSurface(learner.page);
    await learner.page.screenshot({ path: path.join(SHOTS_DIR, `learner-${label}.png`) });
    result.checks.learnerNoHorizontalOverflow = result.learner.document.horizontalOverflow === false;

    if (viewport.width === 1440) {
      // The tutor column is the learner-only extra at 1440. Close it so both
      // surfaces have the same columns, then compare like for like.
      await learner.page.getByRole("button", { name: "Tutor panel" }).click();
      await learner.page.waitForSelector("#lesson-chat", { state: "detached", timeout: 5000 });
      await learner.page.waitForTimeout(300);
      result.learnerNoTutor = await measureSurface(learner.page);
      result.checks.outlineFixedOnBoth =
        result.preview.panel.position === "static" &&
        result.learnerNoTutor.panel.position === "static";
      result.checks.outlineWidthSame = result.preview.panel.width === result.learnerNoTutor.panel.width;
      result.sameCase = compareSurface(result.preview, result.learnerNoTutor);
    } else {
      await learnerOutlineOpen(learner.page);
      const learnerDrawer = await measureSurface(learner.page);
      result.learnerDrawer = learnerDrawer;
      // Preview is reopened only to measure its drawer, then closed.
      const previewDrawer = await openPage(
        browser,
        viewport,
        baseUrl,
        `/create/courses/${COURSE_ID}/preview`,
        ".max-w-content-feature",
      );
      try {
        await tabTo(previewDrawer.page, "Course outline");
        await previewDrawer.page.keyboard.press("Enter");
        await previewDrawer.page.waitForSelector('#lesson-outline[role="dialog"]', { timeout: 5000 });
        result.previewDrawer = await measureSurface(previewDrawer.page);
        await previewDrawer.page.screenshot({ path: path.join(SHOTS_DIR, "preview-390-outline-open.png") });
      } finally {
        await previewDrawer.context.close();
      }
      await learner.page.screenshot({ path: path.join(SHOTS_DIR, "learner-390-outline.png") });
      result.checks.outlineFloatsOnBothOpen =
        result.previewDrawer.panel.position === "absolute" &&
        learnerDrawer.panel.position === "absolute";
      result.checks.drawerWidthSame =
        result.previewDrawer.panel.width === learnerDrawer.panel.width;
      result.checks.drawerIsDialogOnBoth =
        result.previewDrawer.panel.role === "dialog" &&
        learnerDrawer.panel.role === "dialog" &&
        result.previewDrawer.panel.ariaModal === "true" &&
        learnerDrawer.panel.ariaModal === "true";
      result.checks.scrimOnBoth =
        result.previewDrawer.scrims >= 1 && learnerDrawer.scrims >= 1;
      result.sameCase = compareSurface(result.preview, result.learner);

      // The learner route is measured with the drawer closed again so the
      // reading boxes compare against the preview's closed state.
      await learner.page.keyboard.press("Escape");
      await learner.page.waitForSelector("#lesson-outline", { state: "detached", timeout: 5000 });
    }

    result.checks.sameBeamPadding = result.sameCase.beamPadding === true;
    result.checks.sameBeamMaxWidth = result.sameCase.beamMaxWidth === true;
    result.checks.sameSheetPadding = result.sameCase.sheetPadding === true;
    result.checks.sameSheetGap = result.sameCase.sheetGap === true;
    result.checks.sameBlockGaps = result.sameCase.blockGaps === true;
    result.checks.sameSheetRadius = result.sameCase.sheetRadius === true;
    result.checks.sameSheetMarginTop = result.sameCase.sheetMarginTop === true;
    result.checks.sameSheetWidth = result.sameCase.sheetWidth === true;
    result.checks.sameBlockIds = result.sameCase.blockIds === true;
    result.checks.sameBlockMaxWidths = result.sameCase.blockMaxWidths === true;
    result.checks.sameBlockWidths = result.sameCase.blockWidths === true;

    result.learnerUnseeded = [...new Set(learner.unseeded)];
    result.checks.learnerSeeded = result.learnerUnseeded.length === 0;
    result.checks.learnerNoConsoleOrPageErrors =
      learner.net.consoleErrors.length === 0 && learner.net.pageErrors.length === 0;
    result.learnerConsoleErrors = learner.net.consoleErrors;
    result.learnerPageErrors = learner.net.pageErrors;
  } finally {
    await learner.context.close();
  }

  result.failures = Object.entries(result.checks)
    .filter(([, ok]) => ok !== true)
    .map(([name]) => name);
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
    await waitForServer(baseUrl, child, state);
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
