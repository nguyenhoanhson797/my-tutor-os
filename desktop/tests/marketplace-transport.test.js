const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createSessionKeeper, createTokenVault, tokensFile } = require("../src/marketplace-tokens");
const {
  CHANNELS,
  MAX_BINARY_LENGTH,
  configuredMarketplaceBase,
  createMarketplaceTransport,
  registerMarketplaceTransport,
  resolveMarketplaceBase,
} = require("../src/marketplace-transport");

const BASE = "http://127.0.0.1:8000";
const ORIGINS = ["http://127.0.0.1:47010", "http://localhost:47010"];
const PRODUCT = { senderFrame: { url: "http://127.0.0.1:47010/settings/general" } };
const STRANGER = { senderFrame: { url: "https://evil.example/" } };

const SESSION = {
  accessToken: "access-SECRET-1",
  refreshToken: "refresh-SECRET-1",
  accessExpiresAt: 2_000_000,
  refreshExpiresAt: 9_000_000,
  accountId: "acc_0004",
};

function tokenBody(n) {
  return {
    access_token: `access-SECRET-${n}`,
    refresh_token: `refresh-SECRET-${n}`,
    token_type: "Bearer",
    expires_in: 900,
    refresh_expires_in: 2_592_000,
    account_id: "acc_0004",
  };
}

function sealingBox() {
  return {
    available: async () => true,
    encrypt: async value => Buffer.from(`sealed:${value}`).toString("base64"),
    decrypt: async value => {
      const text = Buffer.from(value, "base64").toString("utf8");
      if (!text.startsWith("sealed:")) throw new Error("not sealed by this box");
      return text.slice("sealed:".length);
    },
  };
}

function json(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * A transport over a real vault in a temporary home and a fake marketplace. `routes` answers by
 * "METHOD /path" (after /api/v1) and every call is recorded.
 */
function setup(routes = {}, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-market-transport-"));
  const logs = [];
  const log = line => logs.push(line);
  const keeper = createSessionKeeper({ vault: createTokenVault({ getHome: () => home, box: options.box || sealingBox(), log }), log });
  const calls = [];
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url: parsed, method: init.method, headers, body, init });
    const route = routes[`${init.method} ${parsed.pathname.replace(/^\/api\/v1/, "")}`];
    if (!route) return json(404, { code: "not_found", message: "no such route in the fake" });
    return route({ url: parsed, headers, body });
  };
  const base = options.base || resolveMarketplaceBase(BASE);
  const transport = createMarketplaceTransport({ base, keeper, fetchImpl, now: () => 1_000_000, log });
  return { home, logs, keeper, calls, transport, base };
}

async function signedIn(routes, options) {
  const world = setup(routes, options);
  await world.keeper.replace(SESSION, world.keeper.epoch());
  return world;
}

test("a signed-in request carries the bearer from the vault, and the answer carries neither it nor any header", async () => {
  const { transport, calls } = await signedIn({
    "GET /auth/me": () => json(200, { id: "acc_0004", email: "linh@example.test" }, { "Set-Cookie": "sid=HEADER-SECRET", "X-Request-Id": "HEADER-SECRET", "WWW-Authenticate": "Bearer realm=HEADER-SECRET" }),
  });
  const answer = await transport.send({ path: "/auth/me", method: "GET", auth: "session" });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.toString(), `${BASE}/api/v1/auth/me`);
  assert.equal(calls[0].headers.get("authorization"), "Bearer access-SECRET-1");
  assert.equal(calls[0].init.credentials, "omit", "never a cookie jar");
  assert.equal(calls[0].init.redirect, "error", "never a redirect to another host");
  assert.deepEqual(answer, { ok: true, status: 200, json: { id: "acc_0004", email: "linh@example.test" } });
  const everything = JSON.stringify(answer);
  assert.ok(!everything.includes("SECRET"), "no token and no header value comes back");
});

test("a request with auth none, and the device-code call, carry no Authorization even when a session is stored", async () => {
  const device = { device_code: "dev-code", user_code: "BCDF-GHJK", verification_uri: `${BASE}/device`, verification_uri_complete: `${BASE}/device?user_code=BCDF-GHJK`, expires_in: 600, interval: 5 };
  const { transport, calls } = await signedIn({ "POST /auth/device/code": () => json(200, device), "GET /catalog/featured": () => json(200, { items: [] }) });

  const code = await transport.send({ path: "/auth/device/code", method: "POST", body: { client_id: "mytutoros-desktop" }, auth: "none" });
  await transport.send({ path: "/catalog/featured", auth: "none" });

  assert.deepEqual(code, { ok: true, status: 200, json: device }, "every operation but the token ones returns the body as is");
  assert.equal(calls[0].headers.has("authorization"), false);
  assert.equal(calls[1].headers.has("authorization"), false);
  assert.deepEqual(calls[0].body, { client_id: "mytutoros-desktop" });
  assert.equal(calls[0].headers.get("content-type"), "application/json");
});

test("a 401 comes back typed, with its words and without a header", async () => {
  const { transport, logs } = await signedIn({
    "GET /auth/me": () => json(401, { code: "unauthorized", message: "The access token has expired." }, { "WWW-Authenticate": 'Bearer error="invalid_token", token="access-SECRET-1"', "Set-Cookie": "x=HEADER-SECRET" }),
  });
  const answer = await transport.send({ path: "/auth/me", auth: "session" });
  assert.deepEqual(answer, { ok: false, error: { status: 401, code: "unauthorized", message: "The access token has expired.", retry_after: null } });
  assert.ok(!JSON.stringify(answer).includes("SECRET"));
  assert.deepEqual(logs, ["marketplace GET /auth/me refused (status 401)"], "a failure logs the operation and the status, nothing else");
});

test("an OAuth error, a throttle with Retry-After and an unreadable body are all reduced to the same four fields", async () => {
  const { transport } = setup({
    "POST /auth/device/token": () => json(400, { error: "authorization_pending", error_description: "Waiting for approval." }),
    "GET /a": () => json(429, { code: "rate_limited", message: "Slow down." }, { "Retry-After": "7" }),
    "GET /b": () => new Response("<html>bad gateway</html>", { status: 502 }),
    "GET /c": () => json(429, { code: "rate_limited", message: "x" }, { "Retry-After": "soon" }),
  });
  assert.deepEqual(await transport.send({ path: "/auth/device/token", method: "POST", body: {}, auth: "none" }), {
    ok: false,
    error: { status: 400, code: "authorization_pending", message: "Waiting for approval.", retry_after: null },
  });
  assert.deepEqual((await transport.send({ path: "/a", auth: "none" })).error, { status: 429, code: "rate_limited", message: "Slow down.", retry_after: 7 });
  assert.deepEqual((await transport.send({ path: "/b", auth: "none" })).error, {
    status: 502,
    code: "http_502",
    message: "The marketplace could not complete this request.",
    retry_after: null,
  });
  assert.equal((await transport.send({ path: "/c", auth: "none" })).error.retry_after, null);
});

test("the device-flow token is sealed in the vault and the page's copy has no access or refresh string", async () => {
  const { transport, home, keeper, logs } = setup({ "POST /auth/device/token": () => json(200, tokenBody(1)) });
  const answer = await transport.send({
    path: "/auth/device/token",
    method: "POST",
    body: { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "dev-code", client_id: "mytutoros-desktop" },
    auth: "none",
  });

  assert.deepEqual(answer, { ok: true, status: 200, json: { token_type: "Bearer", expires_in: 900, refresh_expires_in: 2_592_000, account_id: "acc_0004" } });
  assert.deepEqual(Object.keys(answer.json).sort(), ["account_id", "expires_in", "refresh_expires_in", "token_type"]);
  assert.ok(!JSON.stringify(answer).includes("SECRET"));

  const onDisk = fs.readFileSync(tokensFile(home), "utf8");
  assert.equal(JSON.parse(onDisk).encryption, "dpapi");
  assert.ok(!onDisk.includes("SECRET"), "sealed, not in the clear");
  assert.deepEqual(await keeper.current(), {
    accessToken: "access-SECRET-1",
    refreshToken: "refresh-SECRET-1",
    accessExpiresAt: 1_000_000 + 900_000,
    refreshExpiresAt: 1_000_000 + 2_592_000_000,
    accountId: "acc_0004",
  });
  assert.deepEqual(logs, [], "a success logs nothing");
});

test("a refresh takes the refresh token from the vault, ignores the page's body, and seals the rotated pair", async () => {
  const { transport, calls, keeper } = await signedIn({ "POST /auth/refresh": () => json(200, tokenBody(2)) });
  const answer = await transport.send({ path: "/auth/refresh", method: "POST", body: { refresh_token: "page-made" }, auth: "refresh" });

  assert.deepEqual(calls[0].body, { refresh_token: "refresh-SECRET-1" });
  assert.equal(calls[0].headers.has("authorization"), false, "the refresh call carries no bearer");
  assert.deepEqual(answer, { ok: true, status: 200, json: { token_type: "Bearer", expires_in: 900, refresh_expires_in: 2_592_000, account_id: "acc_0004" } });
  assert.equal((await keeper.current()).accessToken, "access-SECRET-2");
  assert.equal((await keeper.current()).refreshToken, "refresh-SECRET-2");
});

test("concurrent refreshes share one request: refresh tokens rotate", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { transport, calls } = await signedIn({ "POST /auth/refresh": async () => { await gate; return json(200, tokenBody(2)); } });
  const first = transport.send({ path: "/auth/refresh", method: "POST", auth: "refresh" });
  const second = transport.send({ path: "/auth/refresh", method: "POST", auth: "refresh" });
  await new Promise(resolve => setImmediate(resolve));
  release();
  assert.deepEqual(await first, await second);
  assert.equal(calls.length, 1);
});

test("refresh and session requests with no stored session answer 401 without calling the marketplace", async () => {
  const { transport, calls } = setup({});
  for (const request of [{ path: "/auth/me", auth: "session" }, { path: "/auth/refresh", method: "POST", auth: "refresh" }]) {
    assert.deepEqual(await transport.send(request), { ok: false, error: { status: 401, code: "no_session", message: "You are not signed in to the marketplace.", retry_after: null } });
  }
  assert.equal(calls.length, 0);
});

test("a token that lands after sign-out is dropped: nothing is sealed and the page is told", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { transport, keeper, home } = setup({ "POST /auth/device/token": async () => { await gate; return json(200, tokenBody(1)); } });
  const pending = transport.send({ path: "/auth/device/token", method: "POST", body: {}, auth: "none" });
  await new Promise(resolve => setImmediate(resolve));
  await keeper.clear();
  release();

  const answer = await pending;
  assert.equal(answer.ok, false);
  assert.equal(answer.error.code, "session_cleared");
  assert.ok(!JSON.stringify(answer).includes("SECRET"));
  assert.equal(await keeper.current(), null);
  assert.equal(fs.existsSync(tokensFile(home)), false);
});

test("a 200 on a token endpoint whose body is not a Token seals nothing and returns no body", async () => {
  const { transport, keeper } = setup({
    "POST /auth/device/token": () => json(200, { access_token: "access-SECRET-9", token_type: "Bearer" }),
    "POST /auth/refresh": () => json(200, ["access-SECRET-9"]),
  });
  assert.deepEqual(await transport.send({ path: "/auth/device/token", method: "POST", body: {}, auth: "none" }), { ok: true, status: 200, json: null });
  assert.equal(await keeper.current(), null);
});

test("when the vault cannot seal, the session is held in main's memory and the page is still never given it", async () => {
  const { transport, keeper, home } = setup({ "POST /auth/device/token": () => json(200, tokenBody(1)) }, { box: { ...sealingBox(), available: async () => false } });
  const answer = await transport.send({ path: "/auth/device/token", method: "POST", body: {}, auth: "none" });
  assert.equal(answer.ok, true);
  assert.ok(!JSON.stringify(answer).includes("SECRET"));
  assert.equal((await keeper.stamp()).sealed, false);
  assert.equal(fs.existsSync(tokensFile(home)), false);
});

test("an offline marketplace is status 0, and the log line names the operation only", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-market-transport-"));
  const logs = [];
  const log = line => logs.push(line);
  const keeper = createSessionKeeper({ vault: createTokenVault({ getHome: () => home, box: sealingBox(), log }), log });
  await keeper.replace(SESSION, keeper.epoch());
  const transport = createMarketplaceTransport({
    base: resolveMarketplaceBase(BASE),
    keeper,
    fetchImpl: async () => { throw new TypeError("fetch failed: connect ECONNREFUSED with Bearer access-SECRET-1"); },
    log,
  });
  const answer = await transport.send({ path: "/auth/me", auth: "session" });
  assert.deepEqual(answer, { ok: false, error: { status: 0, code: "network", message: "The marketplace could not be reached.", retry_after: null } });
  assert.deepEqual(logs, ["marketplace GET /auth/me failed (network)"]);
});

test("nothing in any log line carries a token, a body or a header", async () => {
  const { transport, logs } = await signedIn({
    "GET /auth/me": () => json(401, { code: "unauthorized", message: "BODY-SECRET" }, { "X-Secret": "HEADER-SECRET" }),
    "POST /auth/refresh": () => json(401, { code: "unauthorized", message: "BODY-SECRET" }),
    "POST /auth/device/token": () => json(200, tokenBody(1)),
  });
  await transport.send({ path: "/auth/me", auth: "session" });
  await transport.send({ path: "/auth/refresh", method: "POST", auth: "refresh" });
  await transport.send({ path: "/auth/device/token?device_code=QUERY-SECRET", method: "POST", body: { device_code: "BODY-SECRET" }, auth: "none" });
  assert.ok(logs.length >= 2);
  for (const line of logs) assert.ok(!/SECRET/.test(line), line);
});

test("main repeats the path, method, auth and body rules: nothing malformed reaches the network", async () => {
  const { transport, calls } = await signedIn({});
  const refused = [
    { path: "//evil.example/x", auth: "none" },
    { path: "https://evil.example/x", auth: "none" },
    { path: "no-slash", auth: "none" },
    { path: "/ok\\..\\x", auth: "none" },
    { path: "/a#b", auth: "none" },
    { path: "/a b", auth: "none" },
    { path: "/a\r\nHost: evil.example", auth: "none" },
    { path: "/../../x", auth: "session" },
    { path: "/%2e%2e/%2e%2e/x", auth: "session" },
    { path: `/${"a".repeat(3000)}`, auth: "none" },
    { path: "/auth/me", method: "TRACE", auth: "none" },
    { path: "/auth/me", method: 42, auth: "none" },
    { path: "/auth/me", auth: "bearer" },
    { path: "/auth/me" },
    { path: "/auth/me", method: "GET", body: { x: 1 }, auth: "none" },
    { path: "/x", method: "POST", body: { big: "x".repeat(70 * 1024) }, auth: "none" },
    { path: "/x", method: "POST", body: 10n, auth: "none" },
    { path: "/auth/me", method: "POST", auth: "refresh" },
    { path: "/auth/refresh", method: "GET", auth: "refresh" },
    "GET /auth/me",
    null,
    undefined,
    [],
  ];
  for (const request of refused) {
    const answer = await transport.send(request);
    assert.equal(answer.ok, false, JSON.stringify(request, (_, v) => (typeof v === "bigint" ? "big" : v))?.slice(0, 80));
    assert.equal(answer.error.status, 0);
    assert.equal(answer.error.code, "invalid_request");
  }
  assert.equal(calls.length, 0);
});

test("a page cannot choose the host or add a header: only path, method, body and auth are read", async () => {
  const { transport, calls } = await signedIn({ "GET /auth/me": () => json(200, {}) });
  await transport.send({ path: "/auth/me", auth: "session", headers: { Authorization: "Bearer page-made", Host: "evil.example" }, url: "https://evil.example/", baseUrl: "https://evil.example" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin, BASE);
  assert.equal(calls[0].headers.get("authorization"), "Bearer access-SECRET-1");
  assert.equal(calls[0].headers.has("host"), false);
});

test("the marketplace address: unset means off, https anywhere, http only for this machine", () => {
  for (const unset of [undefined, null, "", "   ", 42]) {
    assert.deepEqual(resolveMarketplaceBase(unset), { url: "", problem: "unset" });
  }
  assert.deepEqual(resolveMarketplaceBase(BASE), { url: BASE, problem: null });
  assert.deepEqual(resolveMarketplaceBase("https://market.example/api/v1/"), { url: "https://market.example", problem: null }, "https is accepted on any host");
  assert.deepEqual(resolveMarketplaceBase("http://127.0.0.1:8000"), { url: "http://127.0.0.1:8000", problem: null });
  assert.deepEqual(resolveMarketplaceBase("http://localhost:8000"), { url: "http://localhost:8000", problem: null });
  assert.deepEqual(resolveMarketplaceBase("http://[::1]:8000"), { url: "http://[::1]:8000", problem: null });
  for (const remote of ["http://market.example", "http://10.0.0.5:8000", "http://127.0.0.1.evil.example", "http://0.0.0.0:8000"]) {
    assert.deepEqual(resolveMarketplaceBase(remote), { url: "", problem: "insecure" }, remote);
  }
  for (const bad of ["ftp://market.example", "javascript:alert(1)", "market.example", "https://user:pw@market.example", "not a url", "file:///C:/x"]) {
    assert.deepEqual(resolveMarketplaceBase(bad), { url: "", problem: "invalid" }, bad);
  }
});

test("the address comes from the environment, then config/marketplace.json, then the build's address; a set value is never replaced", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-market-config-"));
  const file = path.join(dir, "marketplace.json");
  const local = "http://127.0.0.1:8000";
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file }), { url: "", problem: "unset" }, "no file, no variable, no build value");
  assert.deepEqual(configuredMarketplaceBase({ env: {} }), { url: "", problem: "unset" });

  // Source 3: only the build's recorded address, when nothing above is set.
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file, buildValue: local }), { url: local, problem: null }, "the build's address is the last source");
  assert.deepEqual(configuredMarketplaceBase({ env: {}, buildValue: "" }), { url: "", problem: "unset" }, "a build with the marketplace off records nothing");

  // Source 2 beats source 3.
  fs.writeFileSync(file, JSON.stringify({ marketplaceUrl: local }));
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file, buildValue: "https://build.example" }), { url: local, problem: null }, "the file beats the build");

  // Source 1 beats both.
  assert.deepEqual(
    configuredMarketplaceBase({ env: { MYTUTOROS_MARKETPLACE_URL: "http://127.0.0.1:9000" }, configPath: file, buildValue: "https://build.example" }),
    { url: "http://127.0.0.1:9000", problem: null },
    "the environment wins",
  );

  // A set value that is bad is refused, never replaced by a later source.
  assert.deepEqual(configuredMarketplaceBase({ env: { MYTUTOROS_MARKETPLACE_URL: "http://remote.example" }, configPath: file, buildValue: local }), { url: "", problem: "insecure" }, "a bad environment value does not fall back");
  fs.writeFileSync(file, JSON.stringify({ marketplaceUrl: "http://remote.example" }));
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file, buildValue: local }), { url: "", problem: "insecure" }, "a bad file value does not fall back to the build");
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file, buildValue: "ftp://build.example" }), { url: "", problem: "insecure" }, "a file value with no set cannot reach the build");

  // A malformed file is an unset source, so the build's address still applies.
  fs.writeFileSync(file, "{not json");
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file, buildValue: local }), { url: local, problem: null });
  assert.deepEqual(configuredMarketplaceBase({ env: {}, configPath: file }), { url: "", problem: "unset" });
});

test("a closed marketplace refuses activation with the named reason, and never touches the network", async () => {
  const cases = [
    ["unset", "marketplace_host_not_configured"],
    ["invalid", "marketplace_host_invalid"],
    ["insecure", "marketplace_host_insecure"],
  ];
  for (const [problem, reason] of cases) {
    const { transport, calls, logs } = setup({}, { base: { url: "", problem } });
    assert.deepEqual(transport.status(), { problem, reason }, `status names ${reason}`);
    for (const auth of ["none", "session", "refresh"]) {
      const path = auth === "refresh" ? "/auth/refresh" : "/auth/device/code";
      const answer = await transport.send({ path, method: "POST", body: {}, auth });
      assert.equal(answer.ok, false);
      assert.equal(answer.error.status, 0);
      assert.equal(answer.error.code, reason, `${problem} refuses with ${reason}`);
    }
    assert.equal(calls.length, 0, `${problem}: no request reaches the network`);
    assert.equal(logs.length, 0, `${problem}: nothing is logged for a refusal that is not a failure`);
  }
  // Unset is the default build: no value anywhere means no marketplace, named, not guessed.
  const unset = setup({}, { base: resolveMarketplaceBase("") });
  assert.deepEqual(unset.transport.status(), { problem: "unset", reason: "marketplace_host_not_configured" });
  assert.equal((await unset.transport.send({ path: "/auth/device/code", method: "POST", body: {}, auth: "none" })).error.code, "marketplace_host_not_configured");
  assert.equal(unset.calls.length, 0);
  // With an address the status is open, with no reason.
  assert.deepEqual(setup({}).transport.status(), { problem: null, reason: null });
});

/** A vault that counts every call: a closed marketplace must make none of them. */
function countingVault() {
  const calls = { available: 0, load: 0, save: 0, clear: 0 };
  return {
    calls,
    available: async () => { calls.available += 1; return true; },
    load: async () => { calls.load += 1; return null; },
    save: async () => { calls.save += 1; return true; },
    clear: async () => { calls.clear += 1; return true; },
  };
}

test("a closed marketplace never reads the vault: the refusal comes before any vault call", async () => {
  for (const problem of ["unset", "invalid", "insecure"]) {
    const vault = countingVault();
    const keeper = createSessionKeeper({ vault, log: () => {} });
    const transport = createMarketplaceTransport({
      base: { url: "", problem },
      keeper,
      fetchImpl: async () => { throw new Error("no network when closed"); },
      log: () => {},
    });
    for (const auth of ["none", "session", "refresh"]) {
      const path = auth === "refresh" ? "/auth/refresh" : "/auth/device/code";
      const answer = await transport.send({ path, method: "POST", body: {}, auth });
      assert.equal(answer.error.code, `marketplace_host_${problem === "unset" ? "not_configured" : problem}`, `${problem} ${auth}`);
    }
    assert.deepEqual(vault.calls, { available: 0, load: 0, save: 0, clear: 0 }, `${problem}: no vault call of any kind`);
  }
});

test("every transport channel serves the product origin and refuses any other sender without acting", async () => {
  const { transport, calls, logs } = await signedIn({ "GET /auth/me": () => json(200, { id: "acc_0004" }) });
  const registered = {};
  registerMarketplaceTransport({
    ipcMain: { handle: (channel, handler) => { registered[channel] = handler; } },
    transport,
    trustedOrigins: ORIGINS,
    log: line => logs.push(line),
  });
  assert.deepEqual(Object.keys(registered).sort(), Object.values(CHANNELS).sort());

  assert.deepEqual(await registered[CHANNELS.status](PRODUCT), { problem: null, reason: null });
  assert.deepEqual(await registered[CHANNELS.send](PRODUCT, { path: "/auth/me", auth: "session" }), { ok: true, status: 200, json: { id: "acc_0004" } });
  assert.equal(calls.length, 1);

  for (const frame of [STRANGER, { senderFrame: { url: "file:///C:/x.html" } }, { senderFrame: { url: "http://127.0.0.1:47011/" } }, { senderFrame: { url: "http://127.0.0.1:47010.evil.example/" } }, { senderFrame: null }, {}, null]) {
    assert.deepEqual(await registered[CHANNELS.status](frame), { problem: "unset", reason: "marketplace_host_not_configured" }, "a stranger sees the marketplace as off, by the same reason");
    const answer = await registered[CHANNELS.send](frame, { path: "/auth/me", auth: "session" });
    assert.equal(answer.ok, false);
    assert.equal(answer.error.code, "refused");
    assert.ok(!JSON.stringify(answer).includes("SECRET"));
  }
  assert.equal(calls.length, 1, "a refused sender never reaches the marketplace, and never uses the session");
  assert.ok(logs.some(line => line.includes("send refused (untrusted sender)")));
  for (const line of logs) assert.ok(!line.includes("SECRET") && !line.includes("/auth/me"), "refusals are logged without arguments");
});

// --------------------------------------------------------------------------- package bytes

const PACKAGE_BYTES = new TextEncoder().encode("PK-fake-coursepkg-bytes");
const packageDigest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

test("a package upload sends the bytes unchanged, with the digest main recomputed and the vault's bearer", async () => {
  const stored = { package_id: "pkg_0123456789abcdef", release_id: "rel-1", sha256: packageDigest(PACKAGE_BYTES), size_bytes: PACKAGE_BYTES.length, manifest: { format: "coursepkg" } };
  const { transport, calls } = await signedIn({ "PUT /releases/rel-1/package": () => json(201, stored) });
  const answer = await transport.send({
    path: "/releases/rel-1/package",
    method: "PUT",
    auth: "session",
    binaryBody: PACKAGE_BYTES,
    binarySha256: packageDigest(PACKAGE_BYTES),
    idempotencyKey: "publish-rel-1-v1",
  });

  assert.deepEqual(answer, { ok: true, status: 201, json: stored });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.toString(), `${BASE}/api/v1/releases/rel-1/package`);
  assert.deepEqual(calls[0].init.body, PACKAGE_BYTES, "the bytes cross unchanged");
  assert.equal(calls[0].headers.get("content-type"), "application/octet-stream");
  assert.equal(calls[0].headers.get("x-content-sha256"), packageDigest(PACKAGE_BYTES));
  assert.equal(calls[0].headers.get("idempotency-key"), "publish-rel-1-v1");
  assert.equal(calls[0].headers.get("authorization"), "Bearer access-SECRET-1");
  assert.equal(calls[0].init.credentials, "omit", "never a cookie jar");
  assert.ok(!JSON.stringify(answer).includes("SECRET"));
});

test("the page cannot name the digest header: a claimed digest that disagrees with the bytes is refused before the network", async () => {
  const { transport, calls } = await signedIn({});
  const answer = await transport.send({
    path: "/releases/rel-1/package",
    method: "PUT",
    auth: "session",
    binaryBody: PACKAGE_BYTES,
    binarySha256: "0".repeat(64),
    headers: { "X-Content-Sha256": "0".repeat(64), Authorization: "Bearer page-made" },
  });
  assert.deepEqual(answer, { ok: false, error: { status: 422, code: "bad_digest", message: "The package digest does not match its bytes.", retry_after: null } });
  assert.equal(calls.length, 0, "a digest mismatch never reaches the network");
});

test("an oversize package is refused under the contract's name, before the vault or the network", async () => {
  const { transport, calls } = await signedIn({});
  const answer = await transport.send({
    path: "/releases/rel-1/package",
    method: "PUT",
    auth: "session",
    binaryBody: new Uint8Array(MAX_BINARY_LENGTH + 1),
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error.status, 413);
  assert.equal(answer.error.code, "payload_too_large");
  assert.equal(calls.length, 0);
});

test("a closed marketplace refuses a package upload with the named reason, and never touches the vault", async () => {
  const vault = countingVault();
  const keeper = createSessionKeeper({ vault, log: () => {} });
  const transport = createMarketplaceTransport({
    base: { url: "", problem: "unset" },
    keeper,
    fetchImpl: async () => { throw new Error("no network when closed"); },
    log: () => {},
  });
  const answer = await transport.send({ path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES });
  assert.equal(answer.error.code, "marketplace_host_not_configured");
  assert.deepEqual(vault.calls, { available: 0, load: 0, save: 0, clear: 0 }, "no vault call of any kind");
});

test("a signed-out package upload answers no_session and makes no network call", async () => {
  const { transport, calls } = setup({});
  const answer = await transport.send({ path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES });
  assert.deepEqual(answer, { ok: false, error: { status: 401, code: "no_session", message: "You are not signed in to the marketplace.", retry_after: null } });
  assert.equal(calls.length, 0);
});

test("malformed package requests are refused as invalid, and nothing reaches the network", async () => {
  const { transport, calls } = await signedIn({});
  const refused = [
    { path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: "not-bytes" },
    { path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES, body: { x: 1 } },
    { path: "/releases/rel-1/package", method: "GET", auth: "session", binaryBody: PACKAGE_BYTES },
    { path: "/releases/rel-1/package", method: "PUT", auth: "refresh", binaryBody: PACKAGE_BYTES },
    { path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES, binarySha256: "XYZ" },
    { path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES, idempotencyKey: "has space" },
    { path: "/releases/rel-1/package", method: "PUT", auth: "session", binaryBody: PACKAGE_BYTES, expectBinary: "yes" },
  ];
  for (const request of refused) {
    const answer = await transport.send(request);
    assert.equal(answer.ok, false, JSON.stringify(request)?.slice(0, 80));
    assert.equal(answer.error.code, "invalid_request");
  }
  assert.equal(calls.length, 0);
});

test("a package download answers with bytes main read, capped, and a refusal still typed as JSON", async () => {
  const { transport, calls } = await signedIn({
    "GET /entitlements/ent-1/package": () => new Response(PACKAGE_BYTES, { status: 200, headers: { "Content-Type": "application/zip", "Set-Cookie": "sid=HEADER-SECRET" } }),
  });
  const answer = await transport.send({ path: "/entitlements/ent-1/package", auth: "session", expectBinary: true });
  assert.equal(answer.ok, true);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.bytes, PACKAGE_BYTES);
  assert.equal(calls[0].headers.get("authorization"), "Bearer access-SECRET-1");
  assert.equal(calls[0].init.credentials, "omit");
  assert.ok(!JSON.stringify({ ...answer, bytes: undefined }).includes("SECRET"), "no header value comes back");

  const refused = await signedIn({ "GET /entitlements/ent-1/package": () => json(403, { code: "forbidden", message: "This entitlement was revoked." }) });
  assert.deepEqual(await refused.transport.send({ path: "/entitlements/ent-1/package", auth: "session", expectBinary: true }), {
    ok: false,
    error: { status: 403, code: "forbidden", message: "This entitlement was revoked.", retry_after: null },
  });

  const oversize = await signedIn({ "GET /entitlements/ent-1/package": () => new Response(new Uint8Array(MAX_BINARY_LENGTH + 1), { status: 200 }) });
  const tooBig = await oversize.transport.send({ path: "/entitlements/ent-1/package", auth: "session", expectBinary: true });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.error.code, "payload_too_large");
});
