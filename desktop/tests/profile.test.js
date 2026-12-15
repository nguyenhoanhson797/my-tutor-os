const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const profile = require("../src/profile");

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-profile-"));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const T0 = 1_700_000_000_000;

test("the user-data-dir CLI arg is recognised in both forms and ignored when empty", () => {
  assert.equal(profile.parseUserDataArg(["app", "--user-data-dir=D:\\x\\profile"]), "D:\\x\\profile");
  assert.equal(profile.parseUserDataArg(["app", "--user-data-dir", "D:\\x\\profile"]), "D:\\x\\profile");
  assert.equal(profile.parseUserDataArg(["app", "--user-data-dir="]), null);
  assert.equal(profile.parseUserDataArg(["app"]), null);
});

test("the CLI arg wins over the env var, and either alone resolves", () => {
  const argv = ["app", "--user-data-dir=D:\\cli"];
  assert.equal(profile.resolveIsolatedUserData({ argv, env: { MYTUTOROS_USER_DATA_DIR: "D:\\env" } }), "D:\\cli");
  assert.equal(profile.resolveIsolatedUserData({ argv: ["app"], env: { MYTUTOROS_USER_DATA_DIR: "D:\\env" } }), "D:\\env");
  assert.equal(profile.resolveIsolatedUserData({ argv: ["app"], env: {} }), null);
});

test("a relaunch marker round-trips and is consumed (deleted) on first read", () =>
  withTempDir(dir => {
    const env = { LOCALAPPDATA: path.join(dir, "Local") };
    const homedir = path.join(dir, "home");
    const written = profile.writeRelaunchMarker(
      { userData: path.join(dir, "profile"), home: path.join(dir, "data-home") },
      { env, homedir, now: T0 },
    );
    assert.ok(written.length >= 1);
    for (const target of written) assert.ok(fs.existsSync(target), target);

    const marker = profile.readRelaunchMarker({ env, homedir, now: T0 + 1000 });
    assert.deepEqual(marker, {
      userData: path.resolve(path.join(dir, "profile")),
      home: path.resolve(path.join(dir, "data-home")),
    });
    for (const target of written) assert.equal(fs.existsSync(target), false, target);
    assert.equal(profile.readRelaunchMarker({ env, homedir, now: T0 + 2000 }), null);
  }));

test("an expired relaunch marker is not honoured and is deleted", () =>
  withTempDir(dir => {
    const env = { LOCALAPPDATA: path.join(dir, "Local") };
    const homedir = path.join(dir, "home");
    const written = profile.writeRelaunchMarker(
      { userData: path.join(dir, "profile"), home: "" },
      { env, homedir, now: T0 },
    );
    assert.equal(profile.readRelaunchMarker({ env, homedir, now: T0 + profile.MARKER_TTL_MS + 1 }), null);
    for (const target of written) assert.equal(fs.existsSync(target), false, target);
  }));

test("an isolated profile extracts its runtime under its data home; the default keeps the shared cache", () => {
  const home = path.join("D:", "qa-profile", "home");
  assert.equal(
    profile.profileRuntimeCacheRoot({
      explicit: true,
      homePath: home,
      localAppData: path.join("C:", "Users", "owner", "AppData", "Local"),
      userData: path.join("D:", "qa-profile"),
    }),
    path.resolve(home),
    "explicit isolation wins over the shared LocalAppData tree",
  );
  assert.equal(
    profile.profileRuntimeCacheRoot({
      explicit: false,
      homePath: home,
      localAppData: path.join("C:", "Users", "owner", "AppData", "Local"),
      userData: path.join("D:", "qa-profile"),
    }),
    path.join("C:", "Users", "owner", "AppData", "Local", "MyTutorOS"),
    "the default profile keeps the shared cache",
  );
  assert.equal(
    profile.profileRuntimeCacheRoot({ explicit: false, homePath: home, localAppData: "", userData: path.join("D:", "qa-profile") }),
    path.resolve(path.join("D:", "qa-profile")),
    "without LocalAppData the userData folder is the fallback",
  );
});

test("no marker means no relaunch profile", () =>
  withTempDir(dir => {
    const env = { LOCALAPPDATA: path.join(dir, "Local") };
    assert.equal(profile.readRelaunchMarker({ env, homedir: path.join(dir, "home"), now: T0 }), null);
  }));
