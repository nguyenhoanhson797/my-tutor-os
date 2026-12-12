import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEXT_OUTPUT_DIR = path.join(WEB_ROOT, ".next");
const BUILD_MANIFEST_PATH = path.join(NEXT_OUTPUT_DIR, "build-manifest.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");

// Product route budgets (2026-11-26). The old table measured upstream surfaces
// (/chat, /co-writer, /knowledge-bases, /learning/*) that next.config.js now
// redirects to the product IA, so every target 307'd. Retargeted to the product
// equivalents; baselines measured on the agentic-port production build, ~3%
// headroom: today 199KB, lesson 294KB, settings 97KB, discover 42KB,
// builder 1161KB, courses 34KB, progress 13KB, planner 60KB.
//
// Today and the lesson both carry the agent chat surfaces (@ant-design/x Sender
// and Bubble, the shared activity/proposal/navigation cards). Those are part of
// the route's first paint, not deferrable, and the old 160/245KB baselines
// predate them: the 2026-11-25 build measured 193KB and 275KB.
//
// The lesson grew to 294KB with #140 (the real lesson map and tutor transcript,
// merged on main in 08982b8). #123 and #132 measured the same 294KB on that
// base without touching the route, so the 303KB budget carries the ~3% headroom
// over the current number rather than the pre-#140 284KB.
//
// Raised 2026-11-29 on the owner's decision, each row stating the rule that
// produced it rather than one rule applied to everything:
//
//   builder 1180 -> 1230   measured + 3% over 1195KB (1195 x 1.03 = 1231).
//                          The route is 593.9KB of BlockNote + ProseMirror +
//                          Tiptap, the editor the page exists to run, and the
//                          one candidate optimisation (entities/decode) was
//                          measured on a production build as a 0.0KB no-op:
//                          the encode table it would drop is absent from every
//                          chunk in the client build.
//   settings 100 -> 107    measured + 3% over 104KB. The 97KB baseline was
//                          already stale (97 on 11/25, 100 on 11/28, 104 on
//                          11/29). The bytes are settings *feature* code
//                          (#190 account UI preferences, #188 four-page nav):
//                          that chunk went 46 -> 50KB while the settings
//                          layout shrank 24 -> 23KB. Ruled out by measurement,
//                          not argument: the settings strings live in a shell
//                          chunk excluded from every route row, both before and
//                          after the #202 locale split.
//   lesson 303 -> 306      NOT the 3% rule. 3% would be 312, but this route's
//                          problem is not growth, it is having exactly zero
//                          slack (303 measured against a 303 budget, which
//                          passes only because the check is sizeKb > budgetKb).
//                          +1% buys room for the next KB without pretending to
//                          be a measured headroom figure.
//
// Re-baselined 2026-12-03, both rows red on main before this change. Source of
// the measurements: a production build of origin/main bbca10f1 (a throwaway
// checkout, build exit 0). The two new budgets are that measurement x 1.03,
// rounded to the nearest KB; they are not a measurement of the commit that
// carries this note, which only edits these constants and this comment and so
// cannot move a built size.
//   courses 35 -> 37        measured 36KB (was 34KB when the row was written).
//                           36 x 1.03 = 37.08 -> 37.
//   shell 1325 -> 1369      measured 1329KB, against the 1286KB the 1325 budget
//                           was derived from (1286 x 1.03 = 1325).
//                           1329 x 1.03 = 1368.87 -> 1369.
//
// 2026-12-04: the settings row moved from /settings to /settings/[section]. It
// replaces the old row; it is not a second one, so the "settings" notes above
// describe this row's predecessor.
//   /settings is a "use client" stub that only calls router.replace(
//   legacySettingsDestination(...)). The page a user reaches is
//   app/(settings)/settings/[section]/page.tsx. Both sit inside
//   app/(settings)/settings/layout.tsx, which is where nearly all of the old
//   106KB lives, so the old row did guard that layout; what it never measured was
//   the [section] page chunk (10.5KB, against the stub's 2.8KB).
//   Measured on b2fbdb5a, a production build (BUILD_ID dCioccuKwNixzNjHB0IZm)
//   with this script: /settings/[section] 114KB, the old /settings row 106KB on
//   the same build. 114 x 1.03 = 117.42 -> 117. root-app-shell measured 1332KB on
//   that build and did not move when the row did; its budget is unchanged.
//   A settings route loads about 1998KB in all: 552KB framework + 1332KB root
//   shell + 114KB for this row. The first two are excluded from a row by design
//   (the shell is guarded by root-app-shell); this row guards only what is
//   settings. Every section (agents, ai-models, general, usage) serves the same
//   chunk set, because the page renders its loading state on the server, so one
//   row covers all of them and /settings/agents is only the request path.
//   Do not add a /settings row back: it would measure the same layout plus a
//   different 3KB page chunk and read as a second guard for the same thing.
//
// Re-baselined for PR #308 (quiz card on the lesson surfaces). Source of the
// measurements: a production build of 5bd07789 (npm run build exit 0, then
// npm run perf:check), not a measurement of the commit that carries this note,
// which only edits these two constants and this comment and so cannot move a
// built size. The growth is the quiz thread glue that #308 adds to the two
// routes: the quiz readers and types in shared/chat/quiz.ts, which the eager
// home chat (useLearnerChat) and the eager lesson thread (useLessonThread,
// LessonThread) parse with, so they cannot be deferred. The card itself
// (QuizCard) is already behind DeferredQuizCard and is not in these rows.
//   /learn/today     200 -> 207   measured 201KB. 201 x 1.03 = 207.03 -> 207.
//
// Re-baselined for PR #369 (item 218: conversation pin on agent status, plus the
// composer-box layout). Source of the measurement: the production build behind
// CI run 48930590914 (head ad691681), which measured /learn/today at 208KB
// against the 207KB budget. The growth is the in-box picker footer in
// HomeComposer (focus tracking plus the Sender footer row).
//   /learn/today     207 -> 214   measured 208KB. 208 x 1.03 = 214.24 -> 214.
//   lesson           306 -> 321   measured 312KB. 312 x 1.03 = 321.36 -> 321.
const ROUTE_TARGETS = [
  { route: "/learn/today", requestPath: "/learn/today", budgetKb: 214 }, // 208KB measured on ad691681 x 1.03: in-box picker footer (item 218, PR #369)
  { route: "/learn/courses/[enrollmentId]/lessons/[lessonId]", requestPath: "/learn/courses/perf-budget/lessons/perf-lesson", budgetKb: 321 }, // 312KB measured on 5bd07789 x 1.03: quiz thread glue in the eager lesson thread
  { route: "/settings/[section]", requestPath: "/settings/agents", budgetKb: 117 },
  { route: "/discover", requestPath: "/discover", budgetKb: 45 },
  { route: "/create/courses/[courseId]/[tab]", requestPath: "/create/courses/perf-budget/builder", budgetKb: 1_230 },
  { route: "/learn/courses", requestPath: "/learn/courses", budgetKb: 37 },
  { route: "/learn/progress", requestPath: "/learn/progress", budgetKb: 15 },
  { route: "/learn/planner", requestPath: "/learn/planner", budgetKb: 65 },
];

// The shared product shell (root layout providers, antd bridge, i18n catalogs,
// theme engine, top bar) measured 1286KB on 2026-11-26 and 1329KB on 2026-12-03.
// The old 390KB budget described the upstream root shell, which shared far less.
// 1329 x 1.03 = 1369 (source and rule in the 2026-12-03 note above).
const ROOT_SHELL_BUDGET_KB = 1_369;
const SERVER_TIMEOUT_MS = 20_000;

function assertBuildPresent() {
  if (!fs.existsSync(BUILD_MANIFEST_PATH)) {
    throw new Error("Missing .next build output. Run `npm run build` before `npm run perf:check`.");
  }
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForServer(baseUrl, processState) {
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (processState.exited) {
      throw new Error(`Next server exited before readiness:\n${processState.output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/login`);
      if (response.ok) return;
    } catch {
      // Startup races are expected until the listener is ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for the production server:\n${processState.output}`);
}

async function startBuildServer() {
  const port = await findAvailablePort();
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
    },
  );
  const state = { exited: false, output: "" };
  const capture = (chunk) => {
    state.output = `${state.output}${String(chunk)}`.slice(-8_000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("exit", () => {
    state.exited = true;
  });
  await waitForServer(baseUrl, state);
  return { baseUrl, child };
}

function scriptChunks(html, baseUrl) {
  const chunks = new Set();
  for (const match of html.matchAll(/<script[^>]+src="([^"]+\.js(?:\?[^\"]*)?)"/g)) {
    const pathname = decodeURIComponent(new URL(match[1], baseUrl).pathname);
    const relative = pathname.replace(/^\/_next\//, "");
    if (relative.startsWith("static/") && relative.endsWith(".js")) chunks.add(relative);
  }
  return chunks;
}

async function loadRouteChunks(baseUrl, requestPath) {
  const response = await fetch(`${baseUrl}${requestPath}`, { redirect: "manual" });
  if (!response.ok) {
    throw new Error(`${requestPath} returned HTTP ${response.status} during route measurement`);
  }
  return scriptChunks(await response.text(), baseUrl);
}

async function assertRootRedirect(baseUrl) {
  const response = await fetch(`${baseUrl}/`, { redirect: "manual" });
  const location = response.headers.get("location");
  const destination = location ? new URL(location, baseUrl) : null;
  // The product root is the learner home (next.config.js redirects; app/page.tsx
  // renders the same). The old upstream destination was /chat.
  if (
    ![307, 308].includes(response.status) ||
    destination?.origin !== baseUrl ||
    destination.pathname !== "/learn/today"
  ) {
    throw new Error(`/ must redirect to /learn/today, got HTTP ${response.status} to ${location || "(none)"}`);
  }
}

function intersection(sets) {
  if (sets.length === 0) return new Set();
  return sets.slice(1).reduce(
    (shared, current) => new Set([...shared].filter((item) => current.has(item))),
    new Set(sets[0]),
  );
}

function difference(source, ...excludedSets) {
  const excluded = new Set(excludedSets.flatMap((items) => [...items]));
  return new Set([...source].filter((item) => !excluded.has(item)));
}

function chunkSize(chunkPath) {
  const filePath = path.join(NEXT_OUTPUT_DIR, chunkPath);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Build HTML references missing client chunk ${chunkPath}`);
  }
  return fs.statSync(filePath).size;
}

function sumChunkSizes(chunks) {
  return [...chunks].reduce((total, chunk) => total + chunkSize(chunk), 0);
}

function kb(bytes) {
  return Math.round(bytes / 1024);
}

function printRow(label, sizeKb, budgetKb) {
  const failed = sizeKb > budgetKb;
  console.log(
    `${(failed ? "FAIL" : "OK").padEnd(4)} ${label.padEnd(47)} ${String(sizeKb).padStart(4)}KB / budget ${budgetKb}KB`,
  );
  return failed;
}

async function main() {
  assertBuildPresent();
  const buildManifest = JSON.parse(fs.readFileSync(BUILD_MANIFEST_PATH, "utf8"));
  const frameworkChunks = new Set([
    ...(buildManifest.rootMainFiles || []),
    ...(buildManifest.polyfillFiles || []),
  ]);
  const server = await startBuildServer();

  try {
    await assertRootRedirect(server.baseUrl);
    const rows = [];
    for (const target of ROUTE_TARGETS) {
      rows.push({ ...target, chunks: await loadRouteChunks(server.baseUrl, target.requestPath) });
    }
    // Auth uses the root layout but neither utility nor workspace layout, so
    // it prevents feature shells from being misclassified as the root shell.
    const authChunks = await loadRouteChunks(server.baseUrl, "/signin");
    const appShellChunks = difference(
      intersection([...rows.map((row) => row.chunks), authChunks]),
      frameworkChunks,
    );

    console.log("Route budgets (raw production JS; framework and root app shell excluded):");
    let failed = false;
    for (const row of rows) {
      const routeChunks = difference(row.chunks, frameworkChunks, appShellChunks);
      failed = printRow(row.route, kb(sumChunkSizes(routeChunks)), row.budgetKb) || failed;
    }
    failed =
      printRow("root-app-shell", kb(sumChunkSizes(appShellChunks)), ROOT_SHELL_BUDGET_KB) || failed;

    if (failed) process.exitCode = 1;
  } finally {
    server.child.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
