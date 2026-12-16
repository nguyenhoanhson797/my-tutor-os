const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dbinit = require("../src/dbinit");
const config = require("../src/config");
const { MonolithRuntime, PostgresRecovering, RuntimeFailure } = require("../src/monolith");

const WOULDBLOCK = "retryable: socket busy (WSAEWOULDBLOCK)";
const PASSWORD = "p".repeat(48);

function makeRuntime({ helper, pgctl = () => ({ code: 0 }), dbTuning = {} }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-dbinit-"));
  fs.mkdirSync(path.join(home, "logs"), { recursive: true });
  const calls = { helper: 0, pgctl: [] };
  const runner = async (file, args, options = {}) => {
    if (/pg_ctl/.test(file)) {
      calls.pgctl.push(args.filter(arg => ["status", "start", "stop"].includes(arg)).join(""));
      return pgctl(args, calls);
    }
    calls.helper += 1;
    // The fake helper: a child that prints one line and exits with a code.
    const outcome = helper(calls.helper);
    if (outcome.line) {
      options.logStream?.write(`${outcome.line}\n`);
      options.onLine?.(outcome.line);
    }
    return { code: outcome.code };
  };
  const sleeps = [];
  const lines = [];
  const runtime = new MonolithRuntime({
    home,
    secrets: { postgresPassword: PASSWORD, agentKeyEncryptionKey: "k".repeat(43) },
    paths: { python: "python.exe", appSrc: home, postgresBin: path.join(home, "pg"), mailpit: "", webServer: "", webDir: home },
    onLine: line => lines.push(line),
    runner,
    sleep: async ms => {
      sleeps.push(ms);
    },
    dbTuning,
  });
  runtime.env = config.platformEnv(home, runtime.secrets);
  return { runtime, calls, sleeps, lines, home };
}

async function logText(runtime) {
  return fs.readFileSync(runtime.logPath("database"), "utf8");
}

test("WSAEWOULDBLOCK and fork failures are retryable; a wrong password is not", () => {
  for (const text of [
    "A non-blocking socket operation could not be completed immediately.",
    "could not fork new process for connection",
    "connect ECONNREFUSED 127.0.0.1:47432",
    "EAGAIN",
    "the database system is starting up",
    "SQLSTATE 57P03",
  ]) {
    assert.equal(dbinit.isRetryableMessage(text), true, text);
  }
  assert.equal(dbinit.isRetryableMessage("failed: database refused (SQLSTATE 28P01)"), false);
});

test("the database is created after WSAEWOULDBLOCK fails the first attempts, and PostgreSQL stays up", async () => {
  const { runtime, calls, sleeps } = makeRuntime({
    helper: n => (n <= 3 ? { code: dbinit.RETRYABLE_EXIT, line: WOULDBLOCK } : { code: 0, line: "created" }),
  });
  await runtime.ensureDatabase();
  assert.equal(calls.helper, 4);
  assert.ok(!calls.pgctl.includes("stop"), "PostgreSQL is not stopped on a retryable error");
  assert.deepEqual(sleeps.slice(0, 3), [500, 1000, 2000], "exponential backoff");
  const log = await logText(runtime);
  assert.match(log, /attempt 1: failed \(retryable\)/);
  assert.match(log, /attempt 4: database ready/);
  assert.ok(!log.includes(PASSWORD));
});

test("a stopped server is started again before the next attempt", async () => {
  let running = false;
  const { runtime, calls } = makeRuntime({
    helper: n => (n === 1 ? { code: dbinit.RETRYABLE_EXIT, line: "retryable: connection refused" } : { code: 0, line: "present" }),
    pgctl: args => {
      if (args.includes("status")) return { code: running ? 0 : 3 };
      if (args.includes("start")) running = true;
      return { code: 0 };
    },
  });
  // portOpen on the real port 47432 is false on a clean machine; use a free port set to be safe.
  runtime.ports = { ...runtime.ports, postgres: 1 };
  await runtime.ensureDatabase();
  assert.ok(calls.pgctl.includes("start"));
});

test("a helper that is killed on timeout (no exit code) is retried", async () => {
  const { runtime, calls } = makeRuntime({ helper: n => (n === 1 ? { code: null } : { code: 0 }) });
  await runtime.ensureDatabase();
  assert.equal(calls.helper, 2);
});

test("a database that can never be reached ends in a plain message with the log path, not a raw error", async () => {
  const { runtime, calls } = makeRuntime({
    helper: () => ({ code: dbinit.RETRYABLE_EXIT, line: WOULDBLOCK }),
    dbTuning: { attemptsPerRound: 3, freshRounds: 1 },
  });
  await assert.rejects(runtime.ensureDatabase(), error => {
    assert.ok(error instanceof RuntimeFailure);
    assert.match(error.message, /could not prepare its local database/);
    assert.match(error.message, /start MyTutorOS again/);
    assert.ok(error.message.includes(runtime.logPath("database")));
    assert.ok(!/WSAEWOULDBLOCK|socket|CreateProcess|Traceback/.test(error.message), "no raw error text");
    return true;
  });
  assert.equal(calls.helper, 6, "two rounds of three attempts");
});

test("a timeout names the unresponsive server, not free memory (item 130)", async () => {
  const { runtime } = makeRuntime({
    helper: () => ({ code: dbinit.RETRYABLE_EXIT, line: "retryable: connection timed out" }),
    dbTuning: { attemptsPerRound: 2, freshRounds: 0 },
  });
  await assert.rejects(runtime.ensureDatabase(), error => {
    assert.match(error.message, /did not answer in time/);
    assert.ok(!/short of free memory/.test(error.message), "no unconditional memory claim");
    assert.ok(error.message.includes(runtime.logPath("database")));
    assert.ok(!/password|postgresql:\/\//i.test(error.message), "no raw driver text or URL");
    return true;
  });
});

test("failure causes map helper labels to fixed plain phrases, never raw text", () => {
  assert.match(dbinit.failureCause("retryable: connection timed out"), /did not answer in time/);
  assert.match(dbinit.failureCause("retryable: connection refused"), /could not be reached/);
  assert.match(dbinit.failureCause(WOULDBLOCK), /too busy/);
  assert.match(dbinit.failureCause("retryable: server busy (SQLSTATE 53300)"), /already fully busy/);
  assert.match(dbinit.failureCause("failed: database refused (SQLSTATE 28P01)"), /could not be reached/);
  assert.match(dbinit.failureCause(""), /could not be reached or created/);
  for (const label of ["retryable: connection timed out", WOULDBLOCK, "failed: database refused (SQLSTATE 28P01)", ""]) {
    const message = dbinit.plainFailureMessage("C:\\logs\\database.log", label);
    assert.ok(!/short of free memory/.test(message), label);
    assert.match(message, /could not prepare its local database/);
    assert.match(message, /start MyTutorOS again/);
  }
});

test("a non-retryable failure is tried once more as a fresh round, then reported plainly", async () => {
  const { runtime, calls } = makeRuntime({
    helper: () => ({ code: 1, line: "failed: database refused (SQLSTATE 28P01)" }),
  });
  await assert.rejects(runtime.ensureDatabase(), /could not prepare its local database/);
  assert.equal(calls.helper, 1 + DEFAULT_FRESH_ROUNDS);
});

const DEFAULT_FRESH_ROUNDS = dbinit.DEFAULTS.freshRounds;

test("the overall deadline stops the retries", async () => {
  let now = 0;
  const result = await dbinit.createWithRetry({
    attempt: async () => ({ ok: false, retryable: true, reason: "busy" }),
    sleep: async ms => {
      now += ms;
    },
    now: () => now,
    totalTimeoutMs: 10000,
  });
  assert.equal(result.ok, false);
  assert.ok(now <= 10000 + 15000, "gives up soon after the deadline");
});

test("attempts run one at a time", async () => {
  let active = 0;
  let peak = 0;
  let n = 0;
  await dbinit.createWithRetry({
    attempt: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setImmediate(resolve));
      active -= 1;
      n += 1;
      return n < 4 ? { ok: false, retryable: true, reason: "busy" } : { ok: true };
    },
    sleep: async () => {},
  });
  assert.equal(peak, 1);
});

test("the embedded server is started with a capped max_connections", async () => {
  const seen = [];
  const { runtime } = makeRuntime({
    helper: () => ({ code: 0 }),
    pgctl: args => {
      seen.push(args);
      return { code: args.includes("status") ? 3 : 0 };
    },
  });
  runtime.ports = { ...runtime.ports, postgres: 1 };
  await runtime.startServer();
  const start = seen.find(args => args.includes("start"));
  const options = start[start.indexOf("-o") + 1];
  assert.match(options, /-c max_connections=50\b/);
});

test("a later round against a still-recovering server is recovery, not a fatal failure", async () => {
  // Each "Keep waiting" round builds a new runtime, so its log point starts after the markers the
  // earlier round wrote and there is nothing new in the tail: the helper's own SQLSTATE label is
  // what still says "recovering" instead of the fatal "could not prepare its local database".
  const { runtime } = makeRuntime({
    helper: () => ({ code: dbinit.RETRYABLE_EXIT, line: "retryable: server busy (SQLSTATE 57P03)" }),
    dbTuning: { attemptsPerRound: 2, freshRounds: 0 },
  });
  await assert.rejects(
    runtime.ensureDatabase(),
    error => error instanceof PostgresRecovering && error.recovering === true,
  );
});

test("the helper's own recovery labels are recovery, not a broken database", () => {
  // These are exactly what database.py prints (see classify there); the driver's text never gets here.
  assert.equal(dbinit.isRecoveryMessage("retryable: server busy (SQLSTATE 57P03)"), true);
  assert.equal(dbinit.isRecoveryMessage("retryable: server is starting up"), true);
  assert.equal(dbinit.isRecoveryMessage("retryable: socket busy (WSAEWOULDBLOCK)"), false);
  assert.equal(dbinit.isRecoveryMessage("failed: database refused (SQLSTATE 28P01)"), false);
  assert.equal(dbinit.isRecoveryMessage("retryable: server busy (SQLSTATE 53300)"), false, "too many connections is not recovery");
});
