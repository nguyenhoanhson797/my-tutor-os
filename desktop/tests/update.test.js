const { test } = require("node:test");
const assert = require("node:assert/strict");

const update = require("../src/update");

test("version comparison follows semantic order for the three numbers", () => {
  assert.equal(update.compareVersions("0.0.2", "0.0.1"), 1);
  assert.equal(update.compareVersions("0.0.1", "0.0.2"), -1);
  assert.equal(update.compareVersions("v1.0.0", "0.9.9"), 1);
  assert.equal(update.compareVersions("0.0.1", "0.0.1"), 0);
  assert.equal(update.compareVersions("not-a-version", "0.0.1"), 0);
});

test("the default feed is the public releases location and needs no token", () => {
  const feed = update.resolveFeedUrl({});
  assert.equal(feed, "https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/");
  assert.ok(!feed.includes("@"), "no credentials are embedded");
});

test("the feed precedence is environment, then settings, then the build default", () => {
  assert.equal(
    update.resolveFeedUrl({ envValue: "http://127.0.0.1:47090", settingsValue: "https://example.test/feed" }),
    "http://127.0.0.1:47090/",
  );
  assert.equal(update.resolveFeedUrl({ settingsValue: "https://example.test/feed" }), "https://example.test/feed/");
  assert.equal(
    update.resolveFeedUrl({ config: { feedUrl: "https://example.test/build/" } }),
    "https://example.test/build/",
  );
});

test("a feed URL with credentials is refused, so no token can be stored in settings or the app", () => {
  assert.throws(() => update.normalizeFeedUrl("https://user:token@example.test/releases/"), /must not contain credentials/);
  assert.throws(() => update.normalizeFeedUrl("https://ghp_token@example.test/releases/"), /must not contain credentials/);
});

test("the feed must be https, or http on loopback for tests only", () => {
  assert.throws(() => update.normalizeFeedUrl("http://example.test/releases/"), /must use https/);
  assert.equal(update.normalizeFeedUrl("http://127.0.0.1:47090"), "http://127.0.0.1:47090/");
  assert.throws(() => update.normalizeFeedUrl("ftp://127.0.0.1/feed"), /must use https/);
});

test("a feed URL with a query or fragment is refused", () => {
  assert.throws(() => update.normalizeFeedUrl("https://example.test/feed?token=1"), /query or fragment/);
  assert.throws(() => update.normalizeFeedUrl("https://example.test/feed#x"), /query or fragment/);
  assert.throws(() => update.normalizeFeedUrl("not a url"), /not a valid URL/);
});

test("a 404 from a public feed reports no release, not a missing authentication token", () => {
  const described = update.describeUpdateError({
    statusCode: 404,
    message: "Cannot find latest.yml in the latest release artifacts: HttpError: 404 authentication token",
  });
  assert.equal(described.kind, "no-release");
  assert.match(described.message, /no published release/i);
  assert.doesNotMatch(described.message, /token/i);
});

test("a real authentication failure is reported as a refused feed", () => {
  const described = update.describeUpdateError({ statusCode: 401, message: "authentication token is required" });
  assert.equal(described.kind, "refused");
  assert.match(described.message, /public feed needs no token/i);
});

test("an unknown update failure keeps the data-safe message", () => {
  const described = update.describeUpdateError(new Error("socket hang up"));
  assert.equal(described.kind, "failed");
  assert.match(described.message, /data and this version are unchanged/i);
});

test("configuring the updater points it at a generic feed and disables automatic install", () => {
  const calls = [];
  const fake = { setFeedURL: options => calls.push(options) };
  update.configureUpdater(fake, "http://127.0.0.1:47090/", null);
  assert.deepEqual(calls, [{ provider: "generic", url: "http://127.0.0.1:47090/" }]);
  assert.equal(fake.autoDownload, false);
  assert.equal(fake.autoInstallOnAppQuit, false);
  assert.equal(fake.allowDowngrade, false);
  assert.throws(() => update.configureUpdater({ setFeedURL() {} }, "", null), /No update feed/);
});
