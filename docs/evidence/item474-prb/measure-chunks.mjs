// Item 474 PR-B (item 483) - per-tab chunk measurement on the production build.
// Starts the built app on a free loopback port (hidden child), reproduces the
// route_budgets.mjs row math for the 8 budget rows, then measures the four
// studio tabs (`builder`, `course`, `settings`, `preview`) and classifies the
// BlockNote/ProseMirror/Tiptap and dnd-kit chunks in each tab's initial graph.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const EVIDENCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(EVIDENCE_DIR, "../../../monolith/application/web");
const OUT = path.join(EVIDENCE_DIR, "chunk-metrics.json");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
const CHUNKS_DIR = path.join(WEB_ROOT, ".next", "static", "chunks");

const BUDGETS = [
  ["/learn/today", "/learn/today", 214],
  ["/learn/courses/[enrollmentId]/lessons/[lessonId]", "/learn/courses/perf-budget/lessons/perf-lesson", 321],
  ["/settings/[section]", "/settings/agents", 117],
  ["/discover", "/discover", 45],
  ["/create/courses/[courseId]/[tab]", "/create/courses/perf-budget/builder", 1230],
  ["/learn/courses", "/learn/courses", 37],
  ["/learn/progress", "/learn/progress", 15],
  ["/learn/planner", "/learn/planner", 65],
];
const TAB_ROUTES = [
  ["builder", "/create/courses/perf-budget/builder"],
  ["course", "/create/courses/perf-budget/course"],
  ["settings", "/create/courses/perf-budget/settings"],
  ["preview", "/create/courses/perf-budget/preview"],
];
const BLOCKNOTE_RE = /blocknote|prosemirror|tiptap/i;
const DNDKIT_RE = /DndContext|@dnd-kit|useDraggable|closestCenter|verticalListSortingStrategy/;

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

function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, res => {
      const parts = [];
      res.on("data", part => parts.push(part));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, raw: Buffer.concat(parts) }));
    });
    req.on("error", reject);
    req.setTimeout(30000, () => req.destroy(new Error(`timeout ${url}`)));
  });
}

function decode(raw, encoding) {
  const value = String(encoding ?? "").toLowerCase();
  if (value.includes("br")) return zlib.brotliDecompressSync(raw);
  if (value.includes("gzip")) return zlib.gunzipSync(raw);
  if (value.includes("deflate")) return zlib.inflateSync(raw);
  return raw;
}

async function responseBytes(url, redirect = "follow") {
  let current = url;
  let res = await rawGet(current, { "Accept-Encoding": "gzip, br" });
  for (let i = 0; i < 3 && res.status >= 300 && res.status < 400 && res.headers.location && redirect === "follow"; i += 1) {
    current = new URL(res.headers.location, current).toString();
    res = await rawGet(current, { "Accept-Encoding": "gzip, br" });
  }
  const encoding = res.headers["content-encoding"] ?? "identity";
  const decoded = decode(res.raw, encoding);
  return { status: res.status, encoding, location: res.headers.location ?? null, transferBytes: res.raw.length, decodedBytes: decoded.length, body: decoded };
}

function scriptChunks(html, baseUrl) {
  const chunks = new Set();
  for (const match of html.matchAll(/<script[^>]+src="([^"]+\.js(?:\?[^"]*)?)"/g)) {
    const pathname = decodeURIComponent(new URL(match[1], baseUrl).pathname);
    const relative = pathname.replace(/^\/_next\//, "");
    if (relative.startsWith("static/") && relative.endsWith(".js")) chunks.add(relative);
  }
  return [...chunks];
}

function intersection(sets) {
  if (sets.length === 0) return new Set();
  return sets.slice(1).reduce((shared, current) => new Set([...shared].filter(item => current.has(item))), new Set(sets[0]));
}
function difference(source, ...excludedSets) {
  const excluded = new Set(excludedSets.flatMap(items => [...items]));
  return new Set([...source].filter(item => !excluded.has(item)));
}
function kb(bytes) {
  return Math.round(bytes / 1024);
}

function scanFamilies() {
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) files.push(full);
    }
  };
  walk(CHUNKS_DIR);
  const blocknote = [];
  const dnd = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const raw = fs.statSync(file).size;
    const rel = path.relative(path.join(WEB_ROOT, ".next"), file).replaceAll("\\", "/");
    if (BLOCKNOTE_RE.test(text)) blocknote.push({ path: rel, name: path.basename(file), rawBytes: raw, rawKb: Number((raw / 1024).toFixed(1)) });
    if (DNDKIT_RE.test(text)) dnd.push({ path: rel, name: path.basename(file), rawBytes: raw, rawKb: Number((raw / 1024).toFixed(1)) });
  }
  return { blocknote, dnd };
}

async function waitForServer(baseUrl, state) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early:\n${state.output}`);
    try {
      const res = await rawGet(`${baseUrl}/signin`);
      if (res.status === 200) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for server:\n${state.output}`);
}

async function chunkInfo(chunkPath) {
  const url = `${currentBase}/_next/${chunkPath}`;
  const res = await responseBytes(url, "manual");
  const rel = chunkPath.replace(/^static\//, "");
  const filePath = path.join(WEB_ROOT, ".next", chunkPath);
  const fileExists = fs.existsSync(filePath);
  const raw = fileExists ? fs.readFileSync(filePath) : res.body;
  const text = raw.toString("utf8");
  return {
    path: chunkPath,
    name: path.basename(chunkPath),
    rawBytes: fileExists ? fs.statSync(filePath).size : null,
    gzipBytes: zlib.gzipSync(raw).length,
    transferBytes: res.transferBytes,
    decodedBytes: res.decodedBytes,
    encoding: res.encoding,
    blocknote: BLOCKNOTE_RE.test(text),
    dndKit: DNDKIT_RE.test(text),
  };
}

async function measureRoute(route) {
  const page = await responseBytes(`${currentBase}${route}`, "manual");
  const html = page.body.toString("utf8");
  const chunkPaths = page.status >= 200 && page.status < 300 ? scriptChunks(html, currentBase) : [];
  const chunks = [];
  for (const chunkPath of chunkPaths) chunks.push(await chunkInfo(chunkPath));
  return { status: page.status, chunks };
}

function sum(chunks, key) {
  return chunks.reduce((total, chunk) => total + (chunk[key] ?? 0), 0);
}

let currentBase = "";
async function main() {
  const families = scanFamilies();
  const port = await findPort();
  currentBase = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [NEXT_BIN, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
 cwd: WEB_ROOT,
 env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", MYTUTOROS_API_BASE_URL: "" },
 stdio: ["ignore", "pipe", "pipe"],
 windowsHide: true,
 });
  const state = { exited: false, output: "" };
  const capture = chunk => { state.output = (state.output + String(chunk)).slice(-8000); };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("exit", () => { state.exited = true; });
  try {
    await waitForServer(currentBase, state);
    const manifest = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, ".next", "build-manifest.json"), "utf8"));
    const framework = new Set([...(manifest.rootMainFiles || []), ...(manifest.polyfillFiles || [])]);
    const budgetMeasured = [];
    for (const [route, requestPath, budgetKb] of BUDGETS) {
      const result = await measureRoute(requestPath);
      budgetMeasured.push({ route, requestPath, budgetKb, chunks: result.chunks });
    }
    const shell = difference(intersection(budgetMeasured.map(row => new Set(row.chunks.map(chunk => chunk.path)))), framework);
    const budgetRows = budgetMeasured.map(row => {
      const routePaths = difference(new Set(row.chunks.map(chunk => chunk.path)), framework, shell);
      const routeBytes = row.chunks.filter(chunk => routePaths.has(chunk.path)).reduce((total, chunk) => total + chunk.rawBytes, 0);
      return { route: row.route, requestPath: row.requestPath, routeRawBytes: routeBytes, routeKb: kb(routeBytes), budgetKb: row.budgetKb, pass: kb(routeBytes) <= row.budgetKb };
    });
    const appShellBytes = [...shell].reduce((total, chunkPath) => {
      const filePath = path.join(WEB_ROOT, ".next", chunkPath);
      return total + (fs.existsSync(filePath) ? fs.statSync(filePath).size : 0);
    }, 0);
    const tabs = {};
    for (const [tab, requestPath] of TAB_ROUTES) {
      const result = await measureRoute(requestPath);
      const initial = result.chunks;
      const initialPaths = new Set(initial.map(chunk => chunk.path));
      const routePaths = difference(initialPaths, framework, shell);
      const routeChunks = initial.filter(chunk => routePaths.has(chunk.path));
      const shellChunks = initial.filter(chunk => shell.has(chunk.path));
      const heavy = initial.filter(chunk => chunk.blocknote || chunk.dndKit);
      tabs[tab] = {
        requestPath,
        status: result.status,
        initialChunkCount: initial.length,
        initialRawBytes: sum(initial, "rawBytes"),
        initialTransferBytes: sum(initial, "transferBytes"),
        shellChunkCount: shellChunks.length,
        route: {
          chunkCount: routeChunks.length,
          rawBytes: sum(routeChunks, "rawBytes"),
          rawKb: kb(sum(routeChunks, "rawBytes")),
          gzipBytes: sum(routeChunks, "gzipBytes"),
          gzipKb: Number((sum(routeChunks, "gzipBytes") / 1024).toFixed(1)),
          transferBytes: sum(routeChunks, "transferBytes"),
          transferKb: Number((sum(routeChunks, "transferBytes") / 1024).toFixed(1)),
          decodedBytes: sum(routeChunks, "decodedBytes"),
          chunks: routeChunks.map(chunk => ({ name: chunk.name, path: chunk.path, rawKb: Number((chunk.rawBytes / 1024).toFixed(1)), transferKb: Number((chunk.transferBytes / 1024).toFixed(1)) })),
        },
        blocknoteChunksInInitialGraph: heavy.filter(chunk => chunk.blocknote).map(chunk => chunk.name),
        dndKitChunksInInitialGraph: heavy.filter(chunk => chunk.dndKit).map(chunk => chunk.name),
      };
    }
    const metrics = {
      measuredAt: new Date().toISOString(),
      baseRevision: "5f838812917710483f8bafbd6e9898b00e073af5",
      note: "Production build of item 474 PR-B (branch nguyenhoanhson797/item474-prb-builder-tabs). Route budget rows reproduce scripts/route_budgets.mjs math (HTML script chunks minus framework and root app shell intersection, raw file bytes, KB rounded). Tab rows use the same exclusion for the four studio tabs.",
      routeBudgets: { rows: budgetRows, appShellRawBytes: appShellBytes, appShellKb: kb(appShellBytes) },
      heavyFamilies: families,
      tabs,
    };
    fs.writeFileSync(OUT, JSON.stringify(metrics, null, 2));
    const summary = {
      budgets: budgetRows,
      tabs: Object.fromEntries(Object.entries(tabs).map(([key, value]) => [key, {
        routeKb: value.route.rawKb,
        gzipKb: value.route.gzipKb,
        transferKb: value.route.transferKb,
        routeChunkCount: value.route.chunkCount,
        blocknoteChunksInInitialGraph: value.blocknoteChunksInInitialGraph,
        dndKitChunksInInitialGraph: value.dndKitChunksInInitialGraph,
      }])),
      blocknoteFamily: families.blocknote.map(item => item.name + ":" + item.rawKb + "KB"),
      dndKitFamily: families.dnd.map(item => item.name + ":" + item.rawKb + "KB"),
      appShellKb: kb(appShellBytes),
    };
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        resolve();
      }, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
  }
}

main().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
