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

function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const parts = [];
      res.on("data", (part) => parts.push(part));
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          raw: Buffer.concat(parts),
        });
      });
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
  return {
    status: res.status,
    encoding,
    location: res.headers.location ?? null,
    transferBytes: res.raw.length,
    decodedBytes: decoded.length,
    body: decoded,
  };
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

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return fs.statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

/**
 * Antd chunks are the bundles that carry the real antd runtime. The compat
 * bridge reproduces class names (wrapped in `ant-*`) but never imports antd;
 * these markers find the vendor runtime regardless of the numeric chunk id.
 */
function detectAntdChunks() {
  const chunksDir = path.join(WEB_ROOT, ".next", "static", "chunks");
  const names = new Set();
  const evidence = {};
  for (const file of filesUnder(chunksDir)) {
    if (!file.endsWith(".js")) continue;
    const name = path.basename(file);
    const content = fs.readFileSync(file, "utf8");
    const markers = [];
    if (/ant-design|@ant-design|cssinjs/.test(content)) markers.push("ant-design");
    if (/@rc-component|rc-field-form|rc-picker|rc-virtual-list/.test(content)) markers.push("rc");
    if (markers.length > 0) {
      names.add(name);
      evidence[name] = { bytes: fs.statSync(file).size, markers };
    }
  }
  return { names, evidence };
}

async function waitForServer(baseUrl, child, state) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (state.exited) throw new Error(`Next server exited early:\n${state.output}`);
    try {
      const res = await rawGet(`${baseUrl}/signin`);
      if (res.status === 200) return;
    } catch {
      // startup race
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for server:\n${state.output}`);
}

async function main() {
  const antd = detectAntdChunks();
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

  try {
    await waitForServer(baseUrl, child, state);
    const budgetRoutes = [
      "/learn/today",
      "/learn/courses/perf-budget/lessons/perf-lesson",
      "/settings/agents",
      "/discover",
      "/create/courses/perf-budget/builder",
      "/learn/courses",
      "/learn/progress",
      "/learn/planner",
    ];
    const otherRoutes = [
      "/settings/general",
      "/create/courses",
      "/platform-admin",
      "/admin/users",
      "/signin",
      "/signup",
      "/verify-email",
      "/privacy",
      "/terms",
      "/licenses",
    ];
    const routes = [...budgetRoutes, ...otherRoutes];
    const results = {
      serverPid: child.pid,
      port,
      antdChunkDetection: antd.evidence,
      antdChunkNames: [...antd.names],
      routes: {},
    };
    for (const route of routes) {
      const page = await responseBytes(`${baseUrl}${route}`, "manual");
      const html = page.body.toString("utf8");
      const chunkPaths = page.status >= 200 && page.status < 300 ? scriptChunks(html, baseUrl) : [];
      const chunks = [];
      let transferBytes = 0;
      let decodedBytes = 0;
      for (const chunkPath of chunkPaths) {
        const chunk = await responseBytes(`${baseUrl}/_next/${chunkPath}`, "manual");
        transferBytes += chunk.transferBytes;
        decodedBytes += chunk.decodedBytes;
        const filePath = path.join(WEB_ROOT, ".next", chunkPath);
        const fileBytes = fs.existsSync(filePath) ? fs.statSync(filePath).size : null;
        const name = path.basename(chunkPath);
        const content = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
        const isAntdChunk =
          antd.names.has(name) ||
          /ant-design|@ant-design|cssinjs|@rc-component|rc-field-form|rc-picker/.test(content);
        chunks.push({
          path: chunkPath,
          name,
          encoding: chunk.encoding,
          transferBytes: chunk.transferBytes,
          decodedBytes: chunk.decodedBytes,
          fileBytes,
          isAntdChunk,
        });
      }
      const antdChunks = chunks.filter((chunk) => chunk.isAntdChunk);
      results.routes[route] = {
        status: page.status,
        redirectLocation: page.location,
        htmlEncoding: page.encoding,
        htmlTransferBytes: page.transferBytes,
        htmlDecodedBytes: page.decodedBytes,
        chunkCount: chunks.length,
        transferBytes,
        decodedBytes,
        transferKb: Number((transferBytes / 1024).toFixed(1)),
        decodedKb: Number((decodedBytes / 1024).toFixed(1)),
        antdChunkCount: antdChunks.length,
        antdTransferBytes: antdChunks.reduce((sum, chunk) => sum + chunk.transferBytes, 0),
        antdDecodedBytes: antdChunks.reduce((sum, chunk) => sum + chunk.decodedBytes, 0),
        antdTransferKb: Number((antdChunks.reduce((sum, chunk) => sum + chunk.transferBytes, 0) / 1024).toFixed(1)),
        antdDecodedKb: Number((antdChunks.reduce((sum, chunk) => sum + chunk.decodedBytes, 0) / 1024).toFixed(1)),
        antdChunkFiles: antdChunks.map((chunk) => chunk.name),
        chunks,
      };
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify(
        {
          antdChunkNames: results.antdChunkNames,
          routes: Object.fromEntries(
            Object.entries(results.routes).map(([route, value]) => [
              route,
              {
                status: value.status,
                redirectLocation: value.redirectLocation,
                transferKb: value.transferKb,
                decodedKb: value.decodedKb,
                antdChunkCount: value.antdChunkCount,
                antdTransferKb: value.antdTransferKb,
                antdDecodedKb: value.antdDecodedKb,
                antdChunkFiles: value.antdChunkFiles,
              },
            ]),
          ),
        },
        null,
        2,
      ),
    );
  } finally {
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
