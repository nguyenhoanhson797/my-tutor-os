const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const os = require("node:os");

const MAIN = require.resolve("../src/main");

/**
 * What the refused-lock branch did during the last loadMain: its error box and quit, in order.
 */
const lockBranch = { events: [], title: "" };

/**
 * Load main.js against a fake Electron that never opens a window or runs bootstrap. The app's
 * single-instance lock is refused, which is the branch that quits immediately.
 */
function loadMain({ isPackaged }) {
  lockBranch.events.length = 0;
  lockBranch.title = "";
  const electron = {
    app: {
      isPackaged,
      requestSingleInstanceLock: () => false,
      quit: () => {
        lockBranch.events.push("quit");
      },
      whenReady: () => new Promise(() => {}),
      on: () => {},
      getVersion: () => "0.0.0",
      getPath: () => os.tmpdir(),
      setAppUserModelId: () => {},
    },
    BrowserWindow: class {},
    dialog: {
      showErrorBox: title => {
        lockBranch.events.push("errorBox");
        lockBranch.title = title;
      },
    },
    ipcMain: { handle: () => {}, on: () => {} },
    Menu: { buildFromTemplate: template => ({ template }) },
    safeStorage: {},
    session: {},
    shell: {},
  };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return electron;
    return load.call(this, request, ...rest);
  };
  try {
    delete require.cache[MAIN];
    return require(MAIN);
  } finally {
    Module._load = load;
  }
}

/** Every item of every top-level menu, one level down. */
function menuItems(main) {
  return main.buildMenu().template.flatMap(entry => entry.submenu || []);
}

function withDevTools(value, work) {
  const previous = process.env.MYTUTOROS_DEV_TOOLS;
  if (value === undefined) delete process.env.MYTUTOROS_DEV_TOOLS;
  else process.env.MYTUTOROS_DEV_TOOLS = value;
  try {
    return work();
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_DEV_TOOLS;
    else process.env.MYTUTOROS_DEV_TOOLS = previous;
  }
}

test("a second launch of the same profile says it is already open before it quits", () => {
  loadMain({ isPackaged: true });
  assert.deepEqual(lockBranch.events, ["errorBox", "quit"], "the second copy names itself before it quits");
  assert.equal(lockBranch.title, "MyTutorOS is already open");
});

test("a packaged build has no developer tools in its menu", () => {
  withDevTools(undefined, () => {
    const items = menuItems(loadMain({ isPackaged: true }));
    assert.ok(
      !items.some(item => item.label === "Open local mail inbox"),
      "a consumer build must not link to the local mail inbox",
    );
    assert.ok(
      !items.some(item => item.role === "toggleDevTools"),
      "a consumer build must not expose DevTools",
    );
  });
});

test("MYTUTOROS_DEV_TOOLS=1 puts both developer tools back", () => {
  withDevTools("1", () => {
    const items = menuItems(loadMain({ isPackaged: true }));
    assert.ok(
      items.some(item => item.label === "Open local mail inbox"),
      "the development flag restores the mail inbox link",
    );
    assert.ok(
      items.some(item => item.role === "toggleDevTools"),
      "the development flag restores the DevTools toggle",
    );
  });
});

test("an unpackaged app is a development build and keeps both", () => {
  withDevTools(undefined, () => {
    const items = menuItems(loadMain({ isPackaged: false }));
    assert.ok(items.some(item => item.label === "Open local mail inbox"));
    assert.ok(items.some(item => item.role === "toggleDevTools"));
  });
});
