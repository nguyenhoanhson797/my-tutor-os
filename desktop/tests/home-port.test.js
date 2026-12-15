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

/** A full preferred port set from ports the OS just offered, so tests never depend on real ones. */
async function freePortSet() {
  const servers = [];
  for (let i = 0; i < 5; i += 1) {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
  }
  const [web, api, mailSmtp, mailHttp, postgres] = servers.map(server => server.address().port);
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  return { web, api, mailSmtp, mailHttp, postgres };
}

/** Hold every port in a set at once, the way a running stack holds its home's ports. */
async function whileHoldingAll(ports, action) {
  const holders = await Promise.all(
    ports.map(async port => {
      const holder = net.createServer(socket => socket.end());
      await new Promise(resolve => holder.listen(port, "127.0.0.1", resolve));
      return holder;
    }),
  );
  try {
    return await action();
  } finally {
    await Promise.all(holders.map(holder => new Promise(resolve => holder.close(resolve))));
  }
}

// Assigning a port only records it; the first home's PostgreSQL is what holds it once it starts.
// The test holds the first home's port the way a running stack would, then assigns the second.
async function whileHeld(port, action) {
  const holder = net.createServer(socket => socket.end());
  await new Promise(resolve => holder.listen(port, "127.0.0.1", resolve));
  try {
    return await action();
  } finally {
    await new Promise(resolve => holder.close(resolve));
  }
}

test("a new home records its own PostgreSQL port, and a second home gets a different one while the first holds its own", async () => {
  const first = tempDir("mtos-port-a-");
  const second = tempDir("mtos-port-b-");
  try {
    homeModule.initHome(first, { appVersion: "test" });
    const a = await homeModule.assignPostgresPort(first, { preferred: 47432 });
    assert.equal(Number.isInteger(a) && a > 0, true, "the port is a number");
    const b = await whileHeld(a, async () => {
      homeModule.initHome(second, { appVersion: "test" });
      return homeModule.assignPostgresPort(second, { preferred: 47432 });
    });
    assert.notEqual(a, b, "two homes do not share a PostgreSQL port while the first one runs");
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

test("a new default home records the preferred port set unchanged and keeps it", async () => {
  const home = tempDir("mtos-ports-default-");
  try {
    const preferred = await freePortSet();
    homeModule.initHome(home, { appVersion: "test" });
    const assigned = await homeModule.assignDesktopPorts(home, { preferred });
    assert.deepEqual(assigned, preferred, "the default home keeps the fixed ports");
    assert.deepEqual(homeModule.readPorts(home), preferred, "the set is recorded in the home");
    assert.equal(homeModule.readPostgresPort(home), preferred.postgres, "the legacy key mirrors PostgreSQL");
    assert.deepEqual(await homeModule.assignDesktopPorts(home, { preferred }), preferred, "a recorded set is kept");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("two isolated homes get disjoint recorded port sets while the first one runs", async () => {
  const first = tempDir("mtos-ports-iso-a-");
  const second = tempDir("mtos-ports-iso-b-");
  try {
    const preferred = await freePortSet();
    homeModule.initHome(first, { appVersion: "test" });
    homeModule.initHome(second, { appVersion: "test" });
    const a = await homeModule.assignDesktopPorts(first, { preferred, isolated: true });
    assert.equal(new Set(Object.values(a)).size, 5, "one home's ports are distinct");
    const b = await whileHoldingAll(Object.values(a), async () =>
      homeModule.assignDesktopPorts(second, { preferred, isolated: true }),
    );
    assert.equal(new Set(Object.values(b)).size, 5, "the second home's ports are distinct");
    assert.deepEqual(Object.values(b).filter(port => Object.values(a).includes(port)), [], "no shared port");
    assert.deepEqual(homeModule.readPorts(second), b, "the second set is recorded in its own home");
    assert.deepEqual(
      await homeModule.assignDesktopPorts(first, { preferred, isolated: true }),
      a,
      "the first home keeps its recorded set",
    );
  } finally {
    fs.rmSync(first, { recursive: true, force: true });
    fs.rmSync(second, { recursive: true, force: true });
  }
});

test("a recorded full port set with a busy member is refused by name, not reused", async () => {
  const home = tempDir("mtos-ports-busy-");
  const preferred = await freePortSet();
  const busy = net.createServer(socket => socket.end());
  await new Promise(resolve => busy.listen(preferred.api, "127.0.0.1", resolve));
  try {
    homeModule.initHome(home, { appVersion: "test" });
    homeModule.recordPorts(home, preferred);
    await assert.rejects(
      homeModule.assignDesktopPorts(home, { preferred }),
      error => error.message.includes(`Port ${preferred.api} (API)`) && /already in use/.test(error.message),
      "the busy recorded API port is a named refusal",
    );
  } finally {
    busy.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a legacy recorded PostgreSQL port survives full-set assignment", async () => {
  const home = tempDir("mtos-ports-legacy-");
  try {
    const preferred = await freePortSet();
    homeModule.initHome(home, { appVersion: "test" });
    homeModule.recordPostgresPort(home, preferred.postgres);
    const assigned = await homeModule.assignDesktopPorts(home, { preferred, isolated: true });
    assert.equal(assigned.postgres, preferred.postgres, "the recorded PostgreSQL port is kept");
    assert.equal(homeModule.readPorts(home).postgres, preferred.postgres);
    assert.equal(homeModule.readPostgresPort(home), preferred.postgres, "the legacy key still mirrors it");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
