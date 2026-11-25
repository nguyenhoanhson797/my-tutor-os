const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sevenZip = require("7zip-bin");

const runtimes = require("../src/runtimes");
const { MonolithRuntime, RuntimeFailure, waitFor } = require("../src/monolith");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Free loopback ports, so these tests never depend on the desktop's real ports being unused.
async function freePorts(count) {
  const net = require("node:net");
  const servers = [];
  for (let i = 0; i < count; i++) {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
  }
  const ports = servers.map(server => server.address().port);
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  return ports;
}

function portsFrom([web, api, mailSmtp, mailHttp, postgres]) {
  return { web, api, mailSmtp, mailHttp, postgres };
}

test("a bundled runtime archive is extracted once and then reused", async () => {
  const root = tempDir("mtos-archive-");
  const staging = path.join(root, "staging");
  for (const relative of [
    "python/python.exe",
    "app-src/mytutoros/app/platform_agent.py",
    "app-src/alembic.ini",
    "postgres/bin/initdb.exe",
    "mailpit/mailpit.exe",
    "web/server.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(staging, relative)), { recursive: true });
    fs.writeFileSync(path.join(staging, relative), "placeholder");
  }
  const bundled = path.join(root, "resources", "runtime");
  fs.mkdirSync(bundled, { recursive: true });
  const archive = path.join(bundled, "runtime.7z");
  const added = spawnSync(sevenZip.path7za, ["a", "-t7z", archive, "python", "app-src", "postgres", "mailpit", "web"], {
    cwd: staging,
    windowsHide: true,
  });
  assert.equal(added.status, 0, added.stderr?.toString());
  fs.copyFileSync(sevenZip.path7za, path.join(bundled, "7za.exe"));
  const digest = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  fs.writeFileSync(
    path.join(bundled, "manifest.json"),
    `${JSON.stringify({ archive: { file: "runtime.7z", sha256: digest, bytes: fs.statSync(archive).size } })}\n`,
  );
  fs.rmSync(staging, { recursive: true, force: true });

  const cache = path.join(root, "cache");
  const first = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: cache });
  assert.ok(first.root.startsWith(cache));
  assert.equal(fs.readFileSync(first.webServer, "utf8"), "placeholder");
  const ready = path.join(first.root, ".ready");
  const firstWrite = fs.statSync(ready).mtimeMs;
  const second = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: cache });
  assert.equal(second.root, first.root);
  assert.equal(fs.statSync(ready).mtimeMs, firstWrite);
});

test("an incomplete runtime is reported with what is missing and how to stage it", () => {
  const root = tempDir("mtos-runtime-");
  assert.throws(
    () => runtimes.resolveRuntime({ resourcesPath: root, here: root, env: {} }),
    error => error instanceof runtimes.RuntimeError && /prepare-runtime/.test(error.message),
  );
});

test("a missing PostgreSQL runtime fails cleanly, leaves no password file, and stops nothing it did not start", async () => {
  const root = tempDir("mtos-monolith-");
  const home = path.join(root, "home");
  for (const relative of ["secrets", "logs", "state"]) fs.mkdirSync(path.join(home, relative), { recursive: true });
  const paths = {
    python: path.join(root, "missing-python.exe"),
    appSrc: root,
    postgresBin: path.join(root, "no-postgres"),
    mailpit: path.join(root, "no-mailpit.exe"),
    webServer: path.join(root, "no-server.js"),
    webDir: root,
  };
  const secrets = { postgresPassword: "c".repeat(48), agentKeyEncryptionKey: "d".repeat(43) };
  const lines = [];
  const ports = portsFrom(await freePorts(5));
  const runtime = new MonolithRuntime({ home, secrets, paths, ports, onLine: line => lines.push(line), timeoutMs: 2000 });
  await assert.rejects(runtime.up(), error => error instanceof RuntimeFailure && /database cluster/.test(error.message));
  assert.equal(fs.existsSync(path.join(home, "secrets", "initdb-password.tmp")), false, "the password file is removed");
  assert.equal(runtime.running, false);
  assert.equal(runtime.children.size, 0);
  assert.ok(lines.every(line => !line.includes(secrets.postgresPassword)), "secrets never reach the status lines");
});

test("the runtime refuses to start over a port another program holds", async () => {
  const net = require("node:net");
  const ports = portsFrom(await freePorts(5));
  const server = net.createServer();
  await new Promise(resolve => server.listen(ports.api, "127.0.0.1", resolve));
  try {
    const root = tempDir("mtos-port-");
    const home = path.join(root, "home");
    fs.mkdirSync(home, { recursive: true });
    const runtime = new MonolithRuntime({
      home,
      ports,
      secrets: { postgresPassword: "e".repeat(48), agentKeyEncryptionKey: "f".repeat(43) },
      paths: { python: "x", appSrc: root, postgresBin: root, mailpit: "x", webServer: "x", webDir: root },
    });
    await assert.rejects(runtime.up(), error => error instanceof RuntimeFailure && /already in use/.test(error.message));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("waitFor returns true once a check passes and false when the deadline ends", async () => {
  let calls = 0;
  assert.equal(await waitFor(() => ++calls >= 2, { timeoutMs: 3000, intervalMs: 10 }), true);
  assert.equal(await waitFor(() => false, { timeoutMs: 50, intervalMs: 10 }), false);
});
