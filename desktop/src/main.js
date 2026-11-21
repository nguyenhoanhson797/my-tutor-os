/**
 * MyTutorOS desktop shell.
 *
 * One window: create or unlock a device home, start the local services, then show the web
 * app. The launcher stays reachable from the Runtime menu. Docker is managed by the shell;
 * the user never runs compose. Quitting stops the stack and removes the decrypted runtime.
 */

const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const homeModule = require("./home");
const services = require("./services");
const settingsModule = require("./settings");
const updateModule = require("./update");
const vault = require("./vault");

const LOG_LIMIT = 400;
if (process.env.MYTUTOROS_USER_DATA) {
  app.setPath("userData", path.resolve(process.env.MYTUTOROS_USER_DATA));
}
let settings = null;
let launcherWindow = null;
let appWindow = null;
let runtime = { running: false, starting: false, runtimeDir: null, logs: [] };
let quitting = false;

function launcherFile() {
  return path.join(__dirname, "renderer", "index.html");
}

function composeFile() {
  return services.resolveComposeFile({ resourcesPath: process.resourcesPath, here: __dirname });
}

function send(channel, payload) {
  if (launcherWindow && !launcherWindow.isDestroyed()) launcherWindow.webContents.send(channel, payload);
}

function appendLog(line) {
  const text = String(line || "").trimEnd();
  if (!text) return;
  runtime.logs.push(text);
  if (runtime.logs.length > LOG_LIMIT) runtime.logs.splice(0, runtime.logs.length - LOG_LIMIT);
  send("runtime:log", text);
  try {
    const logsDir = path.join(settings.home, "logs");
    if (fs.existsSync(logsDir)) fs.appendFileSync(path.join(logsDir, "desktop.log"), `${text}\n`, "utf8");
  } catch {
    // Logging must never stop the launcher.
  }
}

function homeState() {
  const home = settings.home;
  const exists = fs.existsSync(home);
  let manifest = null;
  let locked = false;
  let problems = [];
  if (exists) {
    try {
      manifest = homeModule.readManifest(home);
      locked = manifest.secrets === "passphrase";
      problems = homeModule.problems(home);
    } catch (error) {
      problems = [error.message];
    }
  }
  let compose = null;
  let composeError = "";
  try {
    compose = composeFile();
  } catch (error) {
    composeError = error.message;
  }
  return {
    version: app.getVersion(),
    home,
    initialized: Boolean(manifest),
    locked,
    manifest,
    problems,
    compose,
    composeError,
    docker: services.dockerStatus(),
    images: services.imagesPresent(),
    running: runtime.running,
    starting: runtime.starting,
    logs: runtime.logs.slice(-80),
    updateUrl: settings.updateUrl,
  };
}

function configPaths(forRuntime) {
  if (forRuntime) {
    return {
      configDir: path.join(forRuntime, "config"),
      secretsDir: path.join(forRuntime, "secrets"),
    };
  }
  return {
    configDir: path.join(settings.home, "config"),
    secretsDir: path.join(settings.home, "secrets"),
  };
}

async function startRuntime({ passphrase, build = true } = {}) {
  if (runtime.running || runtime.starting) return homeState();
  runtime.starting = true;
  send("runtime:state", homeState());
  try {
    const locked = homeModule.isLocked(settings.home);
    let runtimeDir = null;
    if (locked) {
      runtimeDir = vault.unlockHome(settings.home, passphrase);
      runtime.runtimeDir = runtimeDir;
      appendLog("home unlocked for this run");
    }
    const { configDir, secretsDir } = configPaths(runtimeDir);
    appendLog("starting the local services");
    const result = await services.up(settings.home, {
      composeFile: composeFile(),
      configDir,
      secretsDir,
      build,
      onLine: appendLog,
    });
    runtime.running = true;
    appendLog(`web ready at ${result.webUrl}`);
    await openApp(result.webUrl);
    return homeState();
  } catch (error) {
    vault.clearRuntime(runtime.runtimeDir);
    runtime.runtimeDir = null;
    runtime.running = false;
    appendLog(`start failed: ${error.message}`);
    throw error;
  } finally {
    runtime.starting = false;
    send("runtime:state", homeState());
  }
}

async function stopRuntime() {
  if (appWindow && !appWindow.isDestroyed()) appWindow.close();
  showLauncher();
  if (!runtime.running && !runtime.starting) return homeState();
  try {
    const { configDir, secretsDir } = configPaths(runtime.runtimeDir);
    appendLog("stopping the local services");
    await services.down(settings.home, {
      composeFile: composeFile(),
      configDir,
      secretsDir,
      onLine: appendLog,
    });
  } catch (error) {
    appendLog(`stop failed: ${error.message}`);
  } finally {
    vault.clearRuntime(runtime.runtimeDir);
    runtime.runtimeDir = null;
    runtime.running = false;
    runtime.starting = false;
    send("runtime:state", homeState());
  }
  return homeState();
}

function showLauncher() {
  if (!launcherWindow || launcherWindow.isDestroyed()) {
    createLauncher();
    return;
  }
  if (launcherWindow.isMinimized()) launcherWindow.restore();
  launcherWindow.show();
  launcherWindow.focus();
}

async function openApp(url) {
  if (appWindow && !appWindow.isDestroyed()) {
    await appWindow.loadURL(url);
    appWindow.show();
    return;
  }
  appWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: "#0b1220",
    title: "MyTutorOS",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  appWindow.once("ready-to-show", () => appWindow.show());
  appWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  await appWindow.loadURL(url);
  if (launcherWindow && !launcherWindow.isDestroyed()) launcherWindow.minimize();
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: "Runtime",
      submenu: [
        { label: "Show launcher", click: showLauncher },
        {
          label: "Open data folder",
          click: () => shell.openPath(settings.home),
        },
        {
          label: "Stop services",
          click: () => void stopRuntime(),
        },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Check for updates",
          click: async () => {
            const result = await updateModule.checkForUpdate({
              currentVersion: app.getVersion(),
              url: settings.updateUrl,
            });
            send("update:result", result);
          },
        },
        {
          label: "About",
          click: () => {
            void dialog.showMessageBox({
              type: "info",
              title: "MyTutorOS",
              message: `MyTutorOS ${app.getVersion()}`,
              detail: `Data home: ${settings.home}`,
            });
          },
        },
      ],
    },
    { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }] },
  ]);
}

function createLauncher() {
  launcherWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 920,
    minHeight: 640,
    show: false,
    backgroundColor: "#0b1220",
    title: "MyTutorOS",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  launcherWindow.once("ready-to-show", () => launcherWindow.show());
  launcherWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void launcherWindow.loadFile(launcherFile());
}

function registerIpc() {
  ipcMain.handle("desktop:state", () => homeState());
  ipcMain.handle("desktop:choose-home", async () => {
    const result = await dialog.showOpenDialog(launcherWindow, {
      title: "Choose a data home folder",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: settings.home,
    });
    if (!result.canceled && result.filePaths[0]) {
      settings = settingsModule.saveSettings(app.getPath("userData"), { ...settings, home: result.filePaths[0] });
    }
    return homeState();
  });
  ipcMain.handle("desktop:init", (_event, { passphrase } = {}) => {
    try {
      homeModule.initHome(settings.home);
      if (passphrase) vault.lockHome(settings.home, passphrase);
      appendLog(`home created at ${settings.home}`);
      return { ok: true, state: homeState() };
    } catch (error) {
      return { ok: false, error: error.message, state: homeState() };
    }
  });
  ipcMain.handle("desktop:start", async (_event, { passphrase, build } = {}) => {
    try {
      return { ok: true, state: await startRuntime({ passphrase, build: build !== false }) };
    } catch (error) {
      return { ok: false, error: error.message, state: homeState() };
    }
  });
  ipcMain.handle("desktop:stop", async () => ({ ok: true, state: await stopRuntime() }));
  ipcMain.handle("desktop:launcher", () => {
    showLauncher();
    return homeState();
  });
  ipcMain.handle("desktop:show-app", async () => {
    if (!runtime.running) return { ok: false, error: "The services are not running." };
    await openApp(services.WEB_URL);
    return { ok: true };
  });
  ipcMain.handle("desktop:open-home", async () => {
    if (fs.existsSync(settings.home)) await shell.openPath(settings.home);
    return true;
  });
  ipcMain.handle("desktop:update-check", async () => {
    const result = await updateModule.checkForUpdate({
      currentVersion: app.getVersion(),
      url: settings.updateUrl,
    });
    send("update:result", result);
    return result;
  });
  ipcMain.handle("desktop:set-update-url", (_event, { url } = {}) => {
    settings = settingsModule.saveSettings(app.getPath("userData"), { ...settings, updateUrl: url || "" });
    return homeState();
  });
}

async function smokeTest() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-desktop-smoke-"));
  const home = path.join(temp, "home");
  const checks = [];
  try {
    const manifest = homeModule.initHome(home);
    checks.push(["init", manifest.schema === 1 && homeModule.problems(home).length === 0]);
    vault.lockHome(home, "smoke-test-passphrase");
    checks.push(["lock", homeModule.isLocked(home) && !fs.existsSync(path.join(home, "config", ".env"))]);
    let wrongRejected = false;
    try {
      vault.unlockHome(home, "wrong-passphrase");
    } catch {
      wrongRejected = true;
    }
    checks.push(["wrong passphrase rejected", wrongRejected]);
    const runtimeDir = vault.unlockHome(home, "smoke-test-passphrase");
    checks.push(["unlock", fs.existsSync(path.join(runtimeDir, "config", ".env"))]);
    vault.clearRuntime(runtimeDir);
    checks.push(["runtime cleared", !fs.existsSync(runtimeDir)]);
    checks.push(["version compare", updateModule.compareVersions("0.2.0", "0.1.0") === 1]);
    checks.push(["compose env", Object.keys(homeModule.composeEnv(home, composeFile())).length === 7]);
    const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
    console.log(JSON.stringify({ smoke: failed.length ? "failed" : "passed", checks, failed }));
    app.exit(failed.length ? 1 : 0);
  } catch (error) {
    console.error(JSON.stringify({ smoke: "failed", error: error.message }));
    app.exit(1);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv.includes("--smoke-test")) {
  app.whenReady().then(smokeTest);
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (launcherWindow) {
        if (launcherWindow.isMinimized()) launcherWindow.restore();
        launcherWindow.show();
        launcherWindow.focus();
      }
    });

    app.whenReady().then(() => {
      settings = settingsModule.loadSettings(app.getPath("userData"));
      // A crash must not leave decrypted secrets behind.
      vault.clearRuntime(path.join(settings.home, "runtime"));
      registerIpc();
      Menu.setApplicationMenu(buildMenu());
      createLauncher();
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createLauncher();
    });

    app.on("before-quit", event => {
      if (quitting || (!runtime.running && !runtime.starting)) return;
      event.preventDefault();
      void stopRuntime().finally(() => {
        quitting = true;
        app.quit();
      });
    });
  }
}
