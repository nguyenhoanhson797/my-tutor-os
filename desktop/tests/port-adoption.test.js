const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const { MonolithRuntime } = require("../src/monolith");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function listen() {
  return new Promise(resolve => {
    const server = net.createServer(socket => socket.end());
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("a foreign listener on this home's PostgreSQL port is not adopted as this home's database", async () => {
  // Another home (or another program) answers on the port this home's warm state names. Adoption
  // must not trust the listener: it has no data directory or marker of this home behind it.
  const foreign = await listen();
  const port = foreign.address().port;
  const home = tempDir("mtos-adopt-");
  try {
    fs.mkdirSync(path.join(home, "state"), { recursive: true });
    const runtime = new MonolithRuntime({
      home,
      secrets: { postgresPassword: "c".repeat(48), agentKeyEncryptionKey: "d".repeat(43) },
      paths: { python: "python.exe", appSrc: home, postgresBin: path.join(home, "pg"), mailpit: "x", webServer: "x", webDir: home },
      ports: { web: 1, api: 2, mailSmtp: 3, mailHttp: 4, postgres: port },
      runner: async () => ({ code: 0 }),
      sleep: async () => {},
    });
    await assert.rejects(
      runtime.adoptWarm({ pids: {} }, true),
      error => /not this home/.test(error.message),
      "a listener this home does not own is a named refusal",
    );
    assert.equal(runtime.adopted.has("postgres"), false, "and it is not adopted");
  } finally {
    foreign.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
