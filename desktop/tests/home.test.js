const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const home = require("../src/home");

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-home-test-"));
}

test("init creates the layout, the manifest and the secrets", () => {
  const root = tempHome();
  try {
    const manifest = home.initHome(root);
    assert.equal(manifest.schema, 1);
    assert.equal(manifest.kind, "mytutoros-home");
    assert.equal(manifest.profile, "local");
    for (const relative of home.LAYOUT) {
      assert.ok(fs.statSync(path.join(root, relative)).isDirectory(), relative);
    }
    const env = fs.readFileSync(path.join(root, "config", ".env"), "utf8");
    for (const name of [
      "POSTGRES_PASSWORD",
      "MINIO_ROOT_PASSWORD",
      "BYOK_ENCRYPTION_KEY",
      "AGENT_JOB_SECRET_KEY",
      "AGENT_PUBLIC_KEYS",
      "BE_SERVICE_PUBLIC_KEYS",
    ]) {
      assert.match(env, new RegExp(`^${name}=.+$`, "m"));
    }
    assert.ok(fs.existsSync(path.join(root, "secrets", "api_jwt_private_key.pem")));
    assert.ok(fs.existsSync(path.join(root, "secrets", "agent_jwt_private_key.pem")));
    assert.deepEqual(home.problems(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("init is idempotent and keeps existing secrets", () => {
  const root = tempHome();
  try {
    home.initHome(root);
    const envPath = path.join(root, "config", ".env");
    const before = fs.readFileSync(envPath);
    home.initHome(root);
    assert.deepEqual(fs.readFileSync(envPath), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("problems names a missing env file and an unsupported schema", () => {
  const root = tempHome();
  try {
    home.initHome(root);
    fs.rmSync(path.join(root, "config", ".env"));
    assert.ok(home.problems(root).some(problem => problem.includes(".env")));

    const manifest = home.readManifest(root);
    home.writeManifest(root, { ...manifest, schema: 99 });
    assert.throws(() => home.readManifest(root), /schema 99/);
    assert.ok(home.problems(root).some(problem => problem.includes("schema 99")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("compose paths stay inside the home and carry no secret", () => {
  const root = tempHome();
  try {
    home.initHome(root);
    const composeFile = path.join(root, "deploy", "selfhost", "compose.yaml");
    const env = home.composeEnv(root, composeFile);
    for (const name of [
      "MYTUTOROS_ENV_FILE",
      "MYTUTOROS_POSTGRES_DATA",
      "MYTUTOROS_REDIS_DATA",
      "MYTUTOROS_MINIO_DATA",
      "MYTUTOROS_API_KEY_FILE",
      "MYTUTOROS_AGENT_KEY_FILE",
    ]) {
      assert.ok(env[name].startsWith(home.toPosix(root)), name);
    }
    assert.ok(env.MYTUTOROS_POSTGRES_INIT.endsWith("deploy/selfhost/postgres-init"));
    assert.equal(env.POSTGRES_PASSWORD, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
