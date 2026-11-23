const assert = require("node:assert/strict");
const test = require("node:test");

const { checkForUpdate, compareVersions, parseVersion } = require("../src/update");

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("versions compare numerically, not as strings", () => {
  assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.equal(compareVersions("v1.2.3", "1.2.4"), -1);
  assert.equal(parseVersion("nope"), null);
});

test("no URL means no network call and no update", async () => {
  let called = false;
  const result = await checkForUpdate({
    currentVersion: "0.1.0",
    url: "",
    fetchImpl: async () => {
      called = true;
      return response({});
    },
  });
  assert.deepEqual(result, { configured: false, available: false });
  assert.equal(called, false);
});

test("a newer manifest reports an update", async () => {
  const result = await checkForUpdate({
    currentVersion: "0.1.0",
    url: "https://updates.example.test/latest.json",
    fetchImpl: async () => response({ version: "0.2.0", url: "https://example.test/app", notes: "Faster starts." }),
  });
  assert.equal(result.configured, true);
  assert.equal(result.available, true);
  assert.equal(result.latest, "0.2.0");
  assert.equal(result.notes, "Faster starts.");
});

test("the same or older version reports no update", async () => {
  const result = await checkForUpdate({
    currentVersion: "0.2.0",
    url: "https://updates.example.test/latest.json",
    fetchImpl: async () => response({ version: "0.2.0" }),
  });
  assert.equal(result.available, false);
});

test("a broken answer is reported, never treated as an update", async () => {
  const result = await checkForUpdate({
    currentVersion: "0.1.0",
    url: "https://updates.example.test/latest.json",
    fetchImpl: async () => response({ version: "not-a-version" }),
  });
  assert.equal(result.available, false);
  assert.match(result.error, /did not name a version/);
});

test("an unreachable service is reported", async () => {
  const result = await checkForUpdate({
    currentVersion: "0.1.0",
    url: "https://updates.example.test/latest.json",
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(result.available, false);
  assert.match(result.error, /unreachable/);
});
