#!/usr/bin/env node
// Per-route chunk and transfer breakdown for item 473/480 PR3.
//
// Uses the same measurement as scripts/route_budgets.mjs: start the production
// build, read each route's served HTML, collect the <script src> client chunks
// it references, and sum their bytes on disk. route_budgets.mjs is the
// authoritative gate; this script records the chunk list and totals behind each
// row, plus the raw transfer size of the HTML document.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
const WEB_ROOT = path.join(REPO_ROOT, "monolith", "application", "web");
const DIST = path.join(WEB_ROOT, ".next");
const NEXT_BIN = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");

const ROUTES = [
  "/discover",
  "/learn/today",
  "/learn/progress",
  "/settings/agents",
  "/learn/courses",
  "/learn/planner",
  "/learn/courses/perf-budget/lessons/perf-lesson",
  "/create/courses/perf-budget/builder",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function scriptChunks(html, baseUrl) {
  const chunks = new Set();
  for (const m of html.matchAll(/<script[^>]+src="([^"]+\.js(?:\?[^"]*)?)"/g)) {
    const pathname = decodeURIComponent(new URL(m[1], baseUrl).pathname);
    const rel = pathname.replace(/^\/_next\//, "");
    if (rel.startsWith("static/") && rel.endsWith(".js")) chunks.add(rel);
  }
  return chunks;
}

const sizeOf = (rel) => {
  const full = path.join(DIST, rel);
  return fs.existsSync(full) ? fs.statSync(full).size : 0;
};

async function main() {
  if (!fs.existsSync(path.join(DIST, "BUILD_ID"))) {
    throw new Error("missing .next build output; run npm run build first");
  }
  const port = await findPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let server = null;
  try {
    server = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: WEB_ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: "1",
        MYTUTOROS_API_BASE_URL: "http://127.0.0.1:9",
        NODE_ENV: "production",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${baseUrl}/discover`, { redirect: "manual" });
        if (res.status === 200) break;
      } catch { /* not up */ }
      await sleep(1000);
    }

    const routes = [];
    for (const route of ROUTES) {
      const res = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
      const html = await res.text();
      routes.push({
        route,
        status: res.status,
        htmlBytes: Buffer.byteLength(html),
        htmlKB: Number((Buffer.byteLength(html) / 1024).toFixed(1)),
        chunks: [...scriptChunks(html, baseUrl)],
      });
    }

    // Mirror route_budgets.mjs: subtract the framework chunks and the root app
    // shell (the intersection across route chunks), so each row is route code.
    const buildManifest = JSON.parse(fs.readFileSync(path.join(DIST, "build-manifest.json"), "utf8"));
    const framework = new Set([...(buildManifest.rootMainFiles ?? []), ...(buildManifest.polyfillFiles ?? [])]);
    const intersect = (sets) =>
      sets.length === 0
        ? new Set()
        : sets.slice(1).reduce((shared, cur) => new Set([...shared].filter((x) => cur.has(x))), new Set(sets[0]));
    const appShell = new Set(
      [...intersect(routes.map((r) => new Set(r.chunks)))].filter((c) => !framework.has(c)),
    );

    const rows = routes.map((r) => {
      const routeChunks = r.chunks.filter((c) => !framework.has(c) && !appShell.has(c));
      const detail = routeChunks
        .map((f) => ({ file: f, bytes: sizeOf(f) }))
        .sort((a, b) => b.bytes - a.bytes);
      const total = detail.reduce((s, c) => s + c.bytes, 0);
      return {
        route: r.route,
        status: r.status,
        htmlKB: r.htmlKB,
        routeChunkCount: detail.length,
        routeChunksKB: Number((total / 1024).toFixed(1)),
        routeChunksRoundedKB: Math.round(total / 1024),
        largestChunks: detail.slice(0, 6).map((c) => ({ file: c.file, KB: Number((c.bytes / 1024).toFixed(1)) })),
      };
    });

    const shellKB = Math.round([...appShell].reduce((s, c) => s + sizeOf(c), 0) / 1024);
    const out = {
      head: (() => {
        try {
          return spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).stdout.trim();
        } catch { return "unknown"; }
      })(),
      measuredAt: new Date().toISOString(),
      method:
        "Same as scripts/route_budgets.mjs: fetch the route from the production server, collect the <script src> client chunks its HTML references, subtract the framework chunks and the root app shell (the intersection of route chunks), then sum the remainder. routeChunksRoundedKB is the number the budget gate compares to its constant.",
      rootAppShellKB: shellKB,
      routes: rows,
    };
    fs.writeFileSync(path.join(SCRIPT_DIR, "chunk-measurements.json"), JSON.stringify(out, null, 2));
    for (const r of rows) {
      console.log(
        `${r.route.slice(0, 62).padEnd(62)} HTTP ${r.status}  route ${String(r.routeChunksRoundedKB).padStart(4)} KB` +
          ` (${r.routeChunkCount} chunks, html ${r.htmlKB} KB)`,
      );
    }
    console.log(`root app shell: ${shellKB} KB`);
  } finally {
    if (server?.pid) {
      const r = spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true });
      console.log(`teardown: taskkill pid ${server.pid} exit ${r.status}`);
    }
  }
}

main().catch((e) => {
  console.error(e?.stack || String(e));
  process.exit(1);
});
