/**
 * The monolith on this machine: PostgreSQL, the product's migrations, the local mail inbox, the
 * API, the worker and the production web app, each on the desktop's own ports.
 *
 * Dependency order inside the stack still matters: PostgreSQL must be migrated before the API
 * starts, and the API before the worker. What changed for startup speed is that the web server and
 * the mail inbox start immediately and in parallel with that chain, and the window loads the
 * product as soon as the web server answers. The web server does not read the database, so the
 * learner sees the shell while PostgreSQL is still coming up.
 *
 * A later launch adopts a stack the previous launch left running (see warmstack.js): each service
 * is health-checked instead of restarted, which is where the seconds go. Services write their logs
 * to files and are detached, so they survive the window closing without a broken pipe.
 *
 * Stopping runs in reverse order; PostgreSQL is stopped with pg_ctl so its data directory is
 * closed cleanly.
 */

const fs = require("node:fs");
const fsp = fs.promises;
const net = require("node:net");
const path = require("node:path");
const { execFile, spawn, spawnSync } = require("node:child_process");

const config = require("./config");
const dbinit = require("./dbinit");
const warmstack = require("./warmstack");

const { PORTS, DATABASE, cleanBaseEnv, platformEnv, pythonEnv } = config;

class RuntimeFailure extends Error {}

/**
 * PostgreSQL is alive and replaying its crash recovery, not broken. The desktop asks the user
 * whether to keep waiting instead of showing the fatal "could not start" dialog.
 */
class PostgresRecovering extends RuntimeFailure {
  constructor(message) {
    super(message);
    this.recovering = true;
  }
}

// Crash recovery is dominated by fsync of the whole data directory, so its length follows the size
// of that directory and the speed of the disk: there is no small upper bound. Measured on this
// machine's D: HDD: a 66.5 MB cluster holding 200 courses took 79.8 s of recovery by itself and
// 157 s from "starting PostgreSQL" to "preparing the local database" (176.5 s launch to running);
// 116.1 s was observed on a nearly empty cluster under heavier disk sync, and a 21,600-file data
// directory took 320 s. 600 s is three times the worst content-filled start, and past it the app
// says the database is still recovering and offers to keep waiting instead of calling it a
// failure. Because recovery grows with the data, the timeout gates a question, not a verdict.
const POSTGRES_START_TIMEOUT_MS = 600000;
const POSTGRES_START_GRACE_MS = 60000;

/**
 * The wait for pg_ctl. An owner with an unusually large data folder can raise it with
 * MYTUTOROS_POSTGRES_START_TIMEOUT_MS; a value below one second is ignored so a typo cannot make
 * every start ask about recovery.
 */
function postgresStartTimeoutMs() {
  const configured = Number.parseInt(process.env.MYTUTOROS_POSTGRES_START_TIMEOUT_MS || "", 10);
  return Number.isFinite(configured) && configured >= 1000 ? configured : POSTGRES_START_TIMEOUT_MS;
}

function recoveryMessage() {
  return (
    "PostgreSQL is still recovering from an unclean shutdown. It has not failed: it is replaying " +
    "its recovery log and syncing its data directory, which can take several minutes on a slow disk."
  );
}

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

/** Stop a process by id, for services adopted from a previous launch (there is no ChildProcess). */
async function killPid(pid, expected = []) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  // A pid from the state file could have been reused. Only stop it when the image name is one of
  // this service's executables; otherwise leave an unrelated process alone. The lookup is async:
  // no process spawn may block the window or the stage timers.
  if (expected.length > 0) {
    const name = await processImageName(value);
    if (!name || !expected.includes(name)) return false;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(value), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return true;
  }
  try {
    process.kill(value, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

/** The executable name for a process id, lower case, or "" when it cannot be read. */
function processImageName(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return Promise.resolve("");
  if (process.platform !== "win32") {
    try {
      return Promise.resolve(fs.readlinkSync(`/proc/${value}/exe`).split("/").pop().toLowerCase());
    } catch {
      return Promise.resolve("");
    }
  }
  return new Promise(resolve => {
    execFile(
      "tasklist",
      ["/FI", `PID eq ${value}`, "/FO", "CSV", "/NH"],
      { encoding: "utf8", windowsHide: true, timeout: 3000 },
      (error, stdout) => {
        if (error) {
          resolve("");
          return;
        }
        const match = /^"([^"]+)"/m.exec(String(stdout || ""));
        resolve(match ? match[1].toLowerCase() : "");
      },
    );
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
  constructor({ home, secrets, paths, ports = PORTS, onLine = () => {}, fetchImpl = globalThis.fetch, timeoutMs = 300000, runner = runCommand, sleep, dbTuning = {}, version = "" }) {
    this.home = path.resolve(home);
    this.secrets = secrets;
    this.paths = paths;
    // The desktop's own ports unless a test passes free ones, so a running app cannot break the tests.
    // Every URL/ready check derives from this set, so a home with its own ports (item 463) is
    // never pointed at the default profile's fixed addresses.
    this.ports = ports;
    const urls = config.urlsForPorts(ports);
    this.webUrl = urls.webUrl;
    this.apiUrl = urls.apiUrl;
    this.mailUrl = urls.mailUrl;
    this.ready = config.readyForPorts(ports);
    this.onLine = onLine;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    // Test seams: the command runner and the pause between database attempts.
    this.runner = runner;
    this.sleep = sleep;
    this.dbTuning = dbTuning;
    this.children = new Map();
    // Services adopted from a previous launch, by name, with their process ids. They have no
    // ChildProcess handle, so stopping them goes through the pid.
    this.adopted = new Map();
    this.adoptedPorts = new Set();
    this.version = String(version || "");
    this.trace = () => {};
    this.exited = new Set();
    this.postgresStarted = false;
    this.postgresStartAttempted = false;
    // Where the log segment for the current start begins, and whether a start is still recovering.
    this.postgresStartLogOffset = 0;
    this.postgresRecoveryInProgress = false;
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

  /**
   * Bring the stack up.
   *
   * The web server and the mail inbox start first, in parallel with the database chain. `onWebReady`
   * fires as soon as the web server answers, whether it was adopted or just spawned; it is no longer
   * used to open the product early (loading the web app before the API is ready paints a skeleton).
   * `trace` receives one stage name per milestone
   * (web-start, web-ready, db-ready, api-ready, ...).
   */
  async up({ onWebReady = () => {}, trace = () => {} } = {}) {
    if (this.running) {
      onWebReady(this.webUrl);
      return { webUrl: this.webUrl, adopted: this.adopted.size > 0 };
    }
    this.trace = typeof trace === "function" ? trace : () => {};
    this.env = platformEnv(this.home, this.secrets, {
      googleClientId: String(this.paths.manifest?.google_client_id || "").trim(),
      postgresPort: this.ports.postgres,
      ports: this.ports,
    });
    const saved = warmstack.read(this.home);
    // After a reboot the saved pids may belong to unrelated processes; never health-check or kill
    // them. The services are gone anyway.
    const warm = saved && warmstack.sameBoot(saved) ? saved : null;
    if (saved && !warm) {
      this.onLine("the saved warm stack is from an earlier boot; starting fresh");
      warmstack.clear(this.home);
    }
    const sameBuild = warmstack.sameBuild(warm, { version: this.version, runtimeRoot: this.paths.root });
    try {
      await this.adoptWarm(warm, sameBuild);
      await this.checkPorts();
      // Neither the web server nor the inbox reads the database. Start both before PostgreSQL so
      // the window has something real to load while the database chain runs. Their failures are
      // captured (not left as unhandled rejections) so a database failure can stop the start
      // without a second, unrelated error escaping later.
      const web = this.ensureWeb({ onWebReady }).then(
        () => null,
        error => error,
      );
      const mail = this.ensureMail().then(
        () => null,
        error => error,
      );
      await this.ensurePostgres();
      this.trace("db-ready", this.adopted.has("postgres") ? "adopted=1" : "");
      const schemaAlreadyCurrent =
        Boolean(warm) &&
        sameBuild &&
        warm.migrated === true &&
        (!this.bundledMigrationHead() || String(warm.migrationHead || "") === this.bundledMigrationHead());
      if (schemaAlreadyCurrent) {
        // The previous launch migrated this exact runtime against this home and left PostgreSQL
        // running. Re-running Alembic's environment setup would only spend a second proving it.
        this.trace("migrations", "skipped=1 warm=1");
      } else {
        // A cold start creates the database inside startPostgres(); an adopted postmaster still
        // needs the create-if-missing check before migrations.
        if (this.adopted.has("postgres")) await this.ensureDatabase();
        await this.migrate();
        this.trace("migrations", "done=1");
      }
      await this.ensureApi();
      await this.ensureWorker();
      const [webError, mailError] = await Promise.all([web, mail]);
      if (webError) throw webError;
      if (mailError) throw mailError;
      this.running = true;
      this.saveWarmState();
      this.onLine(`MyTutorOS is running at ${this.webUrl}`);
      return { webUrl: this.webUrl, adopted: this.adopted.size > 0 };
    } catch (error) {
      // While it is still recovering, PostgreSQL keeps replaying its recovery for the next attempt,
      // but every other child is stopped so the retry starts from a clean set of ports. A real
      // failure reaps PostgreSQL too, so it cannot outlive the UI.
      if (error.recovering) await this.stopChildren();
      else await this.down();
      throw error;
    }
  }

  /** An HTTP endpoint answered below 500: the service is alive even if the request is unauthorised. */
  async httpReady(url) {
    try {
      const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(3000) });
      return response.status < 500;
    } catch {
      return false;
    }
  }

  /**
   * Take over services a previous launch left running. The web app, API and worker are adopted only
   * when the saved state was written by this same build; an update must never keep serving the old
   * code. A live pid whose endpoint no longer answers is stopped and replaced, never reported ready.
   */
  async adoptWarm(state, sameBuild) {
    if (!state) return;
    const pids = state.pids || {};
    const candidates = [
      ["web", pids.web, () => this.httpReady(this.ready.web), sameBuild, [this.ports.web], ["mytutoros.exe", "electron.exe"]],
      ["api", pids.api, () => this.httpReady(this.ready.api), sameBuild, [this.ports.api], ["python.exe", "pythonw.exe"]],
      ["worker", pids.worker, async () => warmstack.alive(pids.worker), sameBuild, [], ["python.exe", "pythonw.exe"]],
      [
        "mailpit",
        pids.mailpit,
        async () => portOpen(this.ports.mailHttp),
        true,
        [this.ports.mailSmtp, this.ports.mailHttp],
        ["mailpit.exe"],
      ],
    ];
    // Healthy services are adopted on their endpoint plus a boot-checked pid. No process-name
    // lookup runs on this path: a `tasklist` spawn has taken seconds on a loaded machine and would
    // block the window. A stale pid is name-checked before it is stopped, which is not on the
    // startup-critical path.
    const outcomes = await Promise.all(
      candidates.map(async ([name, pid, healthy, mayAdopt, ports, expected]) => {
        if (!warmstack.alive(pid)) return null;
        const ok = mayAdopt && (await healthy());
        return { name, pid, ports, expected, healthy: ok };
      }),
    );
    for (const outcome of outcomes) {
      if (!outcome) continue;
      if (outcome.healthy) {
        this.adopted.set(outcome.name, Number(outcome.pid));
        for (const port of outcome.ports) this.adoptedPorts.add(port);
        this.onLine(`adopted the running ${outcome.name} (pid ${outcome.pid})`);
      } else {
        this.onLine(`stopping a stale ${outcome.name} (pid ${outcome.pid})`);
        await killPid(outcome.pid, outcome.expected);
      }
    }
    // PostgreSQL is data, not app code: adopt it whatever the build, and let migrations decide
    // whether its schema is current. The port and the recorded postmaster pid (boot-checked) are
    // as reliable as `pg_ctl status` and avoid a process spawn on the startup path.
    const postgresPid = Number(pids.postgres);
    if (await portOpen(this.ports.postgres)) {
      if (!this.ownsPostgres()) {
        throw new RuntimeFailure(
          `Port ${this.ports.postgres} (PostgreSQL) is used by a database that is not this home's. Close it and start MyTutorOS again.`,
        );
      }
      this.adopted.set("postgres", postgresPid || this.postgresPid());
      this.adoptedPorts.add(this.ports.postgres);
      this.postgresStarted = true;
      this.postgresStartAttempted = true;
      this.onLine("adopted the running PostgreSQL");
    } else if (!postgresPid) {
      const status = await this.pgctl(["status"]);
      if (status.code === 0) {
        this.adopted.set("postgres", 0);
        this.adoptedPorts.add(this.ports.postgres);
        this.postgresStarted = true;
        this.postgresStartAttempted = true;
        this.onLine("adopted the running PostgreSQL");
      }
    }
  }

  /** Everything a later launch needs to adopt this stack, written once it is fully ready. */
  saveWarmState() {
    try {
      const pids = {};
      for (const [name, child] of this.children) {
        if (name !== "postgres" && child && child.pid) pids[name] = child.pid;
      }
      for (const [name, pid] of this.adopted) {
        if (name !== "postgres" && pid) pids[name] = pid;
      }
      const postgresPid = this.postgresPid();
      if (postgresPid) pids.postgres = postgresPid;
      warmstack.write(this.home, {
        version: this.version,
        runtimeRoot: this.paths.root,
        home: this.home,
        bootTime: warmstack.bootTime(),
        migrationHead: this.bundledMigrationHead(),
        migrated: true,
        ports: { ...this.ports },
        postgresBin: this.paths.postgresBin,
        pids,
      });
    } catch (error) {
      this.onLine(`could not save the warm stack state: ${error.message}`);
    }
  }

  /**
   * Whether the listener on this home's PostgreSQL port is this home's own postmaster: the pid file
   * under this home's pgdata names a live process, and its data directory is this home's. A port
   * answered by anything else (another home, another program) is not this home's database.
   */
  ownsPostgres() {
    try {
      const lines = fs.readFileSync(path.join(this.home, "pgdata", "postmaster.pid"), "utf8").split(/\r?\n/);
      const pid = Number.parseInt(lines[0], 10);
      const dataDir = path.resolve(lines[1] || "");
      return Number.isInteger(pid) && pid > 0 && warmstack.alive(pid) && dataDir === path.resolve(path.join(this.home, "pgdata"));
    } catch {
      return false;
    }
  }

  /** The postmaster's pid from pgdata/postmaster.pid, or 0 when it cannot be read. */
  postgresPid() {
    try {
      const pid = Number.parseInt(fs.readFileSync(path.join(this.home, "pgdata", "postmaster.pid"), "utf8").split(/\r?\n/)[0], 10);
      return Number.isInteger(pid) && pid > 0 ? pid : 0;
    } catch {
      return 0;
    }
  }

  async ensurePostgres() {
    if (this.adopted.has("postgres")) return;
    await this.startPostgres();
  }

  /** Spawn the Next.js standalone server and resolve when it answers. */
  async ensureWeb({ onWebReady }) {
    if (this.adopted.has("web")) {
      this.trace("web-ready", "adopted=1");
      onWebReady(this.webUrl);
      return;
    }
    this.trace("web-start");
    this.startChild("web", process.execPath, [this.paths.webServer], {
      cwd: this.paths.webDir,
      env: {
        ...cleanBaseEnv(),
        ELECTRON_RUN_AS_NODE: "1",
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        HOSTNAME: "127.0.0.1",
        PORT: String(this.ports.web),
        MYTUTOROS_API_BASE_URL: this.apiUrl,
        MYTUTOROS_AUTH_ENABLED: "false",
        MYTUTOROS_PRODUCT_ONLY: "1",
      },
    });
    await this.waitReady("web", this.ready.web, { acceptBelow: 500 });
    this.trace("web-ready");
    onWebReady(this.webUrl);
  }

  async ensureMail() {
    if (this.adopted.has("mailpit")) {
      this.trace("mail-ready", "adopted=1");
      return;
    }
    // Loopback only; SMTP authentication stays off (mailpit's default), so only this app can post.
    this.startChild("mailpit", this.paths.mailpit, [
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
    });
    const up = await waitFor(() => portOpen(this.ports.mailHttp), { timeoutMs: 30000 });
    if (!up) throw new RuntimeFailure("The local mail inbox did not start. See logs/mailpit.log.");
    this.trace("mail-ready");
  }

  async ensureApi() {
    if (this.adopted.has("api")) {
      this.trace("api-ready", "adopted=1");
      return;
    }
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
    await this.waitReady("api", this.ready.api, { acceptBelow: 500 });
    this.trace("api-ready");
  }

  async ensureWorker() {
    if (this.adopted.has("worker")) {
      this.trace("worker-ready", "adopted=1");
      return;
    }
    this.startChild("worker", this.paths.python, ["-m", "mtos_desktop.worker"], {
      cwd: this.paths.appSrc,
      env: this.pythonEnvironment(),
    });
    // The worker has no port; a successfully spawned process is the same check the serial start used.
    this.trace("worker-ready");
  }

  pythonEnvironment(extra = {}) {
    // Pure-Python site-packages ship zipped as lib.zip beside python.exe (item 482):
    // thousands of small files became one, which is what an isolated profile pays
    // to link at first start. Loose runtimes have no lib.zip and keep the old path.
    const zip = this.paths && this.paths.python ? path.join(path.dirname(this.paths.python), "lib.zip") : "";
    const pythonPath = zip && fs.existsSync(zip) ? `${this.paths.appSrc}${path.delimiter}${zip}` : this.paths.appSrc;
    return pythonEnv({ ...this.env, PYTHONPATH: pythonPath, ...extra });
  }

  async checkPorts() {
    const checks = [
      ["the web app", this.ports.web],
      ["the API", this.ports.api],
      ["the mail inbox", this.ports.mailSmtp],
      ["the mail inbox page", this.ports.mailHttp],
    ];
    for (const [label, port] of checks) {
      if (this.adoptedPorts.has(port)) continue;
      if (await portOpen(port)) {
        throw new RuntimeFailure(
          `Port ${port} (${label}) is already in use by another MyTutorOS profile or another program. Close that one and start MyTutorOS again.`,
        );
      }
    }
  }

  async startPostgres() {
    const pgdata = path.join(this.home, "pgdata");
    let seeded = false;
    if (!fs.existsSync(path.join(pgdata, "PG_VERSION"))) {
      seeded = await this.seedClusterFromTemplate(pgdata);
      if (!seeded) await this.initCluster(pgdata);
    }
    await this.startServer();
    this.postgresStarted = true;
    if (seeded) await this.adoptTemplateCluster(pgdata);
    await this.ensureDatabase();
  }

  /**
   * First start with no cluster: copy the build-time template cluster (item 475) instead of
   * running initdb. The template ships loopback trust auth; adoptTemplateCluster sets this
   * home's password and tightens pg_hba right after the first start. Returns false when no
   * template is bundled (loose/dev runtime) or the copy fails, leaving initCluster in charge.
   */
  async seedClusterFromTemplate(pgdata) {
    const root = this.paths && this.paths.root ? path.resolve(this.paths.root) : "";
    const template = root ? path.join(root, "pgdata-template") : "";
    if (!template || !fs.existsSync(path.join(template, "PG_VERSION"))) return false;
    try {
      this.onLine("preparing the local database from the bundled template");
      // Async copy (item 482): cpSync blocked the event loop for the whole copy, and
      // on a slow disk that starved the mail inbox's 30s start wait past its deadline
      // even though mailpit was already listening. The awaited copy yields between
      // files, so concurrent start probes keep their deadlines.
      await fsp.cp(template, pgdata, { recursive: true });
    } catch {
      fs.rmSync(pgdata, { recursive: true, force: true });
      this.onLine("the bundled database template could not be copied; creating a fresh local database instead");
      return false;
    }
    this.trace("db-template");
    return true;
  }

  /**
   * A seeded template cluster starts under loopback trust: set this home's generated password
   * over that trust connection, tighten pg_hba.conf back to scram-sha-256 and reload, all
   * before any pooled connection exists. The trust window holds an empty template schema and
   * lasts until the reload. Any failure discards the copy and falls back to a freshly
   * initdb'd cluster, so adoption can never strand the first start.
   */
  async adoptTemplateCluster(pgdata) {
    try {
      const adminUrl = `postgresql://${DATABASE.user}@127.0.0.1:${this.ports.postgres}/postgres`;
      const result = await this.runner(this.paths.python, ["-m", "mtos_desktop.template_password"], {
        cwd: this.paths.appSrc,
        env: this.pythonEnvironment({
          MTOS_ADOPT_DATABASE_URL: adminUrl,
          MTOS_ADOPT_ROLE: DATABASE.user,
          MTOS_ADOPT_PASSWORD: this.secrets.postgresPassword,
        }),
        timeoutMs: 60000,
      });
      if (result.code !== 0) throw new Error("the password helper failed");
      tightenPgHba(pgdata);
      const reloaded = await this.pgctl(["reload"]);
      if (reloaded.code !== 0) throw new Error("pg_ctl reload failed");
      this.onLine("local database template adopted");
    } catch {
      this.onLine("the bundled database template could not be adopted; creating a fresh local database instead");
      await this.pgctl(["-m", "immediate", "-w", "-t", "15", "stop"], { timeoutMs: 30000 }).catch(() => {});
      this.postgresStarted = false;
      fs.rmSync(pgdata, { recursive: true, force: true });
      await this.initCluster(pgdata);
      await this.startServer();
      this.postgresStarted = true;
    }
  }

  /** Start PostgreSQL unless it already answers pg_ctl status. */
  async startServer() {
    // Only lines written from here on describe this start; an earlier run's "ready" must not count.
    // A recovery round keeps the point it started at: once the postmaster is alive, the next
    // ensureServer() finds nothing new to append, and a fresh point would cut the recovery markers
    // out of the tail for every round after the first.
    if (!this.postgresRecoveryInProgress) this.postgresStartLogOffset = this.postgresLogOffset();
    const status = await this.pgctl(["status"]);
    if (status.code === 0) {
      // A previous attempt, or the user's "keep waiting", left it running; this app owns it now.
      this.postgresStarted = true;
      this.postgresStartAttempted = true;
      return;
    }
    if (await portOpen(this.ports.postgres)) {
      throw new RuntimeFailure(`Port ${this.ports.postgres} (PostgreSQL) is in use by another program.`);
    }
    this.onLine("starting PostgreSQL");
    this.postgresStartAttempted = true;
    // pg_ctl writes the server log itself (-l). No Node stream may hold that file: on Windows a second
    // writer makes the server refuse to start. max_connections is capped: the API, the worker and the
    // migrations need a few dozen at most, and every slot costs memory on a small PC.
    const options = `-p ${this.ports.postgres} -c listen_addresses=127.0.0.1 -c max_connections=${MAX_CONNECTIONS}`;
    const timeoutMs = postgresStartTimeoutMs();
    const started = await this.pgctl(
      ["-l", this.logPath("postgres"), "-o", options, "-w", "-t", String(timeoutMs / 1000), "start"],
      { timeoutMs: timeoutMs + POSTGRES_START_GRACE_MS },
    );
    if (started.code === 0) {
      this.postgresStarted = true;
      this.postgresRecoveryInProgress = false;
      return;
    }
    // pg_ctl's own wait can end while the postmaster is still replaying crash recovery. That is
    // not a failure: while the postmaster is alive, PostgreSQL has not given up, so the app says
    // "still starting/recovering" and lets the user decide. Only a dead postmaster is a failure.
    const after = await this.pgctl(["status"]);
    if (after.code === 0) {
      if (this.postgresLogSaysReady()) {
        this.postgresStarted = true;
        this.postgresRecoveryInProgress = false;
        return;
      }
      // A fatal error after the last recovery start means it will not become ready.
      if (this.postgresLogFailed()) throw new RuntimeFailure("PostgreSQL did not start. See logs/postgres.log.");
      throw this.recoveringError();
    }
    throw new RuntimeFailure("PostgreSQL did not start. See logs/postgres.log.");
  }

  /** The "still recovering" error, and the note that this start's log segment must stay in view. */
  recoveringError() {
    this.postgresRecoveryInProgress = true;
    return new PostgresRecovering(recoveryMessage());
  }

  /** Size of the server log now; lines before it belong to earlier starts. */
  postgresLogOffset() {
    try {
      return fs.statSync(this.logPath("postgres")).size;
    } catch {
      return 0;
    }
  }

  /** The server log written since `from`; old runs stay in the same append-only file. */
  postgresLogTail(from = 0) {
    try {
      // `from` is a byte offset, since it comes from statSync().size, so it must be applied to the
      // bytes. A decoded string counts UTF-16 units instead: once the log holds a non-ASCII line the
      // two differ, and the offset lands in the wrong place or past the end and reads the whole log.
      const log = fs.readFileSync(this.logPath("postgres"));
      const start = from > 0 && from <= log.length ? from : 0;
      return log.subarray(start).toString("utf8").slice(-262144);
    } catch {
      return "";
    }
  }

  /** Where the tail last said "ready", last started recovery, and last reported a real fatal. */
  postgresLogState(from = this.postgresStartLogOffset) {
    const tail = this.postgresLogTail(from || 0);
    const readyAt = tail.lastIndexOf("database system is ready to accept connections");
    const recoveryAt = Math.max(
      tail.lastIndexOf("automatic recovery in progress"),
      tail.lastIndexOf("database system was not properly shut down"),
      tail.lastIndexOf("database system was interrupted"),
      tail.lastIndexOf("database system is in recovery"),
      tail.lastIndexOf("syncing data directory (fsync)"),
    );
    let fatalAt = -1;
    for (const match of tail.matchAll(/(?:FATAL|PANIC):[^\r\n]*/gi)) {
      // The server answers client probes with this while it is still recovering. It is not a fault.
      if (!/database system is starting up/i.test(match[0])) fatalAt = match.index;
    }
    return { tail, readyAt, recoveryAt, fatalAt };
  }

  postgresLogSaysReady() {
    const { readyAt, recoveryAt, fatalAt } = this.postgresLogState();
    return readyAt > recoveryAt && readyAt > fatalAt;
  }

  /** True when the last non-recovery FATAL/PANIC is newer than both "ready" and the last recovery. */
  postgresLogFailed() {
    const { readyAt, recoveryAt, fatalAt } = this.postgresLogState();
    return fatalAt >= 0 && fatalAt > readyAt && fatalAt > recoveryAt;
  }

  /** True only when the last thing the log says is that recovery is under way. */
  postgresLogIsRecovering() {
    const { tail, readyAt, recoveryAt } = this.postgresLogState();
    if (recoveryAt < 0 || recoveryAt <= readyAt) return false;
    // "the database system is starting up" is the server rejecting client probes during recovery;
    // any other FATAL/PANIC after the recovery start means it gave up.
    const after = tail.slice(recoveryAt);
    const fatal = after
      .split(/\r?\n/)
      .filter(line => /(?:FATAL|PANIC):/i.test(line) && !/database system is starting up/i.test(line));
    return fatal.length === 0;
  }

  /** Kill the postmaster by its pid file when pg_ctl's stop commands cannot. */
  killPostmaster() {
    try {
      const pidFile = path.join(this.home, "pgdata", "postmaster.pid");
      const pid = Number.parseInt(fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0], 10);
      if (!Number.isInteger(pid) || pid <= 0) return;
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else {
        process.kill(pid, "SIGKILL");
      }
    } catch {
      // No pid file or no permission: the stop commands already did what they could.
    }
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
    if (!outcome.ok) {
      // A still-recovering server refuses connections with "the database system is starting up".
      // That is not the same as a database that cannot be prepared.
      const status = await this.pgctl(["status"]);
      if (status.code === 0 && (this.postgresLogIsRecovering() || dbinit.isRecoveryMessage(outcome.reason))) {
        throw this.recoveringError();
      }
      throw new RuntimeFailure(dbinit.plainFailureMessage(this.logPath("database")));
    }
  }

  /** The Alembic head the staged migrations ship, or "" when this build did not record one. */
  bundledMigrationHead() {
    return String(this.paths.manifest?.migration_head || "").trim();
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

  /**
   * Spawn one long-running service. Its output goes straight to its log file (not through a pipe
   * owned by this process): when the window closes the app exits, and a child writing into a closed
   * pipe would die of EPIPE instead of staying warm for the next launch. `detached` gives it its own
   * process group, so it also survives an app crash; `unref` lets Electron quit without waiting.
   */
  startChild(name, command, args, { cwd, env }) {
    const logFile = this.logPath(name);
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const descriptor = fs.openSync(logFile, "a");
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        windowsHide: true,
        detached: true,
        stdio: ["ignore", descriptor, descriptor],
      });
    } finally {
      fs.closeSync(descriptor);
    }
    child.unref();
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


  /** Stop every child process this runtime started; safe to call more than once. */
  async stopChildren() {
    this.running = false;
    const children = [...this.children.values()];
    this.children.clear();
    // Adopted services have no ChildProcess handle; PostgreSQL is stopped by down() so crash
    // recovery can keep working.
    const adopted = [...this.adopted.entries()].filter(([name]) => name !== "postgres");
    for (const [name] of adopted) this.adopted.delete(name);
    this.adoptedPorts.clear();
    if (this.adopted.has("postgres")) this.adoptedPorts.add(this.ports.postgres);
    const expected = { web: ["mytutoros.exe", "electron.exe"], api: ["python.exe", "pythonw.exe"], worker: ["python.exe", "pythonw.exe"], mailpit: ["mailpit.exe"] };
    await Promise.all([
      ...children.map(child => killTree(child)),
      ...adopted.map(([name, pid]) => killPid(pid, expected[name] || [])),
    ]);
  }

  /** Stop the children first, then PostgreSQL. Safe to call more than once. */
  async down() {
    await this.stopChildren();
    if (this.postgresStarted || this.postgresStartAttempted) {
      this.onLine("stopping PostgreSQL");
      // A start that never reached ready (crash recovery, a failed startup) ignores a fast stop
      // until recovery finishes, so waiting a minute for it only delays the app's exit.
      let stopped;
      if (this.postgresStarted) {
        stopped = await this.pgctl(["-m", "fast", "-w", "-t", "15", "stop"], { timeoutMs: 30000 });
      } else {
        stopped = { code: 1 };
      }
      if (stopped.code !== 0) {
        // A server that cannot stop cleanly must not outlive the app.
        await this.pgctl(["-m", "immediate", "-w", "-t", "15", "stop"], { timeoutMs: 30000 });
        this.killPostmaster();
      }
      this.postgresStarted = false;
      this.postgresStartAttempted = false;
      this.postgresRecoveryInProgress = false;
    }
    this.adopted.clear();
    this.adoptedPorts.clear();
    warmstack.clear(this.home);
  }

  /**
   * Stop a stack recorded by a previous launch, without a full runtime. Used by
   * `MyTutorOS --stop-services` (the measurement script's cleanup, and the menu's clean stop).
   */
  static async stopFromState({ home, state = warmstack.read(home), onLine = () => {} }) {
    const pgdata = path.join(path.resolve(home), "pgdata");
    const unrecorded = !state && fs.existsSync(path.join(pgdata, "postmaster.pid"));
    if (unrecorded) {
      const pid = Number.parseInt(fs.readFileSync(path.join(pgdata, "postmaster.pid"), "utf8").split(/\r?\n/)[0], 10);
      if (warmstack.alive(pid)) onLine(`PostgreSQL is running (pid ${pid}) but its start is not recorded, so it cannot be stopped here`);
      return false;
    }
    if (!state) return false;
    const pids = state.pids || {};
    const expected = {
      worker: ["python.exe", "pythonw.exe"],
      api: ["python.exe", "pythonw.exe"],
      web: ["mytutoros.exe", "electron.exe"],
      mailpit: ["mailpit.exe"],
    };
    for (const name of ["worker", "api", "web", "mailpit"]) {
      if (warmstack.alive(pids[name])) {
        onLine(`stopping ${name} (pid ${pids[name]})`);
        await killPid(pids[name], expected[name]);
      }
    }
    const postgresBin = String(state.postgresBin || "").trim();
    if (postgresBin && fs.existsSync(pgdata) && warmstack.alive(pids.postgres)) {
      onLine("stopping PostgreSQL");
      spawnSync(path.join(postgresBin, "pg_ctl.exe"), ["-D", pgdata, "-m", "fast", "-w", "-t", "15", "stop"], {
        env: cleanBaseEnv(),
        windowsHide: true,
        stdio: "ignore",
      });
    }
    warmstack.clear(home);
    return true;
  }
}

/** Tighten a seeded template's loopback host lines from trust back to scram-sha-256. */
function tightenPgHba(pgdata) {
  const file = path.join(pgdata, "pg_hba.conf");
  const text = fs.readFileSync(file, "utf8");
  const tightened = text.replace(
    /^(\s*host\s+all\s+all\s+(?:127\.0\.0\.1\/32|::1\/128)\s+)trust(\s*(?:#.*)?)$/gm,
    "$1scram-sha-256$2",
  );
  if (tightened === text) throw new Error("the template pg_hba.conf has no loopback trust line to tighten");
  fs.writeFileSync(file, tightened, "utf8");
}

module.exports = { MonolithRuntime, PostgresRecovering, RuntimeFailure, killPid, killTree, portOpen, runCommand, tightenPgHba, waitFor };
