const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const { CHANNEL, parseExternalUrl, registerExternalLinks } = require("../src/external-links");

test("http, https and mailto addresses are allowed and normalized", () => {
  const allowed = [
    ["https://mytutoros.com/privacy", "https://mytutoros.com/privacy"],
    ["http://127.0.0.1:47010/discover", "http://127.0.0.1:47010/discover"],
    ["mailto:support@mytutoros.com", "mailto:support@mytutoros.com"],
    ["HTTPS://Example.COM/Licence", "https://example.com/Licence"],
    ["  https://example.com/docs  ", "https://example.com/docs"],
  ];
  for (const [input, expected] of allowed) {
    assert.equal(parseExternalUrl(input), expected, `${input} should be allowed`);
  }
});

test("file, javascript, data and every other scheme are refused", () => {
  const denied = [
    "file:///C:/Windows/System32/notepad.exe",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "JavaScript:alert(document.cookie)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "chrome://settings",
    "about:blank",
    "ftp://example.com/file",
    "//evil.example/path",
    "not a url",
    "https://",
    "",
    "   ",
  ];
  for (const input of denied) {
    assert.equal(parseExternalUrl(input), null, `${input} should be refused`);
  }
});

test("non-string and oversized input are refused", () => {
  const denied = [null, undefined, 42, true, {}, [], ["https://example.com"], new URL("https://example.com")];
  for (const input of denied) {
    assert.equal(parseExternalUrl(input), null, `${String(input)} should be refused`);
  }
  assert.equal(parseExternalUrl(`https://example.com/${"a".repeat(2048)}`), null);
});

test("the main-process handler opens allowed links and never reaches the shell for denied ones", async () => {
  const opened = [];
  const logs = [];
  let handler = null;
  const ipcMain = { handle(channel, fn) { assert.equal(channel, CHANNEL); handler = fn; } };
  registerExternalLinks({
    ipcMain,
    shell: { openExternal: async url => opened.push(url) },
    log: line => logs.push(line),
  });
  assert.ok(handler, "the handler is registered once");

  assert.equal(await handler({}, "https://example.com/help"), true);
  assert.equal(await handler({}, "mailto:support@mytutoros.com"), true);
  assert.deepEqual(opened, ["https://example.com/help", "mailto:support@mytutoros.com"]);

  assert.equal(await handler({}, "file:///C:/Windows/System32/notepad.exe"), false);
  assert.equal(await handler({}, "javascript:alert(1)"), false);
  assert.equal(await handler({}, "data:text/html,hi"), false);
  assert.equal(await handler({}, 7), false);
  assert.equal(await handler({}, undefined), false);
  assert.deepEqual(opened, ["https://example.com/help", "mailto:support@mytutoros.com"]);

  assert.equal(logs.length, 5);
  for (const line of logs) {
    assert.ok(!line.includes("notepad") && !line.includes("javascript"), "a refused address is not logged");
  }
});

/** Load preload.js with a fake `electron` module and capture what it exposes. */
function loadPreload() {
  const exposed = {};
  const invocations = [];
  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld(name, value) {
        exposed[name] = value;
      },
    },
    ipcRenderer: {
      invoke(channel, url) {
        invocations.push({ channel, url });
        return Promise.resolve(true);
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return fakeElectron;
    return originalLoad.apply(this, arguments);
  };
  const preloadPath = require.resolve(path.join(__dirname, "..", "src", "preload.js"));
  try {
    delete require.cache[preloadPath];
    require(preloadPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[preloadPath];
  }
  return { exposed, invocations };
}

test("the preload exposes one object with openExternal and the two marketplace bridges, and nothing else", () => {
  const { exposed } = loadPreload();
  assert.deepEqual(Object.keys(exposed), ["mytutorosDesktop"]);
  assert.deepEqual(Object.keys(exposed.mytutorosDesktop), ["openExternal", "marketplaceTokens", "marketplaceTransport"]);
  assert.equal(typeof exposed.mytutorosDesktop.openExternal, "function");
  assert.deepEqual(Object.keys(exposed.mytutorosDesktop.marketplaceTokens), ["available", "load", "clear"]);
  assert.deepEqual(Object.keys(exposed.mytutorosDesktop.marketplaceTransport), ["status", "send"]);
  assert.ok(!("ipcRenderer" in exposed.mytutorosDesktop));
  assert.ok(!("require" in exposed.mytutorosDesktop));
});

test("the preload sends allowed addresses on the one channel and drops the rest", async () => {
  const { exposed, invocations } = loadPreload();
  const bridge = exposed.mytutorosDesktop;

  assert.equal(bridge.openExternal("https://example.com/help"), true);
  assert.deepEqual(invocations, [{ channel: CHANNEL, url: "https://example.com/help" }]);

  for (const denied of ["file:///C:/Windows/win.ini", "javascript:alert(1)", "data:text/html,hi", 42, {}]) {
    assert.equal(bridge.openExternal(denied), false);
  }
  assert.equal(invocations.length, 1, "a refused address never reaches the main process");

  bridge.openExternal("mailto:support@mytutoros.com");
  assert.deepEqual(invocations[1], { channel: CHANNEL, url: "mailto:support@mytutoros.com" });
});

test("the preload's marketplace bridges use the main process's channels, and the page cannot write a token", async () => {
  const { CHANNELS } = require("../src/marketplace-tokens");
  const transport = require("../src/marketplace-transport");
  const { exposed, invocations } = loadPreload();
  const tokens = exposed.mytutorosDesktop.marketplaceTokens;
  const market = exposed.mytutorosDesktop.marketplaceTransport;

  await tokens.available();
  await tokens.load();
  await tokens.clear();
  await market.status();
  assert.deepEqual(
    invocations.map(call => call.channel),
    [CHANNELS.available, CHANNELS.load, CHANNELS.clear, transport.CHANNELS.status],
  );
  assert.equal("save" in tokens, false, "there is no save: the page never holds a token to write");
  assert.deepEqual(Object.keys(CHANNELS).sort(), ["available", "clear", "load"]);
});

test("the preload forwards only path, method, body and auth, and refuses a request main would not read", async () => {
  const transport = require("../src/marketplace-transport");
  const { exposed, invocations } = loadPreload();
  const market = exposed.mytutorosDesktop.marketplaceTransport;

  await market.send({
    path: "/auth/me",
    method: "GET",
    auth: "session",
    // None of these may ever reach main: a header, a host, a token.
    headers: { Authorization: "Bearer page-made" },
    url: "https://evil.example/",
    token: "page-made",
  });
  assert.deepEqual(invocations, [
    { channel: transport.CHANNELS.send, url: { path: "/auth/me", method: "GET", body: undefined, auth: "session" } },
  ]);

  for (const bad of [undefined, null, "GET /auth/me", { path: "/x" }, { path: "/x", auth: "bearer" }, { path: 3, auth: "none" }]) {
    const answer = await market.send(bad);
    assert.equal(answer.ok, false);
    assert.equal(answer.error.status, 0);
  }
  assert.equal(invocations.length, 1, "a malformed request never reaches the main process");
});

test("the preload forwards a package operation's bytes and flags, and nothing else", async () => {
  const transport = require("../src/marketplace-transport");
  const { exposed, invocations } = loadPreload();
  const market = exposed.mytutorosDesktop.marketplaceTransport;
  const bytes = new Uint8Array([80, 75, 3, 4]);

  await market.send({
    path: "/releases/rel-1/package",
    method: "PUT",
    auth: "session",
    binaryBody: bytes,
    binarySha256: "a".repeat(64),
    idempotencyKey: "publish-rel-1",
    expectBinary: true,
    headers: { Authorization: "Bearer page-made" },
    token: "page-made",
  });
  assert.deepEqual(invocations, [
    {
      channel: transport.CHANNELS.send,
      url: {
        path: "/releases/rel-1/package",
        method: "PUT",
        body: undefined,
        auth: "session",
        binaryBody: bytes,
        binarySha256: "a".repeat(64),
        idempotencyKey: "publish-rel-1",
        expectBinary: true,
      },
    },
  ]);
});
