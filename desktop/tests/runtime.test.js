const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const runtimes = require("../src/runtimes");
const { MonolithRuntime, RuntimeFailure, waitFor } = require("../src/monolith");
const config = require("../src/config");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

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
  const runtime = new MonolithRuntime({ home, secrets, paths, onLine: line => lines.push(line), timeoutMs: 2000 });
  await assert.rejects(runtime.up(), error => error instanceof RuntimeFailure && /database cluster/.test(error.message));
  assert.equal(fs.existsSync(path.join(home, "secrets", "initdb-password.tmp")), false, "the password file is removed");
  assert.equal(runtime.running, false);
  assert.equal(runtime.children.size, 0);
  assert.ok(lines.every(line => !line.includes(secrets.postgresPassword)), "secrets never reach the status lines");
});

test("the runtime refuses to start over a port another program holds", async () => {
  const net = require("node:net");
  const server = net.createServer();
  await new Promise(resolve => server.listen(config.PORTS.api, "127.0.0.1", resolve));
  try {
    const root = tempDir("mtos-port-");
    const home = path.join(root, "home");
    fs.mkdirSync(home, { recursive: true });
    const runtime = new MonolithRuntime({
      home,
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
