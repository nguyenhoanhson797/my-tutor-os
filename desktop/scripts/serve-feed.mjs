#!/usr/bin/env node

/**
 * A local update feed for tests: serves one release folder (latest.yml, the installer and its
 * blockmap) over loopback. Nothing else in the folder is reachable and no token is involved.
 *
 *   node scripts/serve-feed.mjs --dir ../release/0.0.2 --port 47090
 *
 * Point an installed app at it with MYTUTOROS_UPDATE_FEED_URL=http://127.0.0.1:47090/
 */

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
function option(name, fallback) {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
}

const dir = path.resolve(option("--dir", "."));
const port = Number(option("--port", "47090"));
// Optional pacing for UI proofs: serve the installer at roughly this many bytes per second, so a
// real download-progress state can be watched (and captured) instead of finishing in one tick.
const bytesPerSecond = Number(option("--bytes-per-second", "0")) || 0;
const host = "127.0.0.1";
const ALLOWED = /^(latest\.yml|MyTutorOS-Setup-[\w.+-]+\.exe(\.blockmap)?)$/;
const TYPES = { ".yml": "text/yaml; charset=utf-8", ".exe": "application/octet-stream", ".blockmap": "application/octet-stream" };

if (!existsSync(dir) || !statSync(dir).isDirectory()) {
  process.stderr.write(`feed directory not found: ${dir}\n`);
  process.exit(1);
}

const server = createServer((request, response) => {
  const name = decodeURIComponent((request.url || "/").split("?")[0]).replace(/^\/+/, "");
  if (!ALLOWED.test(name)) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found\n");
    return;
  }
  const file = path.join(dir, name);
  if (!existsSync(file)) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found\n");
    return;
  }
  const body = readFileSync(file);
  const type = TYPES[path.extname(name)] || "application/octet-stream";
  // Byte ranges, so the differential download (blockmap) path behaves as it does on a real host.
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || "");
  if (range && (range[1] !== "" || range[2] !== "")) {
    const start = range[1] === "" ? Math.max(0, body.length - Number(range[2])) : Number(range[1]);
    const end = range[1] === "" || range[2] === "" ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
    if (start > end || start >= body.length) {
      response.writeHead(416, { "content-range": `bytes */${body.length}` });
      response.end();
      return;
    }
    response.writeHead(206, {
      "content-type": type,
      "content-range": `bytes ${start}-${end}/${body.length}`,
      "content-length": end - start + 1,
      "accept-ranges": "bytes",
    });
    response.end(request.method === "HEAD" ? undefined : body.subarray(start, end + 1));
    return;
  }
  response.writeHead(200, {
    "content-type": type,
    "content-length": body.length,
    "accept-ranges": "bytes",
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  if (bytesPerSecond > 0) {
    // Pace the body in ~20 writes a second; an update proof can then show real progress.
    const chunk = Math.max(16 * 1024, Math.round(bytesPerSecond / 20));
    const delay = Math.max(10, Math.round((chunk / bytesPerSecond) * 1000));
    let offset = 0;
    const pump = () => {
      if (offset >= body.length) {
        response.end();
        return;
      }
      const end = Math.min(offset + chunk, body.length);
      response.write(body.subarray(offset, end));
      offset = end;
      setTimeout(pump, delay);
    };
    pump();
    return;
  }
  response.end(body);
});

server.listen(port, host, () => {
  process.stdout.write(`serving ${dir} at http://${host}:${port}/ (latest.yml, installers only)\n`);
});
