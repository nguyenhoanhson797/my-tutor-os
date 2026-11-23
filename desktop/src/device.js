/**
 * The native device runtime for the desktop shell: SQLite, no Docker.
 *
 * A device home is one folder the shell owns:
 *
 *   <home>/
 *     home.json                     # kind mytutoros-device-home, schema 1
 *     config/.env                   # API settings (no secrets; keys are files)
 *     secrets/api_jwt_private_key.pem
 *     secrets/agent_jwt_private_key.pem
 *     data/mytutoros.db             # API learner state (SQLite)
 *     objects/                      # course assets (folder store)
 *     agent/config/.env             # Agent device-mode settings
 *     agent/data/agent.db           # Agent domain tables + LangGraph state (SQLite)
 *     logs/ exports/ backups/
 *
 * The API and Agent are ordinary uvicorn processes pointed at the home; the web app is
 * the built Next.js server. This mirrors deploy/local/device.py, which is the same home
 * without the shell. Python and Node runtimes still have to be present (the packaging
 * decision in docs/blueprint/22 is open), so their executables are configurable.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const { waitForReady } = require("./services");
const runtimes = require("./runtimes");
const signinModule = require("./signin");

const SCHEMA = 1;
const KIND = "mytutoros-device-home";
const PROFILE = "device";
const API_PORT = Number(process.env.MYTUTOROS_API_PORT || 8011);
const AGENT_PORT = Number(process.env.MYTUTOROS_AGENT_PORT || 8002);
const WEB_PORT = Number(process.env.MYTUTOROS_WEB_PORT || 3010);
const API_READY = `http://127.0.0.1:${API_PORT}/api/v1/health`;
const AGENT_READY = `http://127.0.0.1:${AGENT_PORT}/agent/health`;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
const WEB_READY = `${WEB_URL}/signin`;

const LAYOUT = [
  "config",
  "secrets",
  "data",
  "objects",
  "agent/config",
  "agent/data",
  "logs",
  "exports",
  "backups",
];

class DeviceError extends Error {}

function defaultHome() {
  const configured = String(process.env.MYTUTOROS_DEVICE_HOME || "").trim();
  return configured || path.join(require("node:os").homedir(), ".mytutoros-device");
}

function hubDir() {
  return path.resolve(__dirname, "..", "..");
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

function manifestPath(home) {
  return path.join(home, "home.json");
}

function readManifest(home) {
  const file = manifestPath(home);
  if (!fs.existsSync(file)) {
    throw new DeviceError(`${home} is not a device home (missing home.json); create it first`);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new DeviceError(`home.json is not valid JSON: ${error.message}`);
  }
  if (!manifest || typeof manifest !== "object" || manifest.kind !== KIND) {
    throw new DeviceError("home.json is not a MyTutorOS device home manifest");
  }
  if (manifest.schema !== SCHEMA) {
    throw new DeviceError(`home schema ${manifest.schema} is not supported (this build reads ${SCHEMA})`);
  }
  return manifest;
}

function writeManifest(home, manifest) {
  fs.writeFileSync(manifestPath(home), `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

function apiEnvPath(home, configDir) {
  return path.join(configDir || path.join(home, "config"), ".env");
}

function agentEnvPath(home, runtimeDir) {
  return path.join(runtimeDir || home, "agent", "config", ".env");
}

function databasePath(home) {
  return path.join(home, "data", "mytutoros.db");
}

function agentDatabasePath(home) {
  return path.join(home, "agent", "data", "agent.db");
}

function generateKeys(home) {
  const api = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const agent = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const secrets = path.join(home, "secrets");
  fs.mkdirSync(secrets, { recursive: true });
  fs.writeFileSync(path.join(secrets, "api_jwt_private_key.pem"), api.privateKey, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.writeFileSync(path.join(secrets, "agent_jwt_private_key.pem"), agent.privateKey, {
    encoding: "utf8",
    mode: 0o600,
  });
  return agent;
}

function envText(entries) {
  return `${entries.map(([name, value]) => `${name}=${value}`).join("\n")}\n`;
}

function apiEnvText(home) {
  return envText([
    ["ENVIRONMENT", "development"],
    ["DEPLOYMENT_ROLE", "selfhost"],
    ["DATA_HOME", "device"],
    ["DEVICE_ROOT", toPosix(home)],
    ["DATABASE_URL", `sqlite:///${toPosix(databasePath(home))}`],
    ["REDIS_URL", "memory://"],
    ["SIGNUP_CHALLENGE", "off"],
    ["AUTO_VERIFY_SIGNUPS", "true"],
    ["JWT_KEY_ID", "device-1"],
    ["PUBLIC_BASE_URL", WEB_URL],
    ["FRONTEND_ORIGINS", JSON.stringify([WEB_URL, `http://127.0.0.1:${API_PORT}`])],
    ["BYOK_CUSTODY", "server"],
    ["BYOK_ENCRYPTION_KEY", crypto.randomBytes(32).toString("hex")],
    ["SIGNING_KEY", crypto.randomBytes(32).toString("base64url")],
    ["ACCESS_TOKEN_MINUTES", "30"],
    ["LOCAL_MODELS_ENABLED", "true"],
    ["AGENT_DAILY_RUNS", "20"],
    ["AGENT_DAILY_TOKENS", "400000"],
    ["AGENT_DAILY_USD", "1.00"],
  ]);
}

function agentEnvText(home) {
  return envText([
    ["ENVIRONMENT", "development"],
    ["DATA_HOME", "device"],
    ["DEVICE_ROOT", toPosix(path.join(home, "agent"))],
    ["DATABASE_URL", `sqlite:///${toPosix(agentDatabasePath(home))}`],
    ["REDIS_URL", "memory://"],
    ["AGENT_JWT_KEY_ID", "agent-1"],
    ["AGENT_JOB_SECRET_KEY", crypto.randomBytes(32).toString("base64url")],
    ["BE_BASE_URL", `http://127.0.0.1:${API_PORT}`],
    ["BE_MCP_URL", `http://127.0.0.1:${API_PORT}/mcp`],
    ["FRONTEND_ORIGINS", JSON.stringify([WEB_URL])],
    ["LLM_API_KEY", "device-unused-builtin-placeholder"],
    ["MCP_ENFORCE_PIN", "false"],
    ["MCP_STARTUP_CHECK", "false"],
    ["LIMITS_FALLBACK_ENABLED", "true"],
  ]);
}

function hasPlaintextSecrets(home) {
  return (
    fs.existsSync(path.join(home, "config", ".env")) &&
    fs.existsSync(path.join(home, "agent", "config", ".env")) &&
    fs.existsSync(path.join(home, "secrets", "api_jwt_private_key.pem")) &&
    fs.existsSync(path.join(home, "secrets", "agent_jwt_private_key.pem"))
  );
}

function initHome(home) {
  const root = path.resolve(home);
  for (const relative of LAYOUT) {
    fs.mkdirSync(path.join(root, relative), { recursive: true });
  }

  let manifest;
  if (fs.existsSync(manifestPath(root))) {
    manifest = readManifest(root);
  } else {
    manifest = {
      schema: SCHEMA,
      kind: KIND,
      profile: PROFILE,
      secrets: "plain",
      created_at: new Date().toISOString(),
    };
    writeManifest(root, manifest);
  }

  if (manifest.secrets !== "passphrase" && !hasPlaintextSecrets(root)) {
    if (
      !fs.existsSync(path.join(root, "secrets", "api_jwt_private_key.pem")) ||
      !fs.existsSync(path.join(root, "secrets", "agent_jwt_private_key.pem"))
    ) {
      generateKeys(root);
    }
    const apiEnv = apiEnvPath(root);
    if (!fs.existsSync(apiEnv)) {
      fs.mkdirSync(path.dirname(apiEnv), { recursive: true });
      fs.writeFileSync(apiEnv, apiEnvText(root), { encoding: "utf8", mode: 0o600 });
    }
    const agentEnv = agentEnvPath(root);
    if (!fs.existsSync(agentEnv)) {
      fs.mkdirSync(path.dirname(agentEnv), { recursive: true });
      fs.writeFileSync(agentEnv, agentEnvText(root), { encoding: "utf8", mode: 0o600 });
    }
  }
  return manifest;
}

function problems(home) {
  const root = path.resolve(home);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return [`${root} does not exist`];
  }
  const found = [];
  let manifest;
  try {
    manifest = readManifest(root);
  } catch (error) {
    found.push(error.message);
    return found;
  }

  if (manifest.secrets === "passphrase") {
    const vaults = [
      path.join(root, "config", ".env.vault"),
      path.join(root, "secrets", "api_jwt_private_key.pem.vault"),
      path.join(root, "secrets", "agent_jwt_private_key.pem.vault"),
      path.join(root, "agent", "config", ".env.vault"),
    ];
    for (const file of vaults) {
      if (!fs.existsSync(file)) found.push(`${path.relative(root, file)} is missing`);
    }
  } else if (!hasPlaintextSecrets(root)) {
    found.push("config/.env, agent/config/.env or a signing key is missing");
  }

  for (const relative of LAYOUT) {
    if (!fs.existsSync(path.join(root, relative))) found.push(`${relative}/ is missing`);
  }
  return found;
}

function parseEnv(text) {
  const values = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index <= 0) continue;
    const name = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[name] = value;
  }
  return values;
}

function readEnvFile(file) {
  if (!fs.existsSync(file)) {
    throw new DeviceError(`${file} is missing; create or unlock the home first`);
  }
  return parseEnv(fs.readFileSync(file, "utf8"));
}

function publicPem(privatePem) {
  return crypto
    .createPublicKey(privatePem)
    .export({ type: "spki", format: "pem" });
}

function marketplacePublicKey(secrets) {
  const configured = String(process.env.MYTUTOROS_MARKETPLACE_PUBLIC_KEY || "").trim();
  if (configured) {
    return fs.existsSync(configured) ? fs.readFileSync(configured, "utf8") : configured;
  }
  const file = path.join(secrets, "marketplace_public_key.pem");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

/**
 * The origin the browser uses for the web app. Google's callback returns to
 * PUBLIC_BASE_URL, and the web app is where the user finishes; an existing home
 * written before this rule still names the API port, so that value is replaced.
 * A real public origin (a tunnel or reverse proxy) is kept as it is.
 */
function publicOrigin(configured) {
  const value = String(configured || "").trim().replace(/\/+$/, "");
  const ownApi = `http://127.0.0.1:${API_PORT}`;
  if (!value || value === ownApi || value === `http://localhost:${API_PORT}`) return WEB_URL;
  return value;
}

function processEnv(home, { configDir, secretsDir, signin } = {}) {
  const root = path.resolve(home);
  const runtime = configDir ? path.dirname(configDir) : root;
  const secrets = secretsDir || path.join(root, "secrets");
  const apiEnv = readEnvFile(apiEnvPath(root, configDir));
  const agentEnv = readEnvFile(agentEnvPath(root, configDir ? runtime : root));

  const apiKeyFile = path.join(secrets, "api_jwt_private_key.pem");
  const agentKeyFile = path.join(secrets, "agent_jwt_private_key.pem");
  for (const file of [apiKeyFile, agentKeyFile]) {
    if (!fs.existsSync(file)) throw new DeviceError(`${file} is missing; create or unlock the home first`);
  }
  const agentPrivate = fs.readFileSync(agentKeyFile, "utf8");
  const marketplaceKey = marketplacePublicKey(secrets);

  const apiPrivate = fs.readFileSync(apiKeyFile, "utf8");
  const api = {
    ...apiEnv,
    ...signinModule.envFor(signin),
    PUBLIC_BASE_URL: publicOrigin(apiEnv.PUBLIC_BASE_URL),
    // Google seals its state in a cookie with this key. Homes created before sign-in
    // settings existed have none, so derive a stable one from the home's own key.
    SIGNING_KEY: apiEnv.SIGNING_KEY || crypto.createHash("sha256").update(apiPrivate).digest("base64url"),
    JWT_PRIVATE_KEY: apiPrivate,
    AGENT_PUBLIC_KEYS: JSON.stringify({ [agentEnv.AGENT_JWT_KEY_ID || "agent-1"]: publicPem(agentPrivate) }),
    ...(marketplaceKey ? { MARKETPLACE_PUBLIC_KEY: marketplaceKey } : {}),
  };
  const agent = {
    ...agentEnv,
    AGENT_JWT_PRIVATE_KEY: agentPrivate,
  };
  return { api, agent };
}

function webEnv() {
  return {
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(WEB_PORT),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_API_BASE: `http://127.0.0.1:${API_PORT}`,
    NEXT_PUBLIC_AGENT_BASE: `http://127.0.0.1:${AGENT_PORT}`,
    NEXT_PUBLIC_AUTH_ENABLED: "true",
    MYTUTOROS_PRODUCT_ONLY: "1",
  };
}

function pythonFor(repo, options = {}) {
  return runtimes.pythonFor(repo, { hub: options.hub || hubDir(), ...options });
}

function webCommand(options = {}) {
  try {
    return runtimes.webCommand({ hub: options.hub || hubDir(), ...options });
  } catch (error) {
    if (error instanceof runtimes.RuntimeError) throw new DeviceError(error.message);
    throw error;
  }
}

function childEnv(base, extra) {
  const env = { ...process.env, ...base, ...extra };
  for (const name of [
    "DATA_HOME",
    "DEVICE_ROOT",
    "DATABASE_URL",
    "REDIS_URL",
    "ENVIRONMENT",
    "BE_BASE_URL",
    "BE_MCP_URL",
    "JWT_KEY_ID",
    "PUBLIC_BASE_URL",
    "FRONTEND_ORIGINS",
    "BYOK_CUSTODY",
    "BYOK_ENCRYPTION_KEY",
    "AGENT_JWT_KEY_ID",
    "AGENT_JOB_SECRET_KEY",
    "MCP_ENFORCE_PIN",
    "MCP_STARTUP_CHECK",
    "AUTO_VERIFY_SIGNUPS",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
    "SMTP_FROM",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "SIGNING_KEY",
  ]) {
    if (base[name] !== undefined) env[name] = base[name];
  }
  return env;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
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

class DeviceRuntime {
  constructor({
    home,
    runtimeDir,
    onLine,
    fetchImpl,
    spawnImpl,
    killImpl,
    webCommandImpl,
    hub,
    runtimeRoot,
    execPath,
    electronNode = Boolean(process.versions.electron),
    timeoutMs = 240000,
    signin = null,
  } = {}) {
    this.home = path.resolve(home);
    this.runtimeDir = runtimeDir || null;
    this.onLine = onLine || (() => {});
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.spawnImpl = spawnImpl || spawn;
    this.killImpl = killImpl || killTree;
    this.webCommandImpl = webCommandImpl || webCommand;
    this.hub = hub || hubDir();
    this.execPath = execPath || process.execPath;
    this.electronNode = electronNode;
    this.runtimeRoot = runtimeRoot || runtimes.runtimeRoot();
    this.timeoutMs = timeoutMs;
    this.children = [];
    this.running = false;
    this.signin = signin || null;
  }

  _spawn(label, command, args, { cwd, env }) {
    const child = this.spawnImpl(command, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const emit = chunk => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) this.onLine(`[${label}] ${line}`);
      }
    };
    child.stdout?.on("data", emit);
    child.stderr?.on("data", emit);
    child.on("error", error => this.onLine(`[${label}] could not start: ${error.message}`));
    child.on("close", code => this.onLine(`[${label}] exited with code ${code}`));
    this.children.push(child);
    return child;
  }

  async up() {
    if (this.running) return { webUrl: WEB_URL };
    const env = processEnv(this.home, {
      configDir: this.runtimeDir ? path.join(this.runtimeDir, "config") : undefined,
      secretsDir: this.runtimeDir ? path.join(this.runtimeDir, "secrets") : undefined,
      signin: this.signin,
    });
    const hub = this.hub;
    const web = this.webCommandImpl({
      hub,
      runtimeRoot: this.runtimeRoot,
      execPath: this.execPath,
      electronNode: this.electronNode,
    });
    try {
      this._spawn("api", pythonFor("api", { hub, runtimeRoot: this.runtimeRoot }), [
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(API_PORT),
        "--no-access-log",
      ], { cwd: path.join(hub, "mytutoros-api"), env: childEnv(env.api) });
      this._spawn("agent", pythonFor("agent", { hub, runtimeRoot: this.runtimeRoot }), [
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(AGENT_PORT),
        "--no-access-log",
      ], { cwd: path.join(hub, "mytutoros-agent"), env: childEnv(env.agent) });
      // The Agent API and the worker both migrate the LangGraph SQLite store on start.
      // SQLite has no cross-process lock there, so a parallel start loses the race with
      // `UNIQUE constraint failed: store_migrations.v` and the app never becomes ready.
      // The compose profile already orders the worker after a healthy agent; do the same.
      const agentReady = await waitForReady({
        urls: [AGENT_READY],
        timeoutMs: this.timeoutMs,
        fetchImpl: this.fetchImpl,
      });
      if (!agentReady) {
        await this.down();
        throw new DeviceError("the agent did not become ready; see the log below.");
      }
      // A device home has no containerized worker: the same Agent package runs the job
      // poller against the same SQLite file, exactly as the compose worker does.
      this._spawn("worker", pythonFor("agent", { hub, runtimeRoot: this.runtimeRoot }), ["-m", "app.workers.main"], {
        cwd: path.join(hub, "mytutoros-agent"),
        env: childEnv(env.agent),
      });
      this._spawn("web", web.command, web.args, {
        cwd: web.cwd,
        env: childEnv(webEnv(), web.env || {}),
      });

      const ready = await waitForReady({
        urls: [API_READY, AGENT_READY, WEB_READY],
        timeoutMs: this.timeoutMs,
        fetchImpl: this.fetchImpl,
      });
      if (!ready) {
        await this.down();
        throw new DeviceError("the device services did not become ready; see the log below.");
      }
      this.running = true;
      return { webUrl: WEB_URL };
    } catch (error) {
      await this.down();
      throw error;
    }
  }

  async down() {
    this.running = false;
    const children = this.children.splice(0);
    await Promise.all(children.map(child => this.killImpl(child)));
  }
}

function createRuntime(options) {
  return new DeviceRuntime(options);
}

module.exports = {
  AGENT_READY,
  API_READY,
  API_PORT,
  AGENT_PORT,
  DeviceError,
  DeviceRuntime,
  KIND,
  LAYOUT,
  PROFILE,
  SCHEMA,
  WEB_PORT,
  WEB_URL,
  agentEnvPath,
  apiEnvPath,
  createRuntime,
  defaultHome,
  hasPlaintextSecrets,
  initHome,
  manifestPath,
  parseEnv,
  problems,
  processEnv,
  readManifest,
  toPosix,
  webCommand,
  writeManifest,
};
