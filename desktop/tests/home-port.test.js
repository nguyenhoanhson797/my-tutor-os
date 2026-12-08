const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const homeModule = require("../src/home");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("a new home records its own PostgreSQL port, and a second home gets a different one", async () => {
  const first = tempDir("mtos-port-a-");
  const second = tempDir("mtos-port-b-");
  try {
    homeModule.initHome(first, { appVersion: "test" });
    const a = await homeModule.assignPostgresPort(first, { preferred: 47432 });
    homeModule.initHome(second, { appVersion: "test" });
    const b = await homeModule.assignPostgresPort(second, { preferred: 47432 });
    assert.equal(Number.isInteger(a) && a > 0, true, "the port is a number");
    assert.notEqual(a, b, "two homes do not share a PostgreSQL port by default");
    assert.equal(homeModule.readPostgresPort(first), a, "the port is recorded inside the home");
    assert.equal(await homeModule.assignPostgresPort(first, { preferred: 47432 }), a, "an existing home keeps its port");
  } finally {
    fs.rmSync(first, { recursive: true, force: true });
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test("a recorded port that another program now holds is refused, not reused", async () => {
  const home = tempDir("mtos-port-busy-");
  const busy = net.createServer(socket => socket.end());
  await new Promise(resolve => busy.listen(0, "127.0.0.1", resolve));
  try {
    homeModule.initHome(home, { appVersion: "test" });
    homeModule.recordPostgresPort(home, busy.address().port);
    await assert.rejects(
      homeModule.assignPostgresPort(home, { preferred: 47432 }),
      error => /already in use|another program/i.test(error.message),
      "a busy recorded port is a named refusal",
    );
  } finally {
    busy.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
