const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const device = require("../src/device");

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-device-test-"));
}

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {
    child.exitCode = 0;
    child.emit("exit", 0);
  };
  return child;
}

test("device init creates the SQLite layout, env files and signing keys", () => {
  const root = tempHome();
  try {
    const manifest = device.initHome(root);
    assert.equal(manifest.schema, 1);
    assert.equal(manifest.kind, "mytutoros-device-home");
    assert.equal(manifest.profile, "device");
    for (const relative of device.LAYOUT) {
      assert.ok(fs.statSync(path.join(root, relative)).isDirectory(), relative);
    }
    const apiEnv = fs.readFileSync(path.join(root, "config", ".env"), "utf8");
    const agentEnv = fs.readFileSync(path.join(root, "agent", "config", ".env"), "utf8");
    assert.match(apiEnv, /^DATA_HOME=device$/m);
    assert.match(apiEnv, /^DEPLOYMENT_ROLE=selfhost$/m);
    assert.match(apiEnv, /^AUTO_VERIFY_SIGNUPS=true$/m);
    assert.match(apiEnv, /^DATABASE_URL=sqlite:\/\/\//m);
    assert.match(apiEnv, /^REDIS_URL=memory:\/\/$/m);
    assert.match(agentEnv, /^DATA_HOME=device$/m);
    assert.match(agentEnv, /^BE_BASE_URL=http:\/\/127\.0\.0\.1:8011$/m);
    assert.match(agentEnv, /^AGENT_JOB_SECRET_KEY=.+$/m);
    assert.ok(fs.existsSync(path.join(root, "secrets", "api_jwt_private_key.pem")));
    assert.ok(fs.existsSync(path.join(root, "secrets", "agent_jwt_private_key.pem")));
    assert.deepEqual(device.problems(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("device init is idempotent and keeps existing settings and keys", () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const envFile = path.join(root, "config", ".env");
    const agentEnvFile = path.join(root, "agent", "config", ".env");
    const before = [fs.readFileSync(envFile), fs.readFileSync(agentEnvFile)];
    device.initHome(root);
    assert.deepEqual(fs.readFileSync(envFile), before[0]);
    assert.deepEqual(fs.readFileSync(agentEnvFile), before[1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("processEnv supplies the API and Agent keys without writing them to dotenv", () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const { api, agent } = device.processEnv(root);
    assert.match(api.JWT_PRIVATE_KEY, /BEGIN PRIVATE KEY/);
    const keys = JSON.parse(api.AGENT_PUBLIC_KEYS);
    assert.match(keys["agent-1"], /BEGIN PUBLIC KEY/);
    assert.match(agent.AGENT_JWT_PRIVATE_KEY, /BEGIN PRIVATE KEY/);
    assert.equal(api.AGENT_PUBLIC_KEYS.includes("PRIVATE"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("processEnv injects a pinned marketplace key without writing it to dotenv", () => {
  const root = tempHome();
  const previous = process.env.MYTUTOROS_MARKETPLACE_PUBLIC_KEY;
  try {
    device.initHome(root);
    const pem = "-----BEGIN PUBLIC KEY-----\nTEST-MARKETPLACE-KEY\n-----END PUBLIC KEY-----\n";
    fs.writeFileSync(path.join(root, "secrets", "marketplace_public_key.pem"), pem, "utf8");
    const { api } = device.processEnv(root);
    assert.equal(api.MARKETPLACE_PUBLIC_KEY, pem);
    const dotenv = fs.readFileSync(path.join(root, "config", ".env"), "utf8");
    assert.equal(dotenv.includes("MARKETPLACE_PUBLIC_KEY"), false);

    process.env.MYTUTOROS_MARKETPLACE_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nFROM-ENV\n-----END PUBLIC KEY-----\n";
    assert.match(device.processEnv(root).api.MARKETPLACE_PUBLIC_KEY, /FROM-ENV/);
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_MARKETPLACE_PUBLIC_KEY;
    else process.env.MYTUTOROS_MARKETPLACE_PUBLIC_KEY = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("problems names a missing agent env file", () => {
  const root = tempHome();
  try {
    device.initHome(root);
    fs.rmSync(path.join(root, "agent", "config", ".env"));
    assert.ok(device.problems(root).some(problem => problem.includes("agent/config/.env")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the runtime starts the three processes and waits for health", async () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const calls = [];
    const children = [];
    const killed = [];
    const runtime = device.createRuntime({
      home: root,
      timeoutMs: 1000,
      onLine: () => {},
      webCommandImpl: () => ({ command: "node", args: ["web.js"], cwd: root }),
      spawnImpl: (command, args, options) => {
        const child = fakeChild(1000 + children.length);
        calls.push({ command, args, options });
        children.push(child);
        return child;
      },
      killImpl: child => {
        killed.push(child.pid);
        return Promise.resolve();
      },
      fetchImpl: async () => ({ ok: true }),
    });
    const result = await runtime.up();
    assert.equal(result.webUrl, device.WEB_URL);
    assert.equal(calls.length, 4);
    const apiCall = calls[0];
    const agentCall = calls[1];
    const workerCall = calls[2];
    const webCall = calls[3];
    assert.ok(apiCall.args.includes("uvicorn"));
    assert.equal(apiCall.options.env.DATA_HOME, "device");
    assert.match(apiCall.options.env.JWT_PRIVATE_KEY, /BEGIN PRIVATE KEY/);
    assert.equal(agentCall.options.env.DATA_HOME, "device");
    assert.match(agentCall.options.env.AGENT_JWT_PRIVATE_KEY, /BEGIN PRIVATE KEY/);
    assert.deepEqual(workerCall.args, ["-m", "app.workers.main"]);
    assert.equal(workerCall.options.env.DATA_HOME, "device");
    assert.equal(webCall.command, "node");
    await runtime.down();
    assert.deepEqual(killed, children.map(child => child.pid));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the worker starts only after the agent is healthy", async () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const events = [];
    let agentHealthy = false;
    const runtime = device.createRuntime({
      home: root,
      timeoutMs: 4000,
      onLine: () => {},
      webCommandImpl: () => ({ command: "node", args: ["web.js"], cwd: root }),
      spawnImpl: (command, args) => {
        const label = args.includes("app.workers.main") ? "worker" : args.includes("uvicorn") ? "uvicorn" : "other";
        events.push(`spawn:${label}`);
        return fakeChild(3000 + events.length);
      },
      killImpl: () => Promise.resolve(),
      fetchImpl: async url => {
        events.push(`fetch:${url}`);
        if (url.endsWith("/agent/health")) {
          agentHealthy = true;
          return { ok: true };
        }
        return { ok: agentHealthy };
      },
    });
    await runtime.up();
    const workerAt = events.indexOf("spawn:worker");
    const agentHealthAt = events.findIndex(event => event.endsWith("/agent/health"));
    assert.ok(agentHealthAt >= 0, "the agent health endpoint is polled");
    assert.ok(workerAt > agentHealthAt, "the worker starts after the agent answers");
    await runtime.down();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("sign-in settings reach the API environment", () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const env = device.processEnv(root, {
      signin: {
        verifyEmail: true,
        smtp: { host: "smtp.gmail.com", port: 587, username: "me@gmail.com", from: "", password: "app-pass" },
        google: { clientId: "id.apps.googleusercontent.com", clientSecret: "secret" },
      },
    });
    // Google's callback returns to the web origin, not the API port the older homes recorded.
    assert.equal(env.api.PUBLIC_BASE_URL, device.WEB_URL);
    assert.equal(env.api.AUTO_VERIFY_SIGNUPS, "false");
    assert.equal(env.api.SMTP_HOST, "smtp.gmail.com");
    assert.equal(env.api.SMTP_PASSWORD, "app-pass");
    assert.equal(env.api.SMTP_FROM, "me@gmail.com");
    assert.equal(env.api.GOOGLE_CLIENT_ID, "id.apps.googleusercontent.com");
    assert.equal(env.api.GOOGLE_CLIENT_SECRET, "secret");
    // Google state sealing needs a key; older homes derive one from their JWT key.
    assert.ok(env.api.SIGNING_KEY && env.api.SIGNING_KEY.length >= 32);

    // A real public origin (tunnel or proxy) is left alone.
    const apiEnvFile = path.join(root, "config", ".env");
    fs.writeFileSync(
      apiEnvFile,
      fs.readFileSync(apiEnvFile, "utf8").replace(/^PUBLIC_BASE_URL=.*$/m, "PUBLIC_BASE_URL=https://tutor.example.test"),
    );
    assert.equal(device.processEnv(root).api.PUBLIC_BASE_URL, "https://tutor.example.test");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a missing web build fails clearly before anything is started", async () => {
  const root = tempHome();
  try {
    device.initHome(root);
    const killed = [];
    const runtime = device.createRuntime({
      home: root,
      webCommandImpl: () => {
        throw new device.DeviceError("the web app has no production build");
      },
      spawnImpl: () => fakeChild(2000),
      killImpl: child => {
        killed.push(child.pid);
        return Promise.resolve();
      },
      fetchImpl: async () => ({ ok: true }),
    });
    await assert.rejects(() => runtime.up(), /no production build/);
    assert.equal(killed.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
