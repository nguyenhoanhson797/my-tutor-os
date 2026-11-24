const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const config = require("../src/config");

const HOME = path.join("C:", "Users", "someone", "AppData", "Roaming", "mytutoros-monolith-desktop", "home");
const SECRETS = { postgresPassword: "a".repeat(48), agentKeyEncryptionKey: "b".repeat(43) };

test("desktop ports never collide with the developer stack or the legacy desktop", () => {
  const ports = Object.values(config.PORTS);
  assert.equal(new Set(ports).size, ports.length, "every desktop port is distinct");
  for (const port of ports) {
    assert.ok(!config.RESERVED_PORTS.includes(port), `port ${port} is reserved for another service`);
  }
});

test("the desktop database is its own, never the product database", () => {
  const url = config.databaseUrl(SECRETS.postgresPassword);
  assert.ok(url.endsWith(`/${config.DATABASE.name}`));
  assert.ok(!url.includes(config.DATABASE.forbidden));
  assert.ok(url.includes(`:${config.PORTS.postgres}/`));
  assert.ok(!url.includes(":55432/"), "the developer PostgreSQL port is never used");
});

test("platform environment points only into the desktop home and never at the developer stack", () => {
  const env = config.platformEnv(HOME, SECRETS);
  assert.equal(env.PLATFORM_AGENT_ENABLED, "true", "the agent is on, as in the local product");
  assert.equal(env.PLATFORM_AGENT_KEY_ENCRYPTION_KEY, SECRETS.agentKeyEncryptionKey);
  assert.equal(env.PLATFORM_SMTP_PORT, String(config.PORTS.mailSmtp));
  for (const [name, value] of Object.entries(env)) {
    if (name.endsWith("_PATH") || name.endsWith("_ROOT")) {
      assert.ok(value.startsWith(HOME), `${name} stays inside the desktop home`);
    }
    assert.ok(!/:(53000|58000|55432|56379|58025)\b/.test(value), `${name} does not name a developer port`);
  }
});

test("child processes get only Windows essentials, never PLATFORM_* from the shell", () => {
  const env = config.cleanBaseEnv({
    PATH: "C:\\Windows",
    SYSTEMROOT: "C:\\Windows",
    PLATFORM_DATABASE_URL: "postgresql+psycopg://dev:secret@127.0.0.1:55432/my_tutor_os",
    REDIS_PASSWORD: "x",
  });
  assert.deepEqual(Object.keys(env).sort(), ["PATH", "SYSTEMROOT"]);
  const python = config.pythonEnv({ PYTHONPATH: "x" });
  assert.equal(python.PYTHONNOUSERSITE, "1");
  assert.equal(python.PYTHONUTF8, "1");
});
