import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";

const WEB_ROOT = "D:/orca/workspaces/my-tutor-os/charybdis/monolith/application/web";
const OUT = "D:/temp/opencode/item480-pr1/chunk-metrics.json";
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

async function responseBytes(url) {
  const res = await rawGet(url, { "Accept-Encoding": "gzip, br" });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`${url} returned HTTP ${res.status}`);
  }
  const encoding = res.headers["content-encoding"] ?? "identity";
  const decoded = decode(res.raw, encoding);
  return { status: res.status, encoding, transferBytes: res.raw.length, decodedBytes: decoded.length, body: decoded };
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
    const routes = ["/signin", "/signup", "/verify-email", "/privacy", "/terms", "/licenses", "/learn/today"];
    const results = { serverPid: child.pid, port, routes: {} };
    for (const route of routes) {
      const page = await responseBytes(`${baseUrl}${route}`);
      const html = page.body.toString("utf8");
      const chunkPaths = scriptChunks(html, baseUrl);
      const chunks = [];
      let transferBytes = 0;
      let decodedBytes = 0;
      for (const chunkPath of chunkPaths) {
        const chunk = await responseBytes(`${baseUrl}/_next/${chunkPath}`);
        transferBytes += chunk.transferBytes;
        decodedBytes += chunk.decodedBytes;
        const filePath = path.join(WEB_ROOT, ".next", chunkPath);
        const fileBytes = fs.existsSync(filePath) ? fs.statSync(filePath).size : null;
        chunks.push({
          path: chunkPath,
          name: path.basename(chunkPath),
          encoding: chunk.encoding,
          transferBytes: chunk.transferBytes,
          decodedBytes: chunk.decodedBytes,
          fileBytes,
          isAntdChunk: /^(?:1549|7835)-/.test(path.basename(chunkPath)),
        });
      }
      const antdChunks = chunks.filter((chunk) => chunk.isAntdChunk);
      results.routes[route] = {
        status: page.status,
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
        chunks,
      };
    }
    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results.routes, (key, value) => (key === "chunks" ? undefined : value), 2));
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
