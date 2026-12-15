const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sevenZip = require("7zip-bin");

const runtimes = require("../src/runtimes");
const config = require("../src/config");
const { MonolithRuntime, PostgresRecovering, RuntimeFailure, waitFor } = require("../src/monolith");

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

/** Build resources/runtime with a real 7z of the minimal layout the app checks for. */
function bundledArchive(root) {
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
    `${JSON.stringify({
      archive: { file: "runtime.7z", sha256: digest, bytes: fs.statSync(archive).size },
      migration_head: "0029_agent_navigation_events",
    })}\n`,
  );
  fs.rmSync(staging, { recursive: true, force: true });
  return { bundled, archive, digest };
}

test("a bundled runtime archive is extracted once and then reused", async () => {
  const root = tempDir("mtos-archive-");
  bundledArchive(root);

  const cache = path.join(root, "cache");
  const first = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: cache });
  assert.ok(first.root.startsWith(cache));
  assert.equal(fs.readFileSync(first.webServer, "utf8"), "placeholder");
  assert.equal(
    first.manifest.migration_head,
    "0029_agent_navigation_events",
    "the build manifest is carried from resources into the extracted runtime",
  );
  const ready = path.join(first.root, ".ready");
  const firstWrite = fs.statSync(ready).mtimeMs;
  const second = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: cache });
  assert.equal(second.root, first.root);
  assert.equal(fs.statSync(ready).mtimeMs, firstWrite);
});

test("a stale partial runtime next to the archive does not shadow it", async () => {
  // The owner's report: an install folder reused from an older layout still held python/ and web/,
  // so the old code treated it as a loose runtime and failed on app-src, postgres and mailpit
  // instead of extracting the archive that was sitting right next to those folders.
  const root = tempDir("mtos-stale-");
  const { bundled } = bundledArchive(root);
  fs.mkdirSync(path.join(bundled, "python"), { recursive: true });
  fs.writeFileSync(path.join(bundled, "python", "python.exe"), "leftover");
  fs.mkdirSync(path.join(bundled, "web"), { recursive: true });
  fs.writeFileSync(path.join(bundled, "web", "server.js"), "leftover");

  const cache = path.join(root, "cache");
  const paths = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: cache });
  assert.ok(paths.root.startsWith(cache), `expected the extracted archive, got ${paths.root}`);
  assert.equal(fs.readFileSync(paths.python, "utf8"), "placeholder");
  assert.equal(fs.readFileSync(paths.webServer, "utf8"), "placeholder");
});

test("a half-written runtime folder does not block the next start", async () => {
  // The owner's second report: an interrupted extraction left <digest>/postgres behind, and the
  // next start failed with EPERM while deleting it. A held file must not stop the app from
  // preparing the runtime; the folder is renamed aside and the archive is extracted again.
  const root = tempDir("mtos-eperm-");
  const { digest } = bundledArchive(root);
  const cache = path.join(root, "cache");
  const target = path.join(cache, "runtime", digest);
  fs.mkdirSync(path.join(target, "postgres"), { recursive: true });
  const partial = path.join(target, "postgres", "postgres.exe");
  fs.writeFileSync(partial, "partial");
  const held = fs.openSync(partial, "r");
  try {
    const paths = await runtimes.ensureRuntime({
      resourcesPath: path.join(root, "resources"),
      here: root,
      cacheRoot: cache,
    });
    assert.ok(paths.root.startsWith(cache));
    assert.ok(fs.existsSync(path.join(paths.root, ".ready")));
    assert.equal(fs.readFileSync(paths.webServer, "utf8"), "placeholder");
  } finally {
    fs.closeSync(held);
  }
});

test("a complete alternate runtime is reused when the canonical folder is incomplete", async () => {
  // If Windows will not release <digest>, a start that already extracted <digest>-<stamp> must keep
  // using it instead of unpacking the 377 MB archive again.
  const root = tempDir("mtos-alternate-");
  const { digest } = bundledArchive(root);
  const cache = path.join(root, "cache");
  const runtimeDir = path.join(cache, "runtime");
  const first = await runtimes.ensureRuntime({
    resourcesPath: path.join(root, "resources"),
    here: root,
    cacheRoot: cache,
  });
  const alternate = path.join(runtimeDir, `${digest}-earlier`);
  fs.renameSync(first.root, alternate);
  fs.mkdirSync(path.join(runtimeDir, digest, "postgres"), { recursive: true });
  fs.writeFileSync(path.join(runtimeDir, digest, "postgres", "postgres.exe"), "partial");

  const second = await runtimes.ensureRuntime({
    resourcesPath: path.join(root, "resources"),
    here: root,
    cacheRoot: cache,
  });
  assert.equal(second.root, alternate);
  assert.equal(fs.readFileSync(second.webServer, "utf8"), "placeholder");
});

test("an isolated cache seeds its runtime by hardlink from an extracted shared cache, without unpacking", async () => {
  // Item 475: the installer extracts the shared cache at install time; an isolated profile must
  // be able to seed its own tree from it by hardlink instead of unpacking the archive again.
  const root = tempDir("mtos-seed-");
  const { bundled } = bundledArchive(root);
  const shared = path.join(root, "shared-cache");
  const seeded = await runtimes.ensureRuntime({ resourcesPath: path.join(root, "resources"), here: root, cacheRoot: shared });
  assert.ok(fs.existsSync(path.join(seeded.root, ".ready")));
  // Make the bundled archive unusable: any extraction attempt now fails, so success below can
  // only come from seeding. The manifest digest is unchanged, as after a real install.
  fs.writeFileSync(path.join(bundled, "runtime.7z"), "garbage-not-an-archive");
  const isolated = path.join(root, "isolated-cache");
  const paths = await runtimes.ensureRuntime({
    resourcesPath: path.join(root, "resources"),
    here: root,
    cacheRoot: isolated,
    seedRoot: shared,
  });
  assert.ok(paths.root.startsWith(isolated), `expected the seeded profile tree, got ${paths.root}`);
  assert.equal(fs.readFileSync(paths.webServer, "utf8"), "placeholder");
  assert.ok(fs.existsSync(path.join(paths.root, ".ready")));
  assert.equal(
    fs.statSync(paths.webServer).ino,
    fs.statSync(seeded.webServer).ino,
    "seeded files are hardlinks into the shared tree, not copies",
  );
  assert.equal(fs.readFileSync(seeded.webServer, "utf8"), "placeholder", "the seed tree is only read");
});

test("a seed root without the ready digest falls back to extracting the archive", async () => {
  const root = tempDir("mtos-seed-miss-");
  bundledArchive(root);
  const isolated = path.join(root, "isolated-cache");
  const paths = await runtimes.ensureRuntime({
    resourcesPath: path.join(root, "resources"),
    here: root,
    cacheRoot: isolated,
    seedRoot: path.join(root, "never-extracted"),
  });
  assert.ok(paths.root.startsWith(isolated));
  assert.equal(fs.readFileSync(paths.webServer, "utf8"), "placeholder");
  assert.ok(fs.existsSync(path.join(paths.root, ".ready")));
});

test("linkTree recreates nested files as hardlinks and stamps no ready marker of its own", async () => {
  const root = tempDir("mtos-linktree-");
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  fs.mkdirSync(path.join(source, "a", "c"), { recursive: true });
  fs.writeFileSync(path.join(source, "a", "b.txt"), "one");
  fs.writeFileSync(path.join(source, "a", "c", "d.txt"), "two");
  fs.writeFileSync(path.join(source, ".ready"), "source marker");

  await runtimes.linkTree(source, target);

  assert.equal(fs.readFileSync(path.join(target, "a", "b.txt"), "utf8"), "one");
  assert.equal(fs.readFileSync(path.join(target, "a", "c", "d.txt"), "utf8"), "two");
  assert.equal(fs.existsSync(path.join(target, ".ready")), false, "the caller owns the ready marker");
  assert.equal(
    fs.statSync(path.join(target, "a", "b.txt")).ino,
    fs.statSync(path.join(source, "a", "b.txt")).ino,
    "same-volume files are hardlinks, not copies",
  );

  const emptySource = path.join(root, "empty-source");
  const emptyTarget = path.join(root, "empty-target");
  fs.mkdirSync(emptySource, { recursive: true });
  await runtimes.linkTree(emptySource, emptyTarget);
  assert.ok(fs.statSync(emptyTarget).isDirectory(), "an empty tree still creates the target");
});

test("an incomplete runtime is reported in plain words, without a build command", () => {
  const root = tempDir("mtos-runtime-");
  assert.throws(
    () => runtimes.resolveRuntime({ resourcesPath: root, here: root, env: {} }),
    error =>
      error instanceof runtimes.RuntimeError &&
      /missing part of its local runtime/.test(error.message) &&
      /Reinstall MyTutorOS/.test(error.message) &&
      !/npm|prepare-runtime|desktop\//.test(error.message),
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

/** A runtime whose pg_ctl and Python helpers are fakes; `adoptCode` answers the template password helper. */
function templateRuntime({ adoptCode = 0 } = {}) {
  const root = tempDir("mtos-template-");
  const home = path.join(root, "home");
  const runtimeRoot = path.join(root, "runtime");
  const template = path.join(runtimeRoot, "pgdata-template");
  fs.mkdirSync(path.join(template, "base"), { recursive: true });
  fs.mkdirSync(path.join(home, "secrets"), { recursive: true });
  fs.mkdirSync(path.join(home, "logs"), { recursive: true });
  fs.writeFileSync(path.join(template, "PG_VERSION"), "16\n");
  fs.writeFileSync(path.join(template, "template-marker"), "from-template");
  fs.writeFileSync(
    path.join(template, "pg_hba.conf"),
    [
      "# TYPE  DATABASE        USER            ADDRESS                 METHOD",
      "local   all             all                                     trust",
      "host    all             all             127.0.0.1/32            trust",
      "host    all             all             ::1/128                 trust",
      "host    replication     all             127.0.0.1/32            trust",
      "",
    ].join("\n"),
  );
  const calls = [];
  const lines = [];
  let running = false;
  const runner = async (file, args) => {
    calls.push({ file, args });
    if (/pg_ctl/.test(file)) {
      if (args.includes("status")) return { code: running ? 0 : 3 };
      if (args.includes("start")) {
        running = true;
        return { code: 0 };
      }
      if (args.includes("stop")) running = false;
      return { code: 0 };
    }
    return { code: args.join(" ").includes("template_password") ? adoptCode : 0 };
  };
  const runtime = new MonolithRuntime({
    home,
    secrets: { postgresPassword: "c".repeat(48), agentKeyEncryptionKey: "d".repeat(43) },
    paths: {
      root: runtimeRoot,
      python: "python.exe",
      appSrc: root,
      postgresBin: path.join(root, "pg"),
      mailpit: "x",
      webServer: "x",
      webDir: root,
    },
    ports: portsFrom([1, 2, 3, 4, 5]),
    runner,
    sleep: async () => {},
    onLine: line => lines.push(line),
  });
  return { runtime, calls, lines, home };
}

test("a fresh home seeds its cluster from the bundled template and tightens pg_hba, without initdb", async () => {
  const { runtime, calls, lines, home } = templateRuntime();
  await runtime.startPostgres();
  const pgdata = path.join(home, "pgdata");
  assert.equal(fs.readFileSync(path.join(pgdata, "template-marker"), "utf8"), "from-template", "the cluster came from the template copy");
  const hba = fs.readFileSync(path.join(pgdata, "pg_hba.conf"), "utf8");
  assert.ok(/127\.0\.0\.1\/32\s+scram-sha-256/.test(hba), "the loopback host line is tightened");
  assert.ok(!/^host\s+all\s+all\s+127\.0\.0\.1\/32\s+trust/m.test(hba), "no trust loopback host line remains");
  assert.ok(calls.some(call => call.args.join(" ").includes("mtos_desktop.template_password")), "the password helper ran");
  assert.ok(calls.some(call => /pg_ctl/.test(call.file) && call.args.includes("reload")), "pg_hba was reloaded");
  // No initdb ran: initCluster spawns postgresBin/initdb.exe directly and that file does not
  // exist in this fixture, so a successful start proves the template path was taken.
  assert.ok(lines.every(line => !line.includes(runtime.secrets.postgresPassword)), "the password never reaches the status lines");
});

test("a template that cannot be adopted is discarded and a fresh cluster is attempted", async () => {
  const { runtime, home } = templateRuntime({ adoptCode: 1 });
  await assert.rejects(
    runtime.startPostgres(),
    error => error instanceof RuntimeFailure && /database cluster could not be created/.test(error.message),
  );
  assert.equal(
    fs.existsSync(path.join(home, "pgdata", "template-marker")),
    false,
    "the adopted copy was discarded before the fresh initdb attempt",
  );
});

test("seeding the template cluster does not block the event loop (item 482)", async () => {
  // Regression: fs.cpSync held the loop for the whole template copy; on a slow disk
  // that starved the mail inbox's 30s start wait past its deadline although mailpit
  // was already listening. The async copy must let timers fire throughout.
  const { runtime, home } = templateRuntime();
  const template = path.join(home, "..", "runtime", "pgdata-template");
  for (let d = 0; d < 40; d++) {
    const dir = path.join(template, `bulk-${d}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let f = 0; f < 75; f++) fs.writeFileSync(path.join(dir, `f${f}.dat`), "x".repeat(64));
  }
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  try {
    const seeded = await runtime.seedClusterFromTemplate(path.join(home, "pgdata"));
    assert.equal(seeded, true);
  } finally {
    clearInterval(timer);
  }
  assert.equal(fs.readFileSync(path.join(home, "pgdata", "template-marker"), "utf8"), "from-template");
  assert.ok(ticks >= 3, `event loop starved during the copy (ticks=${ticks})`);
});

test("pure site-packages zip into lib.zip and impure ones stay on disk (item 482)", async () => {
  const { pathToFileURL } = require("node:url");
  const prepare = await import(pathToFileURL(path.join(__dirname, "../scripts/prepare-runtime.mjs")).href);
  const root = tempDir("mtos-zippure-");
  const site = path.join(root, "python", "Lib", "site-packages");
  const write = (relative, text = "x") => {
    const full = path.join(site, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  write("purepkg/__init__.py", "");
  write("purepkg/mod.py", "VALUE = 1\n");
  write("purepkg/py.typed", "");
  write("purepkg/sub/deep.py", "VALUE = 2\n");
  write("purepkg/types.pyi", "VALUE: int\n");
  // The template staging run leaves __pycache__ behind; a .pyc must not disqualify the package.
  write("purepkg/__pycache__/mod.cpython-313.pyc", "bytecode");
  write("nativepkg/__init__.py", "");
  write("nativepkg/_speed.pyd", "binary");
  write("datapkg/__init__.py", "");
  write("datapkg/schema.json", "{}");
  write("loose.py", "VALUE = 3\n");
  write("purepkg-1.0.dist-info/METADATA", "Name: purepkg\n");

  assert.deepEqual(prepare.classifyPurePackage(path.join(site, "purepkg")), { safe: true, files: 6 });
  assert.equal(prepare.classifyPurePackage(path.join(site, "nativepkg")).safe, false);
  assert.equal(prepare.classifyPurePackage(path.join(site, "datapkg")).safe, false);

  const result = prepare.zipPureSitePackages(path.join(root, "python"));
  assert.deepEqual(result.packages, ["purepkg"]);
  assert.equal(result.files, 6);
  assert.equal(fs.existsSync(path.join(site, "purepkg")), false, "zipped package removed from disk");
  assert.ok(fs.existsSync(path.join(site, "nativepkg")), "native package stays unpacked");
  assert.ok(fs.existsSync(path.join(site, "datapkg")), "data package stays unpacked");
  assert.ok(fs.existsSync(path.join(site, "loose.py")), "loose modules stay unpacked");
  const listing = spawnSync(sevenZip.path7za, ["l", path.join(root, "python", "lib.zip")], { encoding: "utf8" });
  assert.equal(listing.status, 0, listing.stderr);
  assert.match(listing.stdout, /purepkg\/mod\.py|purepkg\\mod\.py/);
});

test("the template postgresql.conf stops fighting the start-time overrides (item 482)", async () => {
  const { pathToFileURL } = require("node:url");
  const prepare = await import(pathToFileURL(path.join(__dirname, "../scripts/prepare-runtime.mjs")).href);
  const cleaned = prepare.sanitizeTemplatePostgresqlConf(
    [
      "max_connections = 100\t\t# (change requires restart)",
      "#port = 5432",
      "listen_addresses = 'localhost'",
      "shared_buffers = 128MB",
      "",
    ].join("\n"),
  );
  assert.ok(!/^max_connections\s*=/m.test(cleaned), "max_connections line commented out");
  assert.ok(!/^listen_addresses\s*=/m.test(cleaned), "listen_addresses line commented out");
  assert.match(cleaned, /^#port = 5432$/m, "already-commented lines untouched");
  assert.match(cleaned, /^shared_buffers = 128MB$/m, "unrelated settings untouched");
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

// A new runtime over the given ports, with paths that never start anything: checkPorts only reads ports.
function portCheckRuntime(ports, root) {
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  return new MonolithRuntime({
    home,
    ports,
    secrets: { postgresPassword: "e".repeat(48), agentKeyEncryptionKey: "f".repeat(43) },
    paths: { python: "x", appSrc: root, postgresBin: root, mailpit: "x", webServer: "x", webDir: root },
  });
}

test("a held web, API or mail port refuses start by name, and the refusal says another profile or program may hold it", async () => {
  const net = require("node:net");
  const ports = portsFrom(await freePorts(5));
  const root = tempDir("mtos-port-named-");
  const runtime = portCheckRuntime(ports, root);
  const held = [
    ["the web app", ports.web],
    ["the API", ports.api],
    ["the mail inbox", ports.mailSmtp],
    ["the mail inbox page", ports.mailHttp],
  ];
  try {
    for (const [label, port] of held) {
      const server = net.createServer();
      await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
      try {
        await assert.rejects(
          runtime.checkPorts(),
          error =>
            error instanceof RuntimeFailure &&
            error.message.includes(`(${label})`) &&
            /another MyTutorOS profile or another program/.test(error.message),
          `${label} is named when its port is held`,
        );
      } finally {
        await new Promise(resolve => server.close(resolve));
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a port this home's own warm stack already holds is adopted, not refused", async () => {
  const net = require("node:net");
  const ports = portsFrom(await freePorts(5));
  const root = tempDir("mtos-port-adopt-");
  const server = net.createServer();
  await new Promise(resolve => server.listen(ports.web, "127.0.0.1", resolve));
  try {
    const runtime = portCheckRuntime(ports, root);
    runtime.adoptedPorts.add(ports.web);
    await runtime.checkPorts();
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the runtime derives its web/API/mail URLs and ready checks from its own ports", () => {
  const root = tempDir("mtos-own-ports-");
  try {
    const ports = portsFrom([51110, 51111, 51112, 51113, 51114]);
    const runtime = new MonolithRuntime({
      home: path.join(root, "home"),
      ports,
      secrets: { postgresPassword: "e".repeat(48), agentKeyEncryptionKey: "f".repeat(43) },
      paths: { python: "x", appSrc: root, postgresBin: root, mailpit: "x", webServer: "x", webDir: root },
    });
    assert.equal(runtime.webUrl, "http://127.0.0.1:51110", "the web URL names this home's web port, not the fixed one");
    assert.equal(runtime.apiUrl, "http://127.0.0.1:51111", "the API URL names this home's API port");
    assert.equal(runtime.mailUrl, "http://127.0.0.1:51113");
    assert.equal(runtime.ready.web, "http://127.0.0.1:51110/signin");
    assert.equal(runtime.ready.api, "http://127.0.0.1:51111/api/v1/agent/status");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("waitFor returns true once a check passes and false when the deadline ends", async () => {
  let calls = 0;
  assert.equal(await waitFor(() => ++calls >= 2, { timeoutMs: 3000, intervalMs: 10 }), true);
  assert.equal(await waitFor(() => false, { timeoutMs: 50, intervalMs: 10 }), false);
});

test("Python children resolve runtime data from the desktop home, not the replaceable app-src", () => {
  const root = tempDir("mtos-python-env-");
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const runtime = new MonolithRuntime({
    home,
    secrets: { postgresPassword: "c".repeat(48), agentKeyEncryptionKey: "d".repeat(43) },
    paths: { python: "python.exe", appSrc: path.join(root, "app-src"), postgresBin: root, mailpit: "x", webServer: "x", webDir: root },
  });
  runtime.env = config.platformEnv(runtime.home, runtime.secrets);
  const env = runtime.pythonEnvironment();
  assert.equal(env.MYTUTOROS_HOME, runtime.home, "runtime data is owned by the home, not the staged source");
  assert.equal(env.PYTHONPATH, runtime.paths.appSrc, "the staged source is only the import path");
  assert.equal(env.PYTHONNOUSERSITE, "1");
});

/**
 * A fake pg_ctl: status starts "not running", a start appends the supplied log and reports
 * pg_ctl's timeout (1), and stop returns `stopCode`. Every other command is the database helper,
 * answered by `helper` (one print and an exit code) or, when none is given, exiting 0.
 */
function recoveryRuntime({ log = "", stopCode = 0, helper, dbTuning = {} } = {}) {
  const root = tempDir("mtos-recovery-");
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "logs"), { recursive: true });
  const postgresLog = path.join(home, "logs", "postgres.log");
  fs.writeFileSync(postgresLog, "2026-01-01 00:00:00 +00 LOG: database system is ready to accept connections\n");
  const calls = [];
  let running = false;
  const runner = async (file, args, options = {}) => {
    calls.push(args.join(" "));
    if (!/pg_ctl/.test(file)) {
      const outcome = helper ? helper() : { code: 0 };
      if (outcome.line) options.onLine?.(outcome.line);
      return { code: outcome.code };
    }
    if (args.includes("status")) return { code: running ? 0 : 3 };
    if (args.includes("start")) {
      running = true;
      fs.appendFileSync(postgresLog, log);
      return { code: 1 };
    }
    if (args.includes("stop")) {
      if (stopCode === 0) running = false;
      return { code: stopCode };
    }
    return { code: 0 };
  };
  const runtime = new MonolithRuntime({
    home,
    secrets: { postgresPassword: "c".repeat(48), agentKeyEncryptionKey: "d".repeat(43) },
    paths: { python: "python.exe", appSrc: root, postgresBin: path.join(root, "pg"), mailpit: "x", webServer: "x", webDir: root },
    ports: portsFrom([1, 2, 3, 4, 5]),
    runner,
    sleep: async () => {},
    dbTuning,
  });
  return { runtime, calls, postgresLog };
}

test("a pg_ctl wait that ends during crash recovery is reported as recovery, not failure", async () => {
  const { runtime, calls } = recoveryRuntime({
    log: [
      "2026-01-01 00:00:01 +00 LOG: database system was interrupted; last known up at 2026-01-01 00:00:00",
      "2026-01-01 00:00:01 +00 FATAL: the database system is starting up",
      "2026-01-01 00:00:12 +00 LOG: database system was not properly shut down; automatic recovery in progress",
      "2026-01-01 00:00:22 +00 LOG: syncing data directory (fsync), elapsed time: 10.04 s",
    ].join("\n") + "\n",
  });
  await assert.rejects(
    runtime.startServer(),
    error => error instanceof PostgresRecovering && error.recovering === true && /still recovering/i.test(error.message),
  );
  assert.ok(!calls.some(call => call.includes("stop")), "recovery is not reaped while the user decides");
});

test("a postmaster that died with a real fatal error is a failure, not recovery", async () => {
  const { runtime } = recoveryRuntime({
    log: '2026-01-01 00:00:01 +00 FATAL: could not open file "global/pg_control": No such file or directory\n',
  });
  await assert.rejects(
    runtime.startServer(),
    error => error instanceof RuntimeFailure && !error.recovering && /did not start/i.test(error.message),
  );
});

test("giving up reaps a postmaster that pg_ctl cannot stop cleanly", async () => {
  const { runtime, calls } = recoveryRuntime({ stopCode: 1 });
  runtime.postgresStarted = true;
  runtime.postgresStartAttempted = true;
  await runtime.down();
  assert.ok(calls.some(call => call.includes("-m fast")), "the normal stop is attempted first");
  assert.ok(calls.some(call => call.includes("-m immediate")), "a server that will not stop fast is stopped immediately");
  assert.equal(runtime.postgresStartAttempted, false);
  assert.equal(runtime.postgresStarted, false);
});

test("a start that never became ready is stopped immediately, not with a slow fast stop", async () => {
  const { runtime, calls } = recoveryRuntime({ stopCode: 1 });
  runtime.postgresStartAttempted = true; // the recovering postmaster was never declared started
  await runtime.down();
  assert.ok(!calls.some(call => call.includes("-m fast")), "a recovering server ignores a fast stop");
  assert.ok(calls.some(call => call.includes("-m immediate")), "it is stopped immediately instead");
  assert.equal(runtime.postgresStartAttempted, false);
});

test("waiting for recovery stops the other children but leaves the database running", async () => {
  const { runtime, calls } = recoveryRuntime();
  const child = { pid: 1, exitCode: 0, signalCode: null };
  runtime.children.set("mail", child);
  runtime.postgresStartAttempted = true;
  await runtime.stopChildren();
  assert.equal(runtime.children.size, 0, "the mail inbox and other children are stopped");
  assert.ok(!calls.some(call => call.includes("stop")), "the recovering database keeps working");
  assert.equal(runtime.postgresStartAttempted, true, "the app still owns the database for the next attempt");
});

test("the support knob sets the wait but never below one second", async () => {
  const previous = process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS;
  // The new segment says "ready", so startServer returns normally and the recorded -t can be read.
  const readyLog = "2026-01-01 00:00:02 +00 LOG: database system is ready to accept connections\n";
  try {
    const { runtime, calls } = recoveryRuntime({ log: readyLog });
    process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS = "120000";
    await runtime.startServer();
    assert.ok(calls.some(call => call.includes("-t 120")), "a larger wait is honoured");

    const short = recoveryRuntime({ log: readyLog });
    process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS = "500";
    await short.runtime.startServer();
    assert.ok(short.calls.some(call => call.includes("-t 600")), "a typo cannot shorten the wait below one second");
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS;
    else process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS = previous;
  }
});

test("a stale ready line from an earlier run is not this start's success", async () => {
  // The base log already says "ready" from a previous run; this start wrote nothing yet. That must
  // not be read as a successful start (the postmaster is alive but has not become ready).
  const { runtime } = recoveryRuntime();
  await assert.rejects(
    runtime.startServer(),
    error => error instanceof PostgresRecovering && error.recovering === true,
  );
});

test("a live postmaster that is not ready is reported as still starting, never as failure", async () => {
  const { runtime, postgresLog } = recoveryRuntime();
  // No log line at all: the postmaster is alive but has not written "ready" yet, and there is no
  // crash-recovery marker to point at. It still must not be called a failure.
  fs.writeFileSync(postgresLog, "");
  await assert.rejects(
    runtime.startServer(),
    error => error instanceof PostgresRecovering && error.recovering === true,
  );
});

test("a recovery round that is still replaying stays recovery on the next round", async () => {
  // Round one: pg_ctl's wait ends during crash recovery, so the markers land in the log after the
  // round's start point, and every database attempt is refused meanwhile. Round two finds the same
  // postmaster alive (pg_ctl status is 0) and appends nothing new: the start point from round one
  // must stay, or the markers fall outside the tail and the fatal dialog comes back.
  const { runtime, calls } = recoveryRuntime({
    log: [
      "2026-01-01 00:00:01 +00 LOG: database system was interrupted; last known up at 2026-01-01 00:00:00",
      "2026-01-01 00:00:12 +00 LOG: database system was not properly shut down; automatic recovery in progress",
      "2026-01-01 00:00:22 +00 LOG: syncing data directory (fsync), elapsed time: 10.04 s",
    ].join("\n") + "\n",
    helper: () => ({ code: 75, line: "retryable: socket busy (WSAEWOULDBLOCK)" }),
    dbTuning: { attemptsPerRound: 3, freshRounds: 0 },
  });
  await assert.rejects(
    runtime.ensureDatabase(),
    error => error instanceof PostgresRecovering && error.recovering === true,
  );
  assert.equal(
    calls.filter(call => call.split(" ").includes("start")).length,
    1,
    "the later round finds the postmaster alive instead of starting it again",
  );
});

test("the log tail starts at a byte offset even when the log holds non-ASCII text", () => {
  const { runtime, postgresLog } = recoveryRuntime();
  // The offset comes from statSync().size, in bytes, so it must be applied to the bytes. Slicing
  // the decoded string counts UTF-16 units instead: with Japanese above the offset the two differ,
  // and a start that has written nothing yet reads the whole log, including an earlier "ready".
  fs.writeFileSync(postgresLog, "2026-01-01 00:00:00 +00 LOG: データベースを復旧しています\n");
  const offset = runtime.postgresLogOffset();
  assert.equal(runtime.postgresLogTail(offset), "", "nothing has been written since the offset yet");
  const added = "2026-01-01 00:00:01 +00 LOG: database system is ready to accept connections\n";
  fs.appendFileSync(postgresLog, added);
  assert.equal(runtime.postgresLogTail(offset), added);
});
