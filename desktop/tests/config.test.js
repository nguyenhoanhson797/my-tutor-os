const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const config = require("../src/config");

const HOME = path.join("C:", "Users", "someone", "AppData", "Roaming", "mytutoros-monolith-desktop", "home");
const SECRETS = {
  postgresPassword: "a".repeat(48),
  agentKeyEncryptionKey: "b".repeat(43),
  signingKey: "c".repeat(43),
};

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
  assert.equal(env.MYTUTOROS_HOME, HOME, "Python children resolve runtime data from the desktop home");
  assert.equal(env.PLATFORM_AGENT_ENABLED, "true", "the agent is on, as in the local product");
  assert.equal(
    env.PLATFORM_AGENT_BACKENDS_ENABLED,
    "true",
    "the own-account backends are a local-profile feature; the route stays dark elsewhere",
  );
  assert.equal(
    env.MYTUTOROS_DESKTOP_LOCAL_AUTH,
    "1",
    "the API opens as the local owner; it refuses the flag unless every origin is loopback",
  );
  assert.equal(env.PLATFORM_AGENT_KEY_ENCRYPTION_KEY, SECRETS.agentKeyEncryptionKey);
  assert.equal(env.PLATFORM_SIGNING_KEY, SECRETS.signingKey, "the OAuth state key comes from the store");
  assert.equal(env.PLATFORM_GOOGLE_CLIENT_ID, undefined, "no client id means no Google button");
  assert.equal(env.PLATFORM_SMTP_PORT, String(config.PORTS.mailSmtp));
  assert.equal(env.PLATFORM_ASSET_STORAGE, "local", "uploads use the local store, not an object store");
  assert.equal(env.PLATFORM_ASSET_LOCAL_DIR, path.join(HOME, "assets"), "uploads stay inside the desktop home");
  for (const [name, value] of Object.entries(env)) {
    if (name.endsWith("_PATH") || name.endsWith("_ROOT")) {
      assert.ok(value.startsWith(HOME), `${name} stays inside the desktop home`);
    }
    assert.ok(!/:(53000|58000|55432|56379|58025)\b/.test(value), `${name} does not name a developer port`);
  }
});

test("a build with a public Google client id passes it and nothing else", () => {
  const clientId = "000000000000-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com";
  const env = config.platformEnv(HOME, SECRETS, { googleClientId: clientId });
  assert.equal(env.PLATFORM_GOOGLE_CLIENT_ID, clientId);
  assert.equal(env.PLATFORM_GOOGLE_CLIENT_SECRET, undefined, "a desktop client never has a secret");
  assert.equal(
    env.PLATFORM_PUBLIC_BASE_URL,
    `http://127.0.0.1:${config.PORTS.web}`,
    "the loopback redirect the owner registers",
  );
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
