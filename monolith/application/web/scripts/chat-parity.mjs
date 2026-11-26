/**
 * Chat UI parity harness (item 75, phase 1).
 *
 * Runs the ten checks from docs/architecture/chat-ui-parity.md against one
 * shell and writes one result file:
 *
 *   node scripts/chat-parity.mjs --surface lab --ui next --out .parity/lab-next.json
 *   node scripts/chat-parity.mjs --compare .parity/home-legacy.json .parity/home-next.json
 *
 * No model key is needed: the run points at the same-origin AG-UI fixture, so
 * the card round-trips and the auth/key assertions are real, and the only thing
 * a live key would add is "the turn used the user's own model".
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const args = process.argv.slice(2);
const flag = name => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

const base = (flag("base") ?? process.env.PARITY_URL ?? "http://127.0.0.1:3313").replace(/\/$/, "");
const outPath = path.resolve(flag("out") ?? ".parity/run.json");
const surface = flag("surface") ?? "lab";
const ui = flag("ui") ?? "next";
const endpointPath = flag("endpoint") ?? "/lab/agui-fixture";
const surfacePath = flag("path") ?? (ui === "legacy" ? "/" : "/lab/chat-parity");

/** Standard RunAgentInput fields; anything else we send is our own extension. */
const RUN_INPUT_FIELDS = new Set([
  "threadId",
  "runId",
  "parentRunId",
  "messages",
  "tools",
  "context",
  "forwardedProps",
  "state",
  "resume",
  "protocolVersion",
]);

/**
 * A check is `pass` when every assertion it makes holds, `partial` when what it
 * could observe holds but part of the gate needs a migrated surface, `skip` when
 * the lab cannot exercise it at all, and `fail` when an assertion broke.
 */
const checks = [];
function record(id, name, status, detail, artefacts) {
  checks.push({ id, name, status, detail, ...(artefacts ? { artefacts } : {}) });
}

function rank(status) {
  return { pass: 3, partial: 2, skip: 1, fail: 0 }[status] ?? 0;
}

function compare() {
  const files = args.slice(1);
  const runs = files.map(file => JSON.parse(fs.readFileSync(path.resolve(file), "utf8")));
  const problems = [];
  for (const run of runs) {
    for (const check of run.checks) {
      if (check.status === "fail") problems.push(`${run.ui}/${check.id}: ${check.detail}`);
    }
  }
  if (runs.length === 2) {
    const [before, after] = runs;
    for (const check of after.checks) {
      const previous = before.checks.find(entry => entry.id === check.id);
      if (previous && rank(check.status) < rank(previous.status)) {
        problems.push(`${check.id}: ${before.ui}=${previous.status} -> ${after.ui}=${check.status}`);
      }
    }
  }
  console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
}

if (args[0] === "--compare") {
  compare();
  process.exit(process.exitCode ?? 0);
}

const artefactDir = path.join(path.dirname(outPath), path.basename(outPath, ".json"));
fs.mkdirSync(artefactDir, { recursive: true });

const allowedHosts = new Set(["127.0.0.1", "localhost", "::1"]);
const blockedRequests = [];
const fixturePosts = [];
const consoleErrors = [];
const pageErrors = [];
let fullPageLoads = 0;

const chromiumExecutable = [
  process.env.PARITY_CHROMIUM_PATH,
  path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe"),
  path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1234", "chrome-win64", "chrome.exe"),
].find(candidate => candidate && fs.existsSync(candidate));

const browser = await chromium.launch(
  chromiumExecutable ? { executablePath: chromiumExecutable } : {},
);

const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route("**/*", route => {
  const host = new URL(route.request().url()).hostname;
  if (allowedHosts.has(host)) return route.continue();
  blockedRequests.push({ host, url: route.request().url(), aborted: true });
  return route.abort("blockedbyclient");
});

async function step(name, fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    return { ok: false, error: String(error).split("\n")[0] };
  }
}

async function newPage(run = "?") {
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.setDefaultNavigationTimeout(240_000);
  page.on("load", () => {
    fullPageLoads += 1;
  });
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", error => pageErrors.push(String(error)));
  page.on("requestfailed", request => {
    const host = new URL(request.url()).hostname;
    if (!allowedHosts.has(host)) {
      blockedRequests.push({ host, url: request.url(), reason: request.failure()?.errorText });
    }
  });
  page.on("request", request => {
    if (!request.url().includes(endpointPath)) return;
    let body = null;
    try {
      body = request.postData() ? JSON.parse(request.postData()) : null;
    } catch {
      body = request.postData();
    }
    fixturePosts.push({
      method: request.method(),
      url: request.url(),
      run,
      headers: request.headers(),
      bodyKeys: body && typeof body === "object" ? Object.keys(body).sort() : null,
      toolMessages:
        body && Array.isArray(body.messages)
          ? body.messages
              .filter(message => message.role === "tool")
              .map(message => ({ toolCallId: message.toolCallId, content: message.content }))
          : [],
    });
  });
  return page;
}

let runCounter = 0;
async function openPage() {
  // Label every captured request with the run that produced it.
  const page = await newPage(`run-${++runCounter}`);
  await page.goto(`${base}${surfacePath}`, { waitUntil: "domcontentloaded" });
  await page.locator("textarea").first().waitFor({ timeout: 60_000 });
  return page;
}

async function sendPreset(page) {
  await page.locator("[data-parity-preset]").first().click();
  await page.locator('[data-parity-card="proposal"]').waitFor({ timeout: 60_000 });
}

/**
 * The decision/answer rides a `tool` message whose `content` is the JSON string
 * the card produced, so match it by parsed value, never by a quoted substring.
 */
function toolResultValue(posts, key) {
  for (const post of posts) {
    for (const message of post.toolMessages ?? []) {
      try {
        const parsed = JSON.parse(String(message.content));
        if (parsed && typeof parsed === "object" && key in parsed) return parsed[key];
      } catch {
        // content was not JSON; not one of our cards
      }
    }
  }
  return undefined;
}

const metrics = { clicksToFirstAnswer: 1, fixturePosts: 0, blockedRequests: 0, gzipKb: null };

/* ------------------------------------------------------------------ legacy */
// The legacy shell has no parity markers, so the only honest thing a legacy run
// can say before a surface opts in is "not wired". A real legacy measurement
// needs `--path <product route>` and lands with the first migrated surface.
if (ui === "legacy" && !flag("path")) {
  const names = [
    [1, "Home turn persists and restores"],
    [2, "Lesson dock shares one session with the drawer"],
    [3, "Guided face unchanged"],
    [4, "Builder chat turn and cards"],
    [5, "Cards round-trip end to end"],
    [6, "Session auth on the endpoint"],
    [7, "Per-user key, UI holds nothing"],
    [8, "Thread and history from our store"],
    [9, "Design system and dark mode"],
    [10, "Offline and bundle"],
  ];
  for (const [id, name] of names) {
    record(id, name, "skip", "No legacy shell for this surface yet: pass --path <product route>.");
  }
  fs.mkdirSync(artefactDir, { recursive: true });
  fs.writeFileSync(
    outPath,
    JSON.stringify({ surface, ui, base, path: surfacePath, checkedAt: new Date().toISOString(), checks }, null, 2),
  );
  for (const check of checks) console.log(`SKIP    ${check.id}. ${check.name} — ${check.detail}`);
  console.log(`Result: ${outPath}`);
  process.exit(0);
}

/* ---------------------------------------------------------------- checks 1-4 */
for (const [id, name, why] of [
  [1, "Home turn persists and restores", "no migrated Home surface in PR 1"],
  [2, "Lesson dock shares one session with the drawer", "no migrated lesson surface in PR 1"],
  [3, "Guided face unchanged", "no migrated Guided surface in PR 1"],
  [4, "Builder chat turn and cards", "no migrated builder surface in PR 1"],
]) {
  record(id, name, "skip", `Not exercised: ${why}.`);
}

const five = { approve: false, deny: false, navigate: false, remembered: false, quiz: false, wire: false };
const fiveDetail = [];
let storage = { local: {}, session: {}, dbs: [] };
let probe = null;
let screenshots = false;

/* Run A — approve, cards, quiz, wire shape. */
const runA = await step("run A", async () => {
  const page = await openPage();
  await sendPreset(page);

  const wire = fixturePosts.at(-1);
  five.wire =
    Boolean(wire?.bodyKeys) &&
    wire.bodyKeys.length >= 5 &&
    wire.bodyKeys.every(key => RUN_INPUT_FIELDS.has(key));
  fiveDetail.push(
    five.wire ? `wire keys: ${wire.bodyKeys.join(", ")}` : `wire keys not standard: ${JSON.stringify(wire?.bodyKeys)}`,
  );

  const before = fixturePosts.length;
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator('[data-parity-decision="approved"]').waitFor({ timeout: 30_000 });
  five.approve = toolResultValue(fixturePosts.slice(before), "decision") === "approved";
  if (!five.approve) fiveDetail.push("approve: no tool message carrying decision=approved reached the endpoint");

  await page.locator('[data-parity-card="navigate"]').waitFor({ timeout: 60_000 });
  await page.locator('[data-parity-card="remembered"]').waitFor({ timeout: 30_000 });
  await page.locator('[data-parity-card="quiz"]').waitFor({ timeout: 30_000 });
  five.remembered = (await page.locator('[data-parity-card="remembered"]').count()) === 1;
  if (!five.remembered) fiveDetail.push("remembered: expected exactly one card");

  const beforeQuiz = fixturePosts.length;
  const quiz = await step("quiz", async () => {
    await page.getByRole("button", { name: "Practice", exact: true }).click();
    await page.locator("[data-parity-answered]").waitFor({ timeout: 30_000 });
  });
  five.quiz = quiz.ok;
  if (!quiz.ok) {
    fiveDetail.push(
      `quiz: ${quiz.error}; follow-up run started: ${fixturePosts.length === beforeQuiz ? "no" : "yes"}`,
    );
  }

  storage = await page
    .evaluate(async () => {
      const dbs = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
      return {
        local: Object.fromEntries(Object.entries(localStorage)),
        session: Object.fromEntries(Object.entries(sessionStorage)),
        dbs: dbs.map(db => db.name),
      };
    })
    .catch(() => ({ local: {}, session: {}, dbs: [] }));

  await page.close();
});

if (!runA.ok) fiveDetail.push(`run A: ${runA.error}`);

/* Run B — screenshots, dark probe. */
await step("run B", async () => {
  const page = await openPage();
  await sendPreset(page);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator('[data-parity-card="quiz"]').waitFor({ timeout: 60_000 });
  await page.screenshot({ path: path.join(artefactDir, "cards-light-1440.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(artefactDir, "cards-light-390.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => {
    document.documentElement.dataset.mode = "dark";
    document.documentElement.classList.add("dark");
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(artefactDir, "cards-dark-1440.png") });
  probe = await page.evaluate(() => {
    const card = document.querySelector("[data-parity-card]");
    const style = element => (element ? getComputedStyle(element) : null);
    return {
      htmlMode: document.documentElement.dataset.mode,
      bodyBg: style(document.body)?.backgroundColor,
      cardBg: style(card)?.backgroundColor,
      cardColor: style(card)?.color,
    };
  });
  screenshots = true;
  await page.close();
});

/* Run C — navigate click, no full reload. */
await step("run C", async () => {
  const page = await openPage();
  await sendPreset(page);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator('[data-parity-card="navigate"]').waitFor({ timeout: 60_000 });
  const loadsBefore = fullPageLoads;
  const urlBefore = page.url();
  await page.getByRole("button", { name: "Week 2: Practice", exact: true }).click();
  await page.waitForFunction(previous => location.href !== previous, urlBefore, { timeout: 20_000 });
  five.navigate = fullPageLoads === loadsBefore && page.url() !== urlBefore;
  if (!five.navigate) {
    fiveDetail.push(
      `navigate: full page load=${fullPageLoads !== loadsBefore}, url changed=${page.url() !== urlBefore}`,
    );
  }
  await page.close();
});

/* Run D — deny continues the run. */
await step("run D", async () => {
  const page = await openPage();
  await sendPreset(page);
  const before = fixturePosts.length;
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator('[data-parity-decision="denied"]').waitFor({ timeout: 30_000 });
  const onWire = toolResultValue(fixturePosts.slice(before), "decision") === "denied";
  const navigateGone = (await page.locator('[data-parity-card="navigate"]').count()) === 0;
  await page.screenshot({ path: path.join(artefactDir, "deny-1440.png") });
  five.deny = onWire && navigateGone;
  if (!five.deny) fiveDetail.push(`deny: onWire=${onWire}, no follow-up cards=${navigateGone}`);
  await page.close();
});

/* Run E — control: the bare RUN_FINISHED shape, recorded as the contract gap. */
let contractGap = null;
const controlRun = await step("run E", async () => {
  const page = await newPage("control");
  await page.goto(`${base}${surfacePath}?outcome=bare`, { waitUntil: "domcontentloaded" });
  await page.locator("textarea").first().waitFor({ timeout: 60_000 });
  await page.locator("[data-parity-preset]").first().click();
  await page.locator('[data-parity-card="proposal"]').waitFor({ timeout: 60_000 });
  const before = fixturePosts.length;
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator('[data-parity-decision="approved"]').waitFor({ timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(3_000);
  contractGap = {
    rendered: (await page.locator('[data-parity-decision="approved"]').count()) > 0,
    followUpRun: fixturePosts.length > before,
    detail:
      fixturePosts.length > before
        ? "a follow-up run started even without the pending-tool-call outcome"
        : "click recorded locally, no follow-up run: the bare RUN_FINISHED gives the client no pending tool calls",
  };
  await page.close();
});

record(
  5,
  "Cards round-trip end to end",
  Object.values(five).every(Boolean) ? "pass" : "fail",
  `approve=${five.approve} deny=${five.deny} navigate=${five.navigate} remembered=${five.remembered} quiz=${five.quiz} wire=${five.wire}. ${fiveDetail.join("; ")}${contractGap ? ` Contract control (bare RUN_FINISHED): ${contractGap.detail}.` : ""}`,
  path.join(path.basename(outPath, ".json"), "cards-light-1440.png"),
);

/* ------------------------------------------------------------------ checks 6-7 */
const authHeaders = fixturePosts.map(post => post.headers ?? {});
const authorization = authHeaders
  .map(headers => headers.authorization ?? headers.Authorization)
  .filter(Boolean);
const cookiePresent = authHeaders.some(headers => Boolean(headers.cookie));
record(
  6,
  "Session auth on the endpoint",
  authorization.length === 0 ? "partial" : "fail",
  `Authorization headers: ${authorization.length} (must be 0). Session cookie present on ${cookiePresent ? "at least one" : "no"} turn. The 401/logged-out case needs a guarded product route, so it is not exercised here.`,
);

const keyShaped = /\b(sk-[A-Za-z0-9]{10,}|api[_-]?key|bearer\s+[A-Za-z0-9._-]{10,})\b/i;
const leaked = fixturePosts.filter(post =>
  keyShaped.test(JSON.stringify({ headers: post.headers, tools: post.toolMessages })),
);
record(
  7,
  "Per-user key, UI holds nothing",
  leaked.length === 0 ? "partial" : "fail",
  `Key-shaped material in ${leaked.length} browser request(s) (must be 0). The fail-closed "no key configured" case needs the backend path, so it is not exercised here.`,
);

/* -------------------------------------------------------------------- check 8 */
const storageText = JSON.stringify(storage);
record(
  8,
  "Thread and history from our store",
  storageText.includes("plan") || storageText.includes("Practice") ? "fail" : "partial",
  `localStorage keys: ${Object.keys(storage.local ?? {}).length}; sessionStorage keys: ${Object.keys(storage.session ?? {}).length}; IndexedDB: ${(storage.dbs ?? []).length}. No transcript in browser storage after a turn. Same-thread-in-a-second-tab needs the store-backed route.`,
);

/* -------------------------------------------------------------------- check 9 */
const darkMode =
  probe?.htmlMode === "dark" &&
  typeof probe?.bodyBg === "string" &&
  // real dark: every channel low, not just the class name
  (probe.bodyBg.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).every(channel => Number(channel) < 60);

record(
  9,
  "Design system and dark mode",
  screenshots && darkMode ? "pass" : screenshots ? "partial" : "fail",
  `Screenshots at 1440 and 390, light and dark. Computed: ${JSON.stringify(probe)}. Token lint is a separate eslint run recorded on the PR.`,
  path.join(path.basename(outPath, ".json"), "cards-dark-1440.png"),
);

/* ------------------------------------------------------------------- check 10 */
const budget = await step("first-load gzip", async () => {
  const response = await fetch(`${base}${surfacePath}`, { redirect: "follow" });
  const html = await response.text();
  const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map(match => match[1]);
  let raw = 0;
  let gzip = 0;
  for (const src of scripts) {
    const url = src.startsWith("http") ? src : `${base}${src.startsWith("/") ? "" : "/"}${src}`;
    const asset = await fetch(url);
    if (!asset.ok) continue;
    const bytes = Buffer.from(await asset.arrayBuffer());
    raw += bytes.length;
    gzip += zlib.gzipSync(bytes, { level: 9 }).length;
  }
  metrics.gzipKb = Math.round(gzip / 1024);
  metrics.rawKb = Math.round(raw / 1024);
  return { scripts: scripts.length, gzipKb: metrics.gzipKb, rawKb: metrics.rawKb };
});

metrics.fixturePosts = fixturePosts.length;
metrics.blockedRequests = blockedRequests.length;
metrics.contractGap = contractGap ?? { error: controlRun.error ?? "control run did not complete" };

record(
  10,
  "Offline and bundle",
  blockedRequests.length === 0 && budget.ok ? "partial" : "fail",
  `Non-loopback browser requests blocked or attempted: ${blockedRequests.length} (must be 0). First-load gzip on ${surfacePath}: ${budget.ok ? `${budget.value.gzipKb} KB over ${budget.value.scripts} scripts` : budget.error}. The net-delta gate needs the migrated route's before/after number.`,
);

await browser.close();

const result = {
  surface,
  ui,
  base,
  path: surfacePath,
  checkedAt: new Date().toISOString(),
  checks,
  metrics,
  captured: {
    fixturePosts: fixturePosts.map(post => ({
      run: post.run,
      method: post.method,
      url: post.url,
      bodyKeys: post.bodyKeys,
      toolMessages: post.toolMessages,
      authorization: Boolean(post.headers?.authorization),
      cookie: Boolean(post.headers?.cookie),
    })),
    blockedRequests,
    consoleErrors,
    pageErrors,
    storage: Object.keys(storage.local ?? {}),
  },
};

fs.writeFileSync(outPath, JSON.stringify(result, null, 2));

for (const check of checks) {
  console.log(`${check.status.toUpperCase().padEnd(7)} ${check.id}. ${check.name} — ${check.detail}`);
}
console.log(
  `\n${checks.filter(check => check.status === "fail").length} failing, ${checks.filter(check => check.status === "partial").length} partial, ${checks.filter(check => check.status === "skip").length} skipped.`,
);
console.log(`Result: ${outPath}`);

if (checks.some(check => check.status === "fail")) process.exitCode = 1;
