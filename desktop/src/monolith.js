/**
 * The monolith on this machine: PostgreSQL, the product's migrations, the local mail inbox, the
 * API, the worker and the production web app, each on the desktop's own ports.
 *
 * Order matters. The database must answer and be migrated before the API starts, and the API must
 * answer before the worker (which shares its database and agent state) starts. The web app comes
 * last, so the splash stays up until the whole stack can serve a learner. Stopping runs in the
 * reverse order; PostgreSQL is stopped with pg_ctl so its data directory is closed cleanly.
 */

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const config = require("./config");
const dbinit = require("./dbinit");

const { PORTS, DATABASE, READY, API_URL, WEB_URL, cleanBaseEnv, platformEnv, pythonEnv } = config;

class RuntimeFailure extends Error {}

// Enough for the API, the worker, migrations and a few spare slots; the PostgreSQL default is 100.
const MAX_CONNECTIONS = 50;

function portOpen(port, host = "127.0.0.1", timeoutMs = 600) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host });
    const done = value => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function waitFor(check, { timeoutMs, intervalMs = 1000 }) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return Promise.resolve();
  }
  return new Promise(resolve => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    timer.unref?.();
  });
}

/** Run a short command to completion. Output is passed line by line to `onLine` and to `logStream`. */
function runCommand(file, args, { cwd, env, timeoutMs = 120000, onLine = () => {}, logStream = null } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ code: -1, error: error.message });
      return;
    }
    const timer = setTimeout(() => {
      killTree(child);
    }, timeoutMs);
    const emit = chunk => {
      const text = chunk.toString();
      if (logStream) logStream.write(text);
      for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line);
    };
    child.stdout.on("data", emit);
    child.stderr.on("data", emit);
    child.on("error", error => {
      clearTimeout(timer);
      resolve({ code: -1, error: error.message });
    });
    // `exit`, not `close`: pg_ctl hands its pipes to the server it starts, and `close` would wait for
    // the server to stop. The exit code is what matters here.
    child.on("exit", code => {
      clearTimeout(timer);
      resolve({ code });
    });
  });
}

class MonolithRuntime {
  /**
   * @param {object} options
   * @param {string} options.home      the desktop data home (absolute)
   * @param {object} options.secrets   { postgresPassword, agentKeyEncryptionKey }
   * @param {object} options.paths     from runtimes.resolveRuntime()
   * @param {function} [options.onLine] receives one short status line at a time (never secrets)
   */
  constructor({ home, secrets, paths, ports = PORTS, onLine = () => {}, fetchImpl = globalThis.fetch, timeoutMs = 300000, runner = runCommand, sleep, dbTuning = {} }) {
    this.home = path.resolve(home);
    this.secrets = secrets;
    this.paths = paths;
    // The desktop's own ports unless a test passes free ones, so a running app cannot break the tests.
    this.ports = ports;
    this.onLine = onLine;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    // Test seams: the command runner and the pause between database attempts.
    this.runner = runner;
    this.sleep = sleep;
    this.dbTuning = dbTuning;
    this.children = new Map();
    this.exited = new Set();
    this.postgresStarted = false;
    this.running = false;
    this.env = null;
  }

  logPath(name) {
    return path.join(this.home, "logs", `${name}.log`);
  }

  logStream(name) {
    return fs.createWriteStream(this.logPath(name), { flags: "a" });
  }

  pgctl(args, options = {}) {
    const pgdata = path.join(this.home, "pgdata");
    return this.runner(path.join(this.paths.postgresBin, "pg_ctl.exe"), ["-D", pgdata, ...args], {
      env: cleanBaseEnv(),
      ...options,
    });
  }

  async up() {
    if (this.running) return { webUrl: WEB_URL };
    this.env = platformEnv(this.home, this.secrets);
    try {
      await this.checkPorts();
      await this.startPostgres();
      // The mail inbox and the web build start while the database work happens: neither depends on
      // the other, and the web server only calls the API when a request arrives.
      const mailReady = this.startMailpit();
      await this.migrate();
      this.startChild("api", this.paths.python, [
        "-m",
        "uvicorn",
        "mtos_desktop.api:create_app",
        "--factory",
        "--host",
        "127.0.0.1",
        "--port",
        String(this.ports.api),
        "--workers",
        "1",
        "--no-access-log",
      ], { cwd: this.paths.appSrc, env: this.pythonEnvironment() });
      this.startChild("web", process.execPath, [this.paths.webServer], {
        cwd: this.paths.webDir,
        env: {
          ...cleanBaseEnv(),
          ELECTRON_RUN_AS_NODE: "1",
          NODE_ENV: "production",
          NEXT_TELEMETRY_DISABLED: "1",
          HOSTNAME: "127.0.0.1",
          PORT: String(this.ports.web),
          MYTUTOROS_API_BASE_URL: API_URL,
          MYTUTOROS_AUTH_ENABLED: "false",
          MYTUTOROS_PRODUCT_ONLY: "1",
        },
      });
      await Promise.all([this.waitReady("api", READY.api, { acceptBelow: 500 }), mailReady]);
      this.startChild("worker", this.paths.python, ["-m", "mtos_desktop.worker"], {
        cwd: this.paths.appSrc,
        env: this.pythonEnvironment(),
      });
      await this.waitReady("web", READY.web, { acceptBelow: 500 });
      this.running = true;
      this.onLine(`MyTutorOS is running at ${WEB_URL}`);
      return { webUrl: WEB_URL };
    } catch (error) {
      await this.down();
      throw error;
    }
  }

  pythonEnvironment(extra = {}) {
    return pythonEnv({ ...this.env, PYTHONPATH: this.paths.appSrc, ...extra });
  }

  async checkPorts() {
    const checks = [
      ["the web app", this.ports.web],
      ["the API", this.ports.api],
      ["the mail inbox", this.ports.mailSmtp],
      ["the mail inbox page", this.ports.mailHttp],
    ];
    for (const [label, port] of checks) {
      if (await portOpen(port)) {
        throw new RuntimeFailure(
          `Port ${port} (${label}) is already in use by another program. Close it and start MyTutorOS again.`,
        );
      }
    }
  }

  async startPostgres() {
    const pgdata = path.join(this.home, "pgdata");
    if (!fs.existsSync(path.join(pgdata, "PG_VERSION"))) await this.initCluster(pgdata);
    await this.startServer();
    this.postgresStarted = true;
    await this.ensureDatabase();
  }

  /** Start PostgreSQL unless it already answers pg_ctl status. */
  async startServer() {
    const status = await this.pgctl(["status"]);
    if (status.code === 0) return;
    if (await portOpen(this.ports.postgres)) {
      throw new RuntimeFailure(`Port ${this.ports.postgres} (PostgreSQL) is in use by another program.`);
    }
    this.onLine("starting PostgreSQL");
    // pg_ctl writes the server log itself (-l). No Node stream may hold that file: on Windows a second
    // writer makes the server refuse to start. max_connections is capped: the API, the worker and the
    // migrations need a few dozen at most, and every slot costs memory on a small PC.
    const options = `-p ${this.ports.postgres} -c listen_addresses=127.0.0.1 -c max_connections=${MAX_CONNECTIONS}`;
    const started = await this.pgctl(["-l", this.logPath("postgres"), "-o", options, "-w", "-t", "90", "start"], {
      timeoutMs: 150000,
    });
    if (started.code !== 0) throw new RuntimeFailure("PostgreSQL did not start. See logs/postgres.log.");
  }

  /** First start only: create the cluster with the generated password, then delete the password file. */
  async initCluster(pgdata) {
    fs.mkdirSync(pgdata, { recursive: true });
    const pwfile = path.join(this.home, "secrets", "initdb-password.tmp");
    fs.writeFileSync(pwfile, `${this.secrets.postgresPassword}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      this.onLine("creating the local database cluster");
      const stream = this.logStream("postgres-init");
      const result = await runCommand(
        path.join(this.paths.postgresBin, "initdb.exe"),
        ["-D", pgdata, "-U", DATABASE.user, "--pwfile", pwfile, "--auth=scram-sha-256", "-E", "UTF8", "--locale=C"],
        { env: cleanBaseEnv(), timeoutMs: 300000, logStream: stream },
      );
      stream.end();
      if (result.code !== 0) throw new RuntimeFailure("The database cluster could not be created. See logs/postgres-init.log.");
    } finally {
      fs.rmSync(pwfile, { force: true });
    }
  }

  async ensureDatabase() {
    // Connect to the server's own `postgres` database with the desktop login, then create only
    // mytutoros_desktop if it is missing. The URL reaches the helper through its environment.
    // One helper at a time; a busy PC (WSAEWOULDBLOCK, a backend that cannot fork) is retried, and
    // PostgreSQL is left running between attempts. See dbinit.js.
    const adminUrl = `postgresql://${DATABASE.user}:${this.secrets.postgresPassword}@127.0.0.1:${this.ports.postgres}/postgres`;
    const stream = this.logStream("database");
    const log = line => stream.write(`[${new Date().toISOString()}] ${line}
`);
    const attempt = async () => {
      let lastLine = "";
      const result = await this.runner(this.paths.python, ["-m", "mtos_desktop.database"], {
        cwd: this.paths.appSrc,
        env: this.pythonEnvironment({ MTOS_ADMIN_DATABASE_URL: adminUrl }),
        timeoutMs: 60000,
        logStream: stream,
        onLine: line => {
          lastLine = line;
        },
      });
      if (result.code === 0) return { ok: true, reason: "database ready" };
      // 75 is the helper's "try again"; no exit code (killed on timeout, could not spawn) is a busy machine too.
      const retryable =
        result.code === dbinit.RETRYABLE_EXIT || result.code == null || result.code === -1 || dbinit.isRetryableMessage(lastLine);
      return { ok: false, retryable, reason: lastLine || `the helper stopped (exit ${result.code})` };
    };
    this.onLine("preparing the local database");
    const outcome = await dbinit.createWithRetry({
      attempt,
      ensureServer: () => this.startServer(),
      log,
      sleep: this.sleep,
      ...this.dbTuning,
    });
    await new Promise(resolve => stream.end(resolve)); // flushed before anyone reads the log
    if (!outcome.ok) throw new RuntimeFailure(dbinit.plainFailureMessage(this.logPath("database")));
  }

  /** The Alembic head the staged migrations ship, or "" when this build did not record one. */
  bundledMigrationHead() {
    try {
      const file = path.join(this.paths.root, "manifest.json");
      if (!fs.existsSync(file)) return "";
      const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
      return String(manifest.migration_head || "").trim();
    } catch {
      return "";
    }
  }

  /** True when alembic_version already holds the shipped head, i.e. the schema needs no work. */
  async schemaIsAt(head) {
    const url = String(this.env.PLATFORM_DATABASE_URL || "").replace("postgresql+psycopg://", "postgresql://");
    if (!url) return false;
    let revision = "";
    const result = await runCommand(this.paths.python, ["-m", "mtos_desktop.schema_revision"], {
      cwd: this.paths.appSrc,
      env: this.pythonEnvironment({ MTOS_SCHEMA_CHECK_URL: url }),
      timeoutMs: 30000,
      onLine: line => {
        revision += line.trim();
      },
    });
    return result.code === 0 && revision === head;
  }

  async migrate() {
    // Alembic runs a full environment setup even when there is nothing to apply. On every start but
    // the first, the database already holds the shipped revision, so this saves the whole step.
    const head = this.bundledMigrationHead();
    if (head && (await this.schemaIsAt(head))) {
      this.onLine("database schema is current; migrations skipped");
      return;
    }
    this.onLine("applying database migrations");
    const stream = this.logStream("migrate");
    const result = await runCommand(this.paths.python, ["-m", "alembic", "-c", "alembic.ini", "upgrade", "head"], {
      cwd: this.paths.appSrc,
      env: this.pythonEnvironment(),
      timeoutMs: 600000,
      logStream: stream,
    });
    stream.end();
    if (result.code !== 0) throw new RuntimeFailure("Database migrations failed. See logs/migrate.log.");
  }

  async startMailpit() {
    const stream = this.logStream("mailpit");
    // Loopback only; SMTP authentication stays off (mailpit's default), so only this app can post.
    const child = spawn(this.paths.mailpit, [
      "--smtp",
      `127.0.0.1:${this.ports.mailSmtp}`,
      "--listen",
      `127.0.0.1:${this.ports.mailHttp}`,
      "--database",
      path.join(this.home, "state", "mailpit.db"),
      "--max",
      "200",
    ], {
      cwd: path.join(this.home, "state"),
      env: cleanBaseEnv(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.pipe(stream, { end: false });
    child.stderr.pipe(stream, { end: false });
    child.once("exit", code => {
      this.exited.add("mailpit");
      this.onLine(`mail inbox stopped (code ${code})`);
    });
    this.children.set("mailpit", child);
    const up = await waitFor(() => portOpen(this.ports.mailHttp), { timeoutMs: 30000 });
    if (!up) throw new RuntimeFailure("The local mail inbox did not start. See logs/mailpit.log.");
  }

  startChild(name, command, args, { cwd, env }) {
    const stream = this.logStream(name);
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(stream, { end: false });
    child.stderr.pipe(stream, { end: false });
    child.once("exit", code => {
      this.exited.add(name);
      this.onLine(`${name} stopped (code ${code})`);
    });
    child.once("error", error => {
      this.exited.add(name);
      this.onLine(`${name} could not start: ${error.message}`);
    });
    this.children.set(name, child);
    this.onLine(`${name} started`);
    return child;
  }

  async waitReady(name, url, { acceptBelow }) {
    const end = Date.now() + this.timeoutMs;
    while (Date.now() < end && !this.exited.has(name)) {
      try {
        const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(3000) });
        if (response.status < acceptBelow) {
          this.onLine(`${name} is ready`);
          return;
        }
      } catch {
        // Not answering yet; try again below.
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const reason = this.exited.has(name) ? "stopped" : "did not answer in time";
    throw new RuntimeFailure(`The ${name} ${reason}. See logs/${name}.log.`);
  }


  /** Stop the children first, then PostgreSQL. Safe to call more than once. */
  async down() {
    this.running = false;
    const children = [...this.children.values()];
    this.children.clear();
    await Promise.all(children.map(child => killTree(child)));
    if (this.postgresStarted) {
      this.onLine("stopping PostgreSQL");
      await this.pgctl(["-m", "fast", "-w", "-t", "60", "stop"], { timeoutMs: 90000 });
      this.postgresStarted = false;
    }
  }
}

module.exports = { MonolithRuntime, RuntimeFailure, killTree, portOpen, runCommand, waitFor };
