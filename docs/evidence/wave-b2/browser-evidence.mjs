// Review wave B2 browser evidence on the production build artifact.
// Hidden next server + headless Chromium, every /api/** answered from seeds.
// Covers issues 584, 585, 590, 591 and 593 on the studio block canvas.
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
            block("30000000-0000-4000-8000-000000000001", "heading", {
              text: "Welcome to algebra",
              level: 2,
            }),
            block("30000000-0000-4000-8000-000000000002", "rich_text", {
              markdown: "Let's explore variables and expressions step by step.",
            }),
            block("30000000-0000-4000-8000-000000000003", "callout", {
              title: "Key idea",
              markdown: "A variable is a name for a value we do not know yet.",
              variant: "info",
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
            block("30000000-0000-4000-8000-000000000005", "flashcards", {
              cards: [{ id: "c1", front: "Expression", back: "Numbers and operations without an equals sign" }],
            }),
            block("30000000-0000-4000-8000-000000000006", "quote", {
              markdown: "Algebra is the language of patterns.",
              attribution: "A teacher",
            }),
            block("30000000-0000-4000-8000-000000000007", "rich_text", {
              markdown: "Try writing a simple expression for each situation.",
            }),
          ],
        },
        {
          id: "20000000-0000-4000-8000-000000000002",
          title: "Variables in practice",
          position: 1,
          blocks: [
            block("30000000-0000-4000-8000-000000000008", "heading", {
              text: "Practice",
              level: 3,
            }),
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
  if (pathname === "/api/v1/courses/course-1") return { status: 200, body: courseDraft };
  if (pathname === "/api/v1/courses") return { status: 200, body: pageOf([courseDraft]) };
  if (pathname === "/api/v1/assets") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/catalog/my-listings") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/courses/course-1/releases") return { status: 200, body: pageOf([]) };
  if (pathname === "/api/v1/agent/courses/course-1/build") {
    return { status: 200, body: { build: null } };
  }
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

function applyOps(content, ops) {
  const next = structuredClone(content);
  for (const op of ops ?? []) {
    const lessons = next.modules.flatMap(module => module.lessons);
    if (op.op === "update_block") {
      for (const lesson of lessons) {
        const index = lesson.blocks.findIndex(item => item.id === op.id);
        if (index >= 0) lesson.blocks[index] = op.block;
      }
    } else if (op.op === "remove_block") {
      for (const lesson of lessons) lesson.blocks = lesson.blocks.filter(item => item.id !== op.id);
    } else if (op.op === "add_block") {
      const lesson = lessons.find(item => item.id === op.lesson_id);
      if (lesson) lesson.blocks.splice(op.index, 0, op.block);
    } else if (op.op === "move_block") {
      const lesson = lessons.find(item => item.id === op.lesson_id);
      if (lesson) {
        const from = lesson.blocks.findIndex(item => item.id === op.id);
        if (from >= 0) {
          const [moved] = lesson.blocks.splice(from, 1);
          lesson.blocks.splice(op.index, 0, moved);
        }
      }
    }
  }
  return next;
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

async function attachTracking(page, draftState, opsCalls, unseeded) {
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
    const method = request.method();
    let answer;
    if (pathname === "/api/v1/ui/bootstrap") {
      answer = { status: 200, body: { session: signedSession, context: uiContext } };
    } else if (pathname === "/api/v1/ui/context") {
      answer = { status: 200, body: uiContext };
    } else if (pathname === "/api/v1/auth/session") {
      answer = { status: 200, body: signedSession };
    } else if (pathname === "/api/v1/courses/course-1/ops" && method === "POST") {
      let payload = null;
      try {
        payload = request.postDataJSON();
      } catch {}
      opsCalls.push(payload);
      draftState.content = applyOps(draftState.content, payload?.ops);
      draftState.revision += 1;
      answer = { status: 200, body: { revision: draftState.revision, content: draftState.content } };
    } else if (pathname.startsWith("/api/v1/courses/course-1/proposals")) {
      answer = { status: 200, body: pageOf([]) };
    } else if (pathname === "/api/v1/courses/course-1/grants") {
      answer = { status: 200, body: pageOf([]) };
    } else {
      answer = seedResponse(pathname);
    }
    if (!answer) unseeded.push(`${method} ${pathname}${url.search}`);
    await route.fulfill(json(answer?.status ?? 200, answer?.body ?? {}));
  });
  return net;
}

async function openBuilder(browser, viewport, baseUrl, draftState, opsCalls, unseeded) {
  const context = await browser.newContext({ viewport, colorScheme: "light" });
  const page = await context.newPage();
  const net = await attachTracking(page, draftState, opsCalls, unseeded);
  const response = await page.goto(`${baseUrl}/create/courses/course-1/builder`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector('[aria-label="Block canvas"]', { timeout: 25000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(700);
  return { context, page, net, status: response?.status() ?? 0 };
}

const cardsOf = page => page.locator("[data-canvas-block-card]");

async function measureBand(page) {
  await cardsOf(page).first().click();
  await page.waitForTimeout(250);
  return page.evaluate(() => {
    const card = document.querySelector("[data-canvas-block-card]");
    const content = card?.querySelector("[data-canvas-block]");
    const bar = card?.querySelector('button[aria-label="Add block after"]')?.closest("div");
    const cardRect = card?.getBoundingClientRect();
    const contentRect = content?.getBoundingClientRect();
    const barRect = bar?.getBoundingClientRect();
    return {
      contentPaddingTop: content ? getComputedStyle(content).paddingTop : null,
      contentPaddingBottom: content ? getComputedStyle(content).paddingBottom : null,
      gapCardTopToContent: cardRect && contentRect ? Math.round(contentRect.top - cardRect.top) : null,
      actionBar: barRect
        ? { top: Math.round(barRect.top), bottom: Math.round(barRect.bottom), right: Math.round(barRect.right) }
        : null,
      actionBarOverlapsContent: Boolean(barRect && contentRect && barRect.bottom > contentRect.top),
    };
  });
}

async function measureRowWidths(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll("[data-canvas-block-card]")].map((card, index) => {
      const content = card.querySelector("[data-canvas-block]");
      const first = content?.firstElementChild;
      const contentRect = content?.getBoundingClientRect();
      const firstRect = first?.getBoundingClientRect();
      return {
        index,
        firstTag: first?.tagName ?? null,
        contentWidth: contentRect ? Math.round(contentRect.width) : null,
        firstWidth: firstRect ? Math.round(firstRect.width) : null,
        delta:
          contentRect && firstRect ? Math.round(contentRect.width - firstRect.width) : null,
      };
    });
  });
}

async function clickAwayForBlock(page, index, outside) {
  const card = cardsOf(page).nth(index);
  await card.scrollIntoViewIfNeeded();
  // Content only: the action bar lives outside [data-canvas-block] and comes
  // and goes with selection, so it must not count as a content change. Start
  // from the read-only view: the builder may open with a block already
  // selected, and an editor's input value is not part of innerText.
  await outside.click();
  await page.waitForTimeout(120);
  const contentText = async () =>
    ((await card.locator("[data-canvas-block]").innerText()) ?? "").replace(/\s+/g, " ").trim();
  const beforeText = await contentText();
  await card.click();
  await page.waitForTimeout(200);
  const field = card
    .locator('[data-canvas-block] :is(input, textarea, select, [contenteditable="true"])')
    .first();
  const hasField = (await field.count()) > 0;
  if (hasField) await field.focus();
  const wasSelected = await card.evaluate(el => el.className.includes("border-brand-text"));
  await outside.click();
  await page.waitForTimeout(250);
  const stillSelected = await card.evaluate(el => el.className.includes("border-brand-text"));
  const afterText = await contentText();
  return {
    index,
    hasField,
    wasSelected,
    exited: wasSelected && !stillSelected,
    contentKept: afterText === beforeText,
    beforeText: beforeText.slice(0, 120),
    afterText: afterText.slice(0, 120),
  };
}

async function headingToolbar(page, opsCalls) {
  const card = cardsOf(page).first();
  await card.click();
  const field = card.locator('[aria-label="Heading text"]');
  await field.focus();
  const bar = page.locator("[data-format-bar]");
  await bar.waitFor({ timeout: 5000 });
  const buttons = await bar
    .locator('button[aria-label^="Heading "]')
    .evaluateAll(nodes =>
      nodes.map(node => ({
        label: node.getAttribute("aria-label"),
        pressed: node.getAttribute("aria-pressed"),
        text: (node.textContent ?? "").trim(),
      })),
    );
  const inBlockLevel = await card.locator('[aria-label="Heading level"]').count();
  await bar.locator('button[aria-label="Heading 4"]').click();
  await page.waitForTimeout(900);
  const pressedAfter = await bar
    .locator('button[aria-label="Heading 4"]')
    .getAttribute("aria-pressed");
  const ops = opsCalls.at(-1)?.ops ?? [];
  return {
    buttons,
    inBlockHeadingLevelSelects: inBlockLevel,
    pressedAfterPickingH4: pressedAfter,
    lastOps: ops.map(op => op.op),
    committedLevel: ops.find(op => op.op === "update_block")?.block?.data?.level ?? null,
  };
}

async function richTextBar(page) {
  const card = cardsOf(page).nth(1);
  await card.click();
  const editable = card.locator('[contenteditable="true"]').first();
  await editable.focus();
  const bar = page.locator("[data-format-bar]");
  await bar.waitFor({ timeout: 5000 });
  const names = await bar
    .locator("button")
    .evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")).filter(Boolean));
  await bar.locator('button[aria-label="More formatting"]').click();
  await page.waitForTimeout(150);
  const menu = await page
    .locator(".ant-dropdown-content ul[role='menu']")
    .last()
    .locator('li[role="menuitem"]')
    .allTextContents();
  // Escape closes the overflow menu and the bar with it; reopen the bar so the
  // screenshot shows the text toolbar, not the block action bar.
  await page.keyboard.press("Escape");
  await editable.focus();
  await bar.waitFor({ timeout: 5000 });
  return { buttons: names, moreMenu: menu.map(text => text.trim()) };
}

async function overflowEvidence(page, last) {
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await page.waitForTimeout(200);
  await last.getByRole("button", { name: "More block actions" }).click();
  await page.waitForTimeout(150);
  const menu = page.locator(".ant-dropdown-content").last();
  const rect = await menu.evaluate(element => {
    const box = element.getBoundingClientRect();
    return {
      left: Math.round(box.left),
      right: Math.round(box.right),
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      width: Math.round(box.width),
      height: Math.round(box.height),
      align: element.getAttribute("data-menu-align"),
      direction: element.getAttribute("data-menu-direction"),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
  rect.insideViewport =
    rect.left >= 0 && rect.right <= rect.viewport.width && rect.top >= 0 && rect.bottom <= rect.viewport.height;
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  // The 16-block insert menu is the long one: it must cap and scroll.
  const firstCard = cardsOf(page).first();
  await firstCard.click();
  await page.waitForTimeout(150);
  await firstCard.getByRole("button", { name: "Add block after" }).click();
  await page.waitForTimeout(150);
  const longMenu = page.locator(".ant-dropdown-content").last();
  const long = await longMenu.evaluate(element => {
    const list = element.querySelector('ul[role="menu"]');
    const box = element.getBoundingClientRect();
    return {
      right: Math.round(box.right),
      bottom: Math.round(box.bottom),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      itemCount: list ? list.querySelectorAll('li[role="menuitem"]').length : 0,
      clientHeight: list?.clientHeight ?? null,
      scrollHeight: list?.scrollHeight ?? null,
      maxHeight: list?.style.maxHeight ?? null,
      overflowY: list ? getComputedStyle(list).overflowY : null,
    };
  });
  await page.screenshot({ path: path.join(SHOTS_DIR, `long-menu-${page.viewportSize().width}.png`) });
  await page.keyboard.press("Escape");
  return { blockOverflow: rect, longMenu: long };
}

async function keyboardEvidence(page) {
  const card = cardsOf(page).first();
  await card.click();
  const field = card.locator('[aria-label="Heading text"]');
  await field.focus();
  const focusStyle = await field.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      matchesFocusVisible: element.matches(":focus-visible"),
    };
  });
  const steps = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    steps.push({
      stillSelected: await card.evaluate(el => el.className.includes("border-brand-text")),
      barPresent: (await page.locator("[data-format-bar]").count()) > 0,
    });
  }
  return { focusStyle, escapeSteps: steps };
}

function collectMetrics(page) {
  return page.evaluate(() => ({
    title: document.title,
    url: window.location.pathname,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    cardCount: document.querySelectorAll("[data-canvas-block-card]").length,
    canvasPresent: document.querySelector('[aria-label="Block canvas"]') !== null,
  }));
}

async function runViewport(browser, viewport, baseUrl, draftState, opsCalls, unseeded) {
  const { context, page, net, status } = await openBuilder(
    browser,
    viewport,
    baseUrl,
    draftState,
    opsCalls,
    unseeded,
  );
  const label = viewport.width === 1440 ? "desktop" : "mobile";
  const result = { viewport, status, checks: {} };
  try {
    result.metrics = await collectMetrics(page);
    await page.screenshot({ path: path.join(SHOTS_DIR, `builder-${label}.png`) });

    result.band = await measureBand(page);
    result.checks.noPaddingBand =
      result.band.contentPaddingTop === "4px" &&
      (result.band.gapCardTopToContent ?? 99) <= 8 &&
      result.band.actionBarOverlapsContent === true;
    await page.screenshot({ path: path.join(SHOTS_DIR, `action-bar-overlay-${label}.png`) });

    result.rowWidths = await measureRowWidths(page);
    // The content wrapper owns a 4px side padding, so an inner row is 8px
    // narrower than the wrapper by design. What must not happen is a type
    // whose inner card is narrower than another type's.
    const innerWidths = result.rowWidths.map(row => row.firstWidth ?? -1);
    const deltas = new Set(result.rowWidths.map(row => row.delta));
    result.checks.oneContentWidth =
      innerWidths.length > 1 &&
      Math.max(...innerWidths) - Math.min(...innerWidths) <= 1 &&
      deltas.size === 1;

    const outside = page.locator('[aria-label="Block canvas"] h1').first();
    result.clickAway = [];
    for (let index = 0; index < (result.metrics.cardCount ?? 0); index += 1) {
      result.clickAway.push(await clickAwayForBlock(page, index, outside));
    }
    result.checks.clickAwayExitsEveryBlock = result.clickAway.every(
      item => item.exited && item.contentKept,
    );

    result.heading = await headingToolbar(page, opsCalls);
    result.checks.blockAwareHeadingBar =
      result.heading.inBlockHeadingLevelSelects === 0 &&
      result.heading.buttons.length === 3 &&
      result.heading.buttons.some(button => button.pressed === "true") &&
      result.heading.pressedAfterPickingH4 === "true" &&
      result.heading.committedLevel === 4;
    await page.screenshot({ path: path.join(SHOTS_DIR, `heading-toolbar-${label}.png`) });

    result.richText = await richTextBar(page);
    result.checks.listTypesInBar =
      result.richText.buttons.includes("Bullet list") &&
      result.richText.buttons.includes("Numbered list") &&
      !result.richText.moreMenu.includes("Numbered list");
    await page.screenshot({ path: path.join(SHOTS_DIR, `text-toolbar-${label}.png`) });

    result.overflow = await overflowEvidence(page, cardsOf(page).last());
    result.checks.overflowInsideViewport =
      result.overflow.blockOverflow.insideViewport === true &&
      result.overflow.blockOverflow.align === "right";
    result.checks.longMenuScrolls =
      result.overflow.longMenu.itemCount === 16 &&
      result.overflow.longMenu.overflowY === "auto" &&
      result.overflow.longMenu.scrollHeight > result.overflow.longMenu.clientHeight &&
      result.overflow.longMenu.bottom <= result.overflow.longMenu.viewport.height + 1;

    result.keyboard = await keyboardEvidence(page);
    result.checks.keyboardFocusVisible =
      result.keyboard.focusStyle.outlineStyle !== "none" &&
      result.keyboard.focusStyle.outlineWidth !== "0px" &&
      result.keyboard.escapeSteps.some(step => step.stillSelected === false);

    result.checks.noHorizontalOverflow = result.metrics.horizontalOverflow === false;
    result.checks.noConsoleOrPageErrors =
      net.consoleErrors.length === 0 && net.pageErrors.length === 0;
    result.consoleErrors = net.consoleErrors;
    result.pageErrors = net.pageErrors;
    await page.screenshot({ path: path.join(SHOTS_DIR, `builder-after-${label}.png`) });
  } finally {
    await context.close();
  }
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
    const draftState = { content: courseDraft, revision: 1 };
    const opsCalls = [];
    const unseeded = [];
    const results = {
      base: process.env.EVIDENCE_BASE ?? null,
      head: process.env.EVIDENCE_HEAD ?? null,
      serverPid: child.pid,
      port,
      seedMode:
        "All /api/** requests fulfilled by Playwright from seeds; no backend, database, Docker stack or owner data contacted.",
      viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } },
      opsCalls: [],
      unseeded,
      runs: {},
      failures: [],
    };
    for (const [label, viewport] of Object.entries(results.viewports)) {
      results.runs[label] = await runViewport(
        browser,
        viewport,
        baseUrl,
        draftState,
        opsCalls,
        unseeded,
      );
      for (const [check, ok] of Object.entries(results.runs[label].checks)) {
        if (!ok) results.failures.push(`${label}: ${check}`);
      }
    }
    results.opsCalls = opsCalls;
    results.unseeded = unseeded;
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
