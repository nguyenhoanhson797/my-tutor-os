const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const runtimes = require("../src/runtimes");

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-runtimes-test-"));
}

function touch(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "", "utf8");
}

test("a bundled Python wins over the checkout venv", () => {
  const root = tempRoot();
  const hub = tempRoot();
  try {
    const python = path.join(root, "python", process.platform === "win32" ? "python.exe" : path.join("bin", "python3"));
    touch(python);
    touch(
      path.join(
        hub,
        "mytutoros-api",
        ".venv",
        process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python"),
      ),
    );
    delete process.env.MYTUTOROS_API_PYTHON;
    assert.equal(runtimes.pythonFor("api", { runtimeRoot: root, hub }), python);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(hub, { recursive: true, force: true });
  }
});

test("pythonFor keeps the explicit environment override", () => {
  process.env.MYTUTOROS_AGENT_PYTHON = "C:\\custom\\python.exe";
  try {
    assert.equal(runtimes.pythonFor("agent", { runtimeRoot: tempRoot(), hub: tempRoot() }), "C:\\custom\\python.exe");
  } finally {
    delete process.env.MYTUTOROS_AGENT_PYTHON;
  }
});

test("the staged web build runs through Electron-as-Node", () => {
  const root = tempRoot();
  try {
    const web = path.join(root, "web", "server.js");
    touch(web);
    delete process.env.MYTUTOROS_WEB_COMMAND;
    const command = runtimes.webCommand({
      runtimeRoot: root,
      hub: root,
      execPath: path.join(root, "Electron.exe"),
    });
    assert.equal(command.command, path.join(root, "Electron.exe"));
    assert.deepEqual(command.args, [web]);
    assert.equal(command.cwd, path.dirname(web));
    assert.equal(command.env.ELECTRON_RUN_AS_NODE, "1");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the packaged app executable is used as Node when Electron mode is explicit", () => {
  const root = tempRoot();
  try {
    const web = path.join(root, "web", "server.js");
    touch(web);
    const appExe = path.join(root, "MyTutorOS.exe");
    delete process.env.MYTUTOROS_NODE;
    const command = runtimes.webCommand({
      runtimeRoot: root,
      hub: root,
      execPath: appExe,
      electronNode: true,
    });
    assert.equal(command.command, appExe);
    assert.equal(command.env.ELECTRON_RUN_AS_NODE, "1");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a bundled Node is used without the Electron flag", () => {
  const root = tempRoot();
  try {
    const node = path.join(root, "node", process.platform === "win32" ? "node.exe" : path.join("bin", "node"));
    const web = path.join(root, "web", "server.js");
    touch(node);
    touch(web);
    delete process.env.MYTUTOROS_NODE;
    const command = runtimes.webCommand({ runtimeRoot: root, hub: root, execPath: "/ignored/Electron.exe" });
    assert.equal(command.command, node);
    assert.deepEqual(command.env, {});
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("webCommand reports a missing build clearly", () => {
  const root = tempRoot();
  try {
    delete process.env.MYTUTOROS_WEB_COMMAND;
    assert.throws(
      () => runtimes.webCommand({ runtimeRoot: root, hub: root, execPath: process.execPath }),
      /no production build/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("runtimeRoot ignores the device/compose selector and honors the staged directory", () => {
  const previous = process.env.MYTUTOROS_RUNTIME;
  const previousDir = process.env.MYTUTOROS_RUNTIME_DIR;
  try {
    process.env.MYTUTOROS_RUNTIME = "compose";
    delete process.env.MYTUTOROS_RUNTIME_DIR;
    const root = runtimes.runtimeRoot({ resourcesPath: null, here: path.join(__dirname, "..", "src") });
    assert.equal(root, path.join(__dirname, "..", "runtime"));

    process.env.MYTUTOROS_RUNTIME_DIR = path.join(__dirname, "..", "staged-runtime");
    assert.equal(
      runtimes.runtimeRoot({ resourcesPath: null }),
      path.join(__dirname, "..", "staged-runtime"),
    );
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_RUNTIME;
    else process.env.MYTUTOROS_RUNTIME = previous;
    if (previousDir === undefined) delete process.env.MYTUTOROS_RUNTIME_DIR;
    else process.env.MYTUTOROS_RUNTIME_DIR = previousDir;
  }
});

test("the Agent declares every package its device runtime imports", () => {
  // The installer installs exactly what the pyprojects declare. A clean-install run
  // failed with `ModuleNotFoundError: langgraph.checkpoint.sqlite` because the SQLite
  // saver was present in the checkout venv but undeclared; keep it declared.
  const pyproject = path.join(__dirname, "..", "..", "mytutoros-agent", "pyproject.toml");
  const text = fs.readFileSync(pyproject, "utf8");
  for (const name of ["langgraph-checkpoint-sqlite", "aiosqlite"]) {
    assert.ok(text.includes(`"${name}`), `${name} must be declared in mytutoros-agent/pyproject.toml`);
  }
});
