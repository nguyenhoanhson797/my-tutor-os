#!/usr/bin/env node
/**
 * Item 522 browser evidence: lesson/tutor quiz card rejected submit -> retry -> graded.
 *
 * Serves the production build (`.next`, made by `npm run build`) with `next start`
 * on a loopback port. Every `/api/v1/**` request is fulfilled by Playwright from
 * the seed fixture below; no backend, database, Docker stack or owner data is
 * contacted. The server child is spawned with `windowsHide: true` and killed by
 * its exact PID in `finally`.
 */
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
const STANDALONE_DIR = path.join(WEB_ROOT, ".next", "standalone");
const SERVER_JS = path.join(STANDALONE_DIR, "server.js");
const requireFromWeb = createRequire(path.join(WEB_ROOT, "package.json"));
const { chromium } = requireFromWeb("playwright");

const ROUTE = "/learn/courses/e1/lessons/l1?mode=tutor";
const CARD_NAME = "Quick check: Plants";

const session = {
  user: { id: "u1", email: "learner@example.test", display_name: "Learner" },
  tenant: { id: "t1", name: "Study", kind: "personal" },
  memberships: [{ tenant_id: "t1", name: "Study", role: "learner" }],
  csrf_token: "fixture-csrf",
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-12-20T00:00:00Z",
  etag: '"fixture"',
  ttl_seconds: 60,
  actor: { user_id: "u1", display_name: "Learner", email_verified: true, is_operator: false },
  tenant: { id: "t1", kind: "personal", name: "Study", role: "learner" },
  memberships: [{ tenant_id: "t1", name: "Study", kind: "personal", role: "learner" }],
  capabilities: {
    learn: true,
    create: false,
    publish: false,
    discover: true,
    operate: false,
    agent: { available: true, reason: null, states: ["ready", "working", "needs_review", "failed"] },
    organization: { library: false, assignments: false, report: false, manage: false },
    catalog: { preview: true, review: "none", report: false },
    commerce_available: false,
  },
  modes: [
    {
      key: "learn",
      label: "Learn",
      sections: [
        { key: "today", label: "Today", href: "/learn/today", population: "own" },
        { key: "courses", label: "My Courses", href: "/learn/courses", population: "own" },
      ],
    },
  ],
  labels: {},
  unsupported: [],
};

const blocks = [
  { id: "h1", type: "heading", schemaVersion: 1, data: { text: "How Plants Make Food", level: 2 } },
  {
    id: "r1",
    type: "rich_text",
    schemaVersion: 1,
    data: {
      markdown:
        "Plants absorb carbon dioxide and water and use sunlight to make food. Chlorophyll captures the sunlight.",
    },
  },
];

const modules = [
  {
    id: "m1",
    title: "Plants",
    position: 1,
    lessons: [
      { id: "l1", title: "How Plants Make Food", position: 1, blocks },
      { id: "l2", title: "Plant Cells", position: 2, blocks: [] },
    ],
  },
];

const release = {
  id: "rel1",
  course_id: "c1",
  title: "Biology Start",
  description: "",
  release_number: 1,
  content_hash: "fixture",
  published_at: "2026-12-01T00:00:00Z",
  modules,
};

const reader = {
  enrollment_id: "e1",
  release_id: "rel1",
  lesson: { id: "l1", title: "How Plants Make Food", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: ["h1", "r1"], resume_block_id: "r1", practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

const CARD = {
  type: "quiz",
  quiz_id: "quiz-1",
  title: CARD_NAME,
  lesson_ref: { enrollment_id: "e1", lesson_id: "l1" },
  questions: [
    {
      id: "qa",
      kind: "choice",
      prompt: "Which gas do plants take in?",
      options: [
        { id: "o1", text: "Oxygen" },
        { id: "o2", text: "Carbon dioxide" },
      ],
      source_block_id: "r1",
    },
    {
      id: "qb",
      kind: "short",
      prompt: "Where does the energy come from?",
      source_block_id: "r1",
    },
  ],
};

const RESULT = {
  type: "quiz_result",
  quiz_id: "quiz-1",
  title: CARD_NAME,
  results: [
    {
      question_id: "qa",
      verdict: "correct",
      feedback: "Plants take in carbon dioxide.",
      recorded: true,
      pointer: { lesson_id: "l1", block_id: "r1", quote: "Plants absorb carbon dioxide." },
    },
    {
      question_id: "qb",
      verdict: "partial",
      feedback: "Sunlight is right; say it is captured by chlorophyll.",
      recorded: false,
      pointer: { lesson_id: "l1", block_id: "r1", quote: "Chlorophyll captures sunlight." },
    },
  ],
  summary: { total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 },
};

const quizTurn = {
  task_id: "task-quiz",
  anchor_block_id: "r1",
  message: "Quiz me on this.",
  reply: "Here is a quick check.",
  remembered: [],
  turn: "chat",
  created_at: "2026-12-20T12:00:00Z",
  quiz: CARD,
};

const gradeTurn = {
  task_id: "task-retry-1",
  anchor_block_id: "r1",
  message: "1. Oxygen\n2. sunlight energy",
  reply: "You got 1 of 2 right.",
  remembered: [],
  turn: "chat",
  created_at: "2026-12-20T12:05:00Z",
  quiz_results: [RESULT],
};

const note = blockId => ({
  enrollment_id: "e1",
  block_id: blockId,
  text: "",
  reflection: "",
  bookmarked: false,
  updated_at: null,
});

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

function makeSeed(failureMode) {
  const seed = {
    failureMode,
    submitAttempts: 0,
    graded: false,
    submitPayloads: [],
    calls: [],
    fallbackCalls: [],
  };
  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    seed.calls.push({ method, path: pathname, search: url.search });
    const json = (status, body) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify(body),
      });
    if (pathname === "/api/v1/ui/bootstrap") {
      return json(200, { session, context: uiContext });
    }
    if (pathname === "/api/v1/auth/session") return json(200, session);
    if (pathname === "/api/v1/ui/context") return json(200, uiContext);
    if (pathname === "/api/v1/enrollments/e1") {
      return json(200, {
        id: "e1",
        release_id: "rel1",
        course_id: "c1",
        learner_id: "u1",
        status: "active",
        resume_lesson_id: "l1",
        completed_lesson_ids: [],
        progress_percent: 40,
      });
    }
    if (pathname === "/api/v1/releases/rel1") return json(200, release);
    if (pathname === "/api/v1/enrollments/e1/lessons/l1") return json(200, reader);
    if (pathname === "/api/v1/enrollments/e1/attempts") {
      return json(200, { items: [], next_cursor: null });
    }
    const noteMatch = pathname.match(/^\/api\/v1\/enrollments\/e1\/notes\/(.+)$/);
    if (noteMatch) return json(200, note(decodeURIComponent(noteMatch[1])));
    if (pathname === "/api/v1/agent/status") {
      return json(200, { available: true, reason: null, model: "fixture" });
    }
    if (pathname === "/api/v1/lesson-settings") {
      if (method === "PUT") return json(200, { view: "tutor", lead: "only_when_asked" });
      return json(200, { view: "tutor", lead: "only_when_asked" });
    }
    if (pathname === "/api/v1/agent/lesson-threads/e1/l1") {
      return json(200, {
        conversation_id: "thread-1",
        turns: seed.graded ? [quizTurn, gradeTurn] : [quizTurn],
      });
    }
    if (pathname === "/api/v1/agent/tasks" && method === "POST") {
      const body = request.postDataJSON();
      const inputs = body?.inputs ?? {};
      if (!inputs.user_turn) {
        seed.fallbackCalls.push({ method, path: pathname, reason: "unexpected non-quiz task POST" });
        return json(400, { code: "validation_error", message: "Fixture expects a quiz submit.", details: {} });
      }
      seed.submitAttempts += 1;
      seed.submitPayloads.push(body);
      if (seed.submitAttempts === 1) {
        if (seed.failureMode === "422") {
          return json(422, {
            code: "validation_error",
            message: "Validation error",
            details: {},
          });
        }
        return route.abort("failed");
      }
      seed.graded = true;
      return json(202, { id: "task-retry-1" });
    }
    if (pathname.startsWith("/api/v1/agent/tasks/task-retry-1/stream")) {
      // A short empty SSE body ends before stream_done, so the hook resumes through events.
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: "",
      });
    }
    if (pathname === "/api/v1/agent/tasks/task-retry-1/events") {
      return json(200, {
        events: [
          { seq: 1, type: "content", payload: { text: "You got 1 of 2 right." } },
          { seq: 2, type: "quiz_result", payload: RESULT },
        ],
        next_seq: 2,
        done: true,
      });
    }
    if (pathname === "/api/v1/agent/tasks/task-retry-1") {
      return json(200, {
        state: "succeeded",
        output: { text: "You got 1 of 2 right." },
        error_code: null,
      });
    }
    seed.fallbackCalls.push({ method, path: pathname });
    return json(200, { items: [], next_cursor: null });
  }
  return { seed, handle };
}

async function describeActive(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    const label = el.labels && el.labels[0] ? el.labels[0].textContent || "" : "";
    const outlineVisible = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
    const shadowVisible = Boolean(cs.boxShadow && cs.boxShadow !== "none");
    return {
      tag: el.tagName,
      type: el.getAttribute("type"),
      role: el.getAttribute("role"),
      name: el.getAttribute("name"),
      ariaLabel: el.getAttribute("aria-label"),
      label: label.trim().replace(/\s+/g, " ").slice(0, 100),
      text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 100),
      checked: typeof el.checked === "boolean" ? el.checked : null,
      disabled: typeof el.disabled === "boolean" ? el.disabled : null,
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: shadowVisible ? "present" : "none",
      focusVisible: outlineVisible || shadowVisible,
    };
  });
}

async function tabUntil(page, predicate, max = 500) {
  const stops = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    const active = await describeActive(page);
    stops.push(active);
    if (active && predicate(active)) return { reached: true, stops };
  }
  return { reached: false, stops };
}

async function cardState(page, card) {
  return card.evaluate(section => {
    const alert = section.querySelector('[role="alert"]');
    const status = section.querySelector('[role="status"]');
    const radios = [...section.querySelectorAll('input[type="radio"]')];
    const textarea = section.querySelector("textarea");
    const buttons = [...section.querySelectorAll("button")].map(button => ({
      text: (button.textContent || "").trim().replace(/\s+/g, " "),
      disabled: button.disabled,
      ariaLabel: button.getAttribute("aria-label"),
    }));
    return {
      alertText: alert ? (alert.textContent || "").trim() : null,
      statusText: status ? (status.textContent || "").trim() : null,
      radios: radios.map(radio => ({
        value: radio.value,
        checked: radio.checked,
        ownDisabled: radio.disabled,
        disabled: radio.matches(":disabled"),
        label: radio.labels && radio.labels[0] ? (radio.labels[0].textContent || "").trim() : "",
      })),
      textarea: textarea
        ? {
            value: textarea.value,
            ownDisabled: textarea.disabled,
            disabled: textarea.matches(":disabled"),
          }
        : null,
      buttons,
      verdictBadges: [...section.querySelectorAll("span")].map(el => (el.textContent || "").trim()),
      reviewLinks: [...section.querySelectorAll('a[href*="/learn/courses/"]')].map(link => ({
        text: (link.textContent || "").trim().replace(/\s+/g, " "),
        href: link.getAttribute("href"),
      })),
    };
  });
}

function overflowMetrics(page) {
  return page.evaluate(() => ({
    innerWidth: window.innerWidth,
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
}

function isExpectedFailureConsole(entry, failureMode) {
  const text = entry.text || "";
  const url = entry.url || "";
  const taskUrl = url.includes("/api/v1/agent/tasks");
  const resourceLine = /Failed to load resource|net::ERR_FAILED|Failed to fetch/i.test(text);
  if (!resourceLine) return false;
  if (taskUrl) return true;
  if (failureMode === "422" && /\b422\b/.test(text)) return true;
  if (failureMode === "network" && /ERR_FAILED|Failed to fetch|NetworkError/i.test(text)) return true;
  return false;
}

async function runScenario(browser, baseUrl, viewport, failureMode, captureShots) {
  const width = viewport.width;
  const { seed, handle } = makeSeed(failureMode);
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const consoleMessages = [];
  const pageErrors = [];
  page.on("console", message => {
    if (message.type() === "error") {
      consoleMessages.push({ text: message.text(), url: message.location()?.url ?? null });
    }
  });
  page.on("pageerror", error => pageErrors.push(String(error)));
  await page.route("**/api/v1/**", handle);

  const result = {
    failureMode,
    viewport,
    route: ROUTE,
    keyboard: { keys: [], targets: [], screenshotFiles: [] },
    consoleMessages: [],
    expectedConsoleMessages: [],
    unexpectedConsoleMessages: [],
    pageErrors: [],
    ok: false,
  };

  try {
    const response = await page.goto(`${baseUrl}${ROUTE}`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    result.httpStatus = response?.status() ?? null;
    await page.getByRole("log", { name: "Tutor conversation" }).waitFor({ timeout: 60000 });
    const card = page.getByRole("region", { name: CARD_NAME });
    await card.waitFor({ state: "visible", timeout: 60000 });
    result.initialState = await cardState(page, card);

    const press = async key => {
      result.keyboard.keys.push(key);
      await page.keyboard.press(key);
    };
    const keyType = async text => {
      result.keyboard.keys.push(`type:${text}`);
      await page.keyboard.type(text);
    };

    // Keyboard: Tab into the choice group, ArrowDown selects Carbon dioxide.
    const radioStop = await tabUntil(
      page,
      active => active?.type === "radio" && active.label.includes("Oxygen"),
    );
    result.keyboard.targets.push({ step: "radio-group", reached: radioStop.reached, active: radioStop.stops.at(-1), tabStops: radioStop.stops.length });
    if (!radioStop.reached) throw new Error("Tab did not reach the first quiz radio");
    await press("ArrowDown");
    const selected = await describeActive(page);
    result.keyboard.targets.push({ step: "select-carbon-dioxide", active: selected });

    const textboxStop = await tabUntil(
      page,
      active => active?.tag === "TEXTAREA" && active.ariaLabel === "Where does the energy come from?",
      radioStop.stops.length + 60,
    );
    result.keyboard.targets.push({ step: "answer-textbox", reached: textboxStop.reached, active: textboxStop.stops.at(-1), tabStops: textboxStop.stops.length });
    if (!textboxStop.reached) throw new Error("Tab did not reach the short-answer textbox");
    await keyType("sunlight");

    const submitStop = await tabUntil(page, active => active?.tag === "BUTTON" && active.text === "Submit", 20);
    result.keyboard.targets.push({ step: "submit-button", reached: submitStop.reached, active: submitStop.stops.at(-1), tabStops: submitStop.stops.length });
    if (!submitStop.reached) throw new Error("Tab did not reach the Submit button");
    result.beforeSubmit = await cardState(page, card);
    await press("Enter");

    await card.getByRole("alert").waitFor({ state: "visible", timeout: 15000 });
    result.failureState = await cardState(page, card);
    result.submitAttemptsAtFailure = seed.submitAttempts;
    result.failureOverflow = await overflowMetrics(page);
    result.failureFocusAfterRejected = await describeActive(page);

    if (captureShots) {
      await card.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      const viewportPath = path.join(SHOTS_DIR, `quiz-${failureMode}-failure-${width}.png`);
      const cardPath = path.join(SHOTS_DIR, `quiz-${failureMode}-failure-card-${width}.png`);
      await page.screenshot({ path: viewportPath, animations: "disabled" });
      await card.screenshot({ path: cardPath, animations: "disabled" });
      result.keyboard.screenshotFiles.push(
        { name: path.basename(viewportPath), path: `docs/evidence/item522/screenshots/${path.basename(viewportPath)}` },
        { name: path.basename(cardPath), path: `docs/evidence/item522/screenshots/${path.basename(cardPath)}` },
      );
    }

    // Keyboard: edit the preserved answer and resubmit through Try again.
    // Clicking Submit removed it; focus fell back to body, so Tab starts at the page start.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    const editRadioStop = await tabUntil(
      page,
      active => active?.type === "radio" && active.label.includes("Carbon dioxide"),
    );
    result.keyboard.targets.push({ step: "re-enter-radio-group", reached: editRadioStop.reached, active: editRadioStop.stops.at(-1), tabStops: editRadioStop.stops.length });
    if (!editRadioStop.reached) throw new Error("Tab did not reach the checked radio after the rejected submit");
    await press("ArrowUp");
    const editedChoice = await describeActive(page);
    result.keyboard.targets.push({ step: "edit-choice-oxygen", active: editedChoice });

    const editTextboxStop = await tabUntil(
      page,
      active => active?.tag === "TEXTAREA" && active.ariaLabel === "Where does the energy come from?",
      editRadioStop.stops.length + 60,
    );
    result.keyboard.targets.push({ step: "edit-textbox", reached: editTextboxStop.reached, active: editTextboxStop.stops.at(-1), tabStops: editTextboxStop.stops.length });
    if (!editTextboxStop.reached) throw new Error("Tab did not reach the textbox for the edit");
    await press("Control+A");
    await keyType("sunlight energy");

    const retryStop = await tabUntil(
      page,
      active => active?.tag === "BUTTON" && active.text === "Try again",
      20,
    );
    result.keyboard.targets.push({ step: "try-again-button", reached: retryStop.reached, active: retryStop.stops.at(-1), tabStops: retryStop.stops.length });
    if (!retryStop.reached) throw new Error("Tab did not reach the Try again button");
    result.beforeRetry = await cardState(page, card);
    await press("Enter");

    await card.getByText("Score: 1 of 2 correct").waitFor({ state: "visible", timeout: 20000 });
    result.successState = await cardState(page, card);
    result.successFeedbackCount = await card.getByText("Plants take in carbon dioxide.").count();
    result.successOverflow = await overflowMetrics(page);
    result.submitAttemptsFinal = seed.submitAttempts;
    result.submitPayloads = seed.submitPayloads;
    result.graded = seed.graded;
    result.reviewInLessonAvailable = (await card.getByRole("link", { name: "Review in the lesson" }).count()) === 2;
    result.successFocusAfterRetry = await describeActive(page);

    if (captureShots) {
      await card.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      const viewportPath = path.join(SHOTS_DIR, `quiz-${failureMode}-success-${width}.png`);
      const cardPath = path.join(SHOTS_DIR, `quiz-${failureMode}-success-card-${width}.png`);
      await page.screenshot({ path: viewportPath, animations: "disabled" });
      await card.screenshot({ path: cardPath, animations: "disabled" });
      result.keyboard.screenshotFiles.push(
        { name: path.basename(viewportPath), path: `docs/evidence/item522/screenshots/${path.basename(viewportPath)}` },
        { name: path.basename(cardPath), path: `docs/evidence/item522/screenshots/${path.basename(cardPath)}` },
      );
    }

    result.apiCallCounts = {
      total: seed.calls.length,
      fallback: seed.fallbackCalls,
      postTasks: seed.calls.filter(call => call.method === "POST" && call.path === "/api/v1/agent/tasks").length,
    };

    const failure = result.failureState;
    const success = result.successState;
    const firstPayload = result.submitPayloads[0];
    const secondPayload = result.submitPayloads[1];
    const expectedFirstAnswers = [
      { question_id: "qa", choice_id: "o2" },
      { question_id: "qb", text: "sunlight" },
    ];
    const expectedSecondAnswers = [
      { question_id: "qa", choice_id: "o1" },
      { question_id: "qb", text: "sunlight energy" },
    ];
    const cardAlertsAndEditable =
      failure.alertText === "We could not check these answers." &&
      failure.statusText === null &&
      failure.buttons.some(button => button.text === "Try again" && !button.disabled) &&
      failure.radios.every(radio => !radio.disabled && (radio.checked === (radio.value === "o2"))) &&
      failure.textarea?.disabled === false &&
      failure.textarea?.value === "sunlight";
    const successGraded =
      success.alertText === null &&
      success.statusText === null &&
      success.verdictBadges.includes("Correct") &&
      success.verdictBadges.includes("Partly correct") &&
      result.successFeedbackCount === 1 &&
      success.reviewLinks.length === 2 &&
      success.radios.every(radio => radio.disabled) &&
      success.textarea?.disabled === true &&
      success.buttons.every(button => button.text !== "Try again" && button.text !== "Submit");
    const focusOk = ["radio-group", "answer-textbox", "submit-button", "re-enter-radio-group", "edit-textbox", "try-again-button"].every(
      step => result.keyboard.targets.find(target => target.step === step)?.active?.focusVisible === true,
    );
    const payloadOk =
      seed.submitAttempts === 2 &&
      JSON.stringify(firstPayload?.inputs?.user_turn) ===
        JSON.stringify({ type: "quiz_answers", quiz_id: "quiz-1", answers: expectedFirstAnswers }) &&
      firstPayload?.inputs?.message === "1. Carbon dioxide\n2. sunlight" &&
      JSON.stringify(secondPayload?.inputs?.user_turn) ===
        JSON.stringify({ type: "quiz_answers", quiz_id: "quiz-1", answers: expectedSecondAnswers }) &&
      secondPayload?.inputs?.message === "1. Oxygen\n2. sunlight energy";
    const overflowOk = !result.failureOverflow.horizontalOverflow && !result.successOverflow.horizontalOverflow;

    result.consoleMessages = consoleMessages;
    result.expectedConsoleMessages = consoleMessages.filter(entry => isExpectedFailureConsole(entry, failureMode));
    result.unexpectedConsoleMessages = consoleMessages.filter(entry => !isExpectedFailureConsole(entry, failureMode));
    result.pageErrors = pageErrors;
    result.checks = {
      http200: result.httpStatus === 200,
      cardAlertsAndEditable,
      successGraded,
      focusOk,
      payloadOk,
      overflowOk,
      noUnexpectedConsoleErrors: result.unexpectedConsoleMessages.length === 0,
      noPageErrors: pageErrors.length === 0,
      fallbackCallsEmpty: seed.fallbackCalls.length === 0,
    };
    result.ok = Object.values(result.checks).every(Boolean);
  } catch (error) {
    result.error = error instanceof Error ? error.stack ?? error.message : String(error);
    result.consoleMessages = consoleMessages;
    result.expectedConsoleMessages = consoleMessages.filter(entry => isExpectedFailureConsole(entry, failureMode));
    result.unexpectedConsoleMessages = consoleMessages.filter(entry => !isExpectedFailureConsole(entry, failureMode));
    result.pageErrors = pageErrors;
    result.apiCalls = seed.calls;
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
  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: STANDALONE_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NEXT_TELEMETRY_DISABLED: "1",
      MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const serverState = { exited: false, output: "" };
  child.stdout.on("data", chunk => {
    serverState.output = `${serverState.output}${String(chunk)}`.slice(-8000);
  });
  child.stderr.on("data", chunk => {
    serverState.output = `${serverState.output}${String(chunk)}`.slice(-8000);
  });
  child.once("exit", () => {
    serverState.exited = true;
  });
  console.log(`standalone server pid=${child.pid} port=${port}`);

  let browser;
  const results = {
    item: 522,
    generatedAt: new Date().toISOString(),
    productionBuild:
      "monolith/application/web/.next/standalone/server.js (from npm run build exit 0; embedded NEXT_PUBLIC_BUILD_COMMIT 60f84883f8f1)",
    route: ROUTE,
    seedMode:
      "All /api/v1/** requests fulfilled by Playwright from the in-script fixture; MYTUTOROS_API_BASE_URL=http://127.0.0.1:9; no backend, database, Docker stack or owner data contacted.",
    serverPid: child.pid,
    port,
    viewports: {
      desktop: { width: 1440, height: 900 },
      mobile: { width: 390, height: 844 },
    },
    scenarios: [],
    failures: [],
  };
  try {
    await waitForServer(baseUrl, child, serverState);
    browser = await chromium.launch({ headless: true });
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      for (const failureMode of ["422", "network"]) {
        const result = await runScenario(browser, baseUrl, viewport, failureMode, failureMode === "422");
        results.scenarios.push(result);
        console.log(
          `${viewport.width}x${viewport.height} ${failureMode}: ok=${result.ok}` +
            (result.error ? ` error=${result.error.split("\n")[0]}` : ""),
        );
        if (!result.ok) results.failures.push({ viewport, failureMode, checks: result.checks, error: result.error });
      }
    }
    results.ok = results.failures.length === 0;
  } finally {
    if (browser) await browser.close();
    if (!serverState.exited) {
      try {
        child.kill();
      } catch {
        // already gone
      }
    }
    await new Promise(resolve => {
      if (serverState.exited) return resolve();
      const timer = setTimeout(resolve, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    results.serverExited = serverState.exited;
    results.serverOutputTail = serverState.output.slice(-2000);
    fs.writeFileSync(path.join(LOGS_DIR, "browser-server.txt"), serverState.output, "utf8");
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2), "utf8");
    console.log(`browser evidence ok=${results.ok} failures=${results.failures.length} -> ${OUT}`);
    if (!results.ok) process.exitCode = 1;
  }
}

await main();
