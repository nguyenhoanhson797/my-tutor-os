const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { StartupTrace, parseStartupLines } = require("../src/startup");
const warmstack = require("../src/warmstack");
const { MonolithRuntime } = require("../src/monolith");

function tempHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-startup-"));
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "logs"), { recursive: true });
  return { root, home };
}

test("startup marks are monotonic and each stage is recorded exactly once", () => {
  let clock = 0;
  const lines = [];
  const trace = new StartupTrace({
    run: "test-run",
    clock: () => (clock += 100),
    log: line => lines.push(line),
  });

  assert.equal(trace.mark("app-ready"), 100);
  assert.equal(trace.mark("app-ready"), 100, "a retry must not move the first attempt's time");
  assert.equal(trace.mark("web-ready"), 200);
  assert.equal(trace.has("shell-painted"), false);
  assert.deepEqual(lines, [
    "startup run=test-run stage=app-ready ms=100",
    "startup run=test-run stage=web-ready ms=200",
  ]);
});

test("the log parser groups stage lines by measurement run", () => {
  const runs = parseStartupLines(
    [
      "2026-01-01T00:00:00.000Z startup run=one stage=web-ready ms=800",
      "2026-01-01T00:00:00.000Z startup run=two stage=web-ready ms=1200",
      "2026-01-01T00:00:00.000Z startup run=one stage=shell-painted ms=1600",
      "2026-01-01T00:00:00.000Z api is ready",
    ].join("\n"),
  );
  assert.deepEqual(runs.get("one"), { "web-ready": 800, "shell-painted": 1600 });
  assert.deepEqual(runs.get("two"), { "web-ready": 1200 });
  assert.equal(runs.has("api"), false);
});

test("the warm stack state round-trips and is refused for another build", () => {
  const { home } = tempHome();
  assert.equal(warmstack.read(home), null);

  warmstack.write(home, {
    version: "0.0.4",
    runtimeRoot: "C:\\runtime\\a",
    pids: { web: 11, api: 12, worker: 13, mailpit: 14, postgres: 15 },
    migrationHead: "0031_example",
    migrated: true,
  });
  const saved = warmstack.read(home);
  assert.equal(saved.pids.web, 11);
  assert.equal(saved.migrationHead, "0031_example");
  assert.equal(warmstack.sameBuild(saved, { version: "0.0.4", runtimeRoot: "C:\\runtime\\a" }), true);
  assert.equal(warmstack.sameBuild(saved, { version: "0.0.5", runtimeRoot: "C:\\runtime\\a" }), false);
  assert.equal(warmstack.sameBuild(saved, { version: "0.0.4", runtimeRoot: "C:\\runtime\\b" }), false);
  assert.equal(warmstack.sameBuild(saved, {}), true, "a loose development run has no build identity to compare");
  assert.equal(warmstack.sameBoot(saved), true, "a state file written now belongs to this boot");
  assert.equal(warmstack.sameBoot({ ...saved, bootTime: saved.bootTime - 24 * 60 * 60 * 1000 }), false, "yesterday's pids are not trusted");

  warmstack.clear(home);
  assert.equal(warmstack.read(home), null);
});

test("a recorded pid is only trusted while the process exists", () => {
  assert.equal(warmstack.alive(process.pid), true);
  assert.equal(warmstack.alive(0), false);
  assert.equal(warmstack.alive("not a pid"), false);
  assert.equal(warmstack.alive(2147480000), false);
});

test("stopping a recorded stack with no live processes removes the state and starts nothing", async () => {
  const { home } = tempHome();
  warmstack.write(home, {
    version: "0.0.4",
    runtimeRoot: "C:\\runtime\\a",
    pids: { web: 2147480000, api: 2147480001, worker: 2147480002, mailpit: 2147480003, postgres: 2147480004 },
  });
  const stopped = await MonolithRuntime.stopFromState({ home });
  assert.equal(stopped, true);
  assert.equal(warmstack.read(home), null, "the clean stop forgets the stack");
  assert.equal(await MonolithRuntime.stopFromState({ home }), false, "a second stop is a no-op");
});

test("a home with a running cluster but no warm state is named, not silently left running", async () => {
  // A launch that started PostgreSQL and failed before the state file was written leaves the cluster
  // running with nothing recorded, and without the state there is no recorded pg_ctl to stop it with.
  // The stop must say so by name, not report "nothing to stop".
  const { home } = tempHome();
  const pgdata = path.join(home, "pgdata");
  fs.mkdirSync(pgdata, { recursive: true });
  fs.writeFileSync(path.join(pgdata, "postmaster.pid"), `${process.pid}\n${pgdata}\n0\n47432\n`);
  const lines = [];
  const stopped = await MonolithRuntime.stopFromState({ home, onLine: line => lines.push(line) });
  assert.equal(stopped, false, "nothing is recorded to stop it with");
  assert.ok(lines.some(line => /PostgreSQL.*running.*not recorded/.test(line)), "the running cluster is named");
});
