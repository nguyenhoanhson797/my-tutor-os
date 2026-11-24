/**
 * MyTutorOS desktop shell.
 *
 * A normal desktop app: clicking the icon creates or opens the device home, shows the brand
 * splash while the local services start, then loads the web app. The setup window is used only
 * for a passphrase-protected home that needs unlocking. Docker is managed by the shell; the
 * user never runs compose. Quitting stops the stack and removes the decrypted runtime.
 */

const { app, BrowserWindow, dialog, ipcMain, Menu, shell, safeStorage } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const homeModule = require("./home");
const deviceModule = require("./device");
const services = require("./services");
const settingsModule = require("./settings");
const signinModule = require("./signin");
const updateModule = require("./update");
const vault = require("./vault");

const LOG_LIMIT = 400;
if (process.env.MYTUTOROS_USER_DATA) {
  app.setPath("userData", path.resolve(process.env.MYTUTOROS_USER_DATA));
}
let settings = null;
let launcherWindow = null;
let appWindow = null;
let signinWindow = null;
let signinSettings = null;
let deviceRuntime = null;
let runtime = { running: false, starting: false, runtimeDir: null, logs: [] };
let quitting = false;

function launcherFile() {
  return path.join(__dirname, "renderer", "index.html");
}

function iconPath() {
  // Packaged under app.asar/src/assets by the `files: src/**/*` rule.
  return path.join(__dirname, "assets", "icon.png");
}

/** DPAPI-backed secret storage for the SMTP password and the Google client secret. */
function secretBox() {
  const available = () => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  };
  return {
    available,
    encrypt: value => safeStorage.encryptString(value).toString("base64"),
    decrypt: value => safeStorage.decryptString(Buffer.from(value, "base64")),
  };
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
    const stamped = `${new Date().toISOString()} ${text}\n`;
    if (fs.existsSync(logsDir)) fs.appendFileSync(path.join(logsDir, "desktop.log"), stamped, "utf8");
  } catch {
    // Logging must never stop the shell.
  }
}

function runtimeMode() {
  return settings && settings.runtime === "compose" ? "compose" : "device";
}

function homeState() {
  const home = settings.home;
  const backend = runtimeMode();
  const exists = fs.existsSync(home);
  let manifest = null;
  let locked = false;
  let problems = [];
  if (exists) {
    try {
      manifest = backend === "device" ? deviceModule.readManifest(home) : homeModule.readManifest(home);
      locked = manifest.secrets === "passphrase";
      problems = backend === "device" ? deviceModule.problems(home) : homeModule.problems(home);
    } catch (error) {
      problems = [error.message];
    }
  }
  let compose = null;
  let composeError = "";
  if (backend === "compose") {
    try {
      compose = composeFile();
    } catch (error) {
      composeError = error.message;
    }
  }
  const docker =
    backend === "device"
      ? { available: true, detail: "Device runtime (SQLite, no Docker)" }
      : services.dockerStatus();
  const images = backend === "device" ? true : services.imagesPresent();
  return {
    version: app.getVersion(),
    backend,
    home,
    initialized: Boolean(manifest),
    locked,
    manifest,
    problems,
    compose,
    composeError,
    docker,
    images,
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
    const backend = runtimeMode();
    const locked = vault.isLocked(settings.home);
    let runtimeDir = null;
    if (locked) {
      runtimeDir = vault.unlockHome(settings.home, passphrase);
      runtime.runtimeDir = runtimeDir;
      appendLog("home unlocked for this run");
    }
    const { configDir, secretsDir } = configPaths(runtimeDir);
    let result;
    if (backend === "device") {
      appendLog("starting the device runtime (no Docker)");
      deviceRuntime = deviceModule.createRuntime({
        home: settings.home,
        runtimeDir,
        onLine: appendLog,
        signin: signinSettings,
      });
      result = await deviceRuntime.up();
    } else {
      appendLog("starting the local services");
      result = await services.up(settings.home, {
        composeFile: composeFile(),
        configDir,
        secretsDir,
        build,
        onLine: appendLog,
      });
    }
    runtime.running = true;
    appendLog(`web ready at ${result.webUrl}`);
    await openApp(result.webUrl);
    return homeState();
  } catch (error) {
    if (deviceRuntime) {
      await deviceRuntime.down();
      deviceRuntime = null;
    }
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
  if (!runtime.running && !runtime.starting) return homeState();
  const backend = runtimeMode();
  try {
    if (backend === "device") {
      appendLog("stopping the device runtime");
      if (deviceRuntime) await deviceRuntime.down();
      deviceRuntime = null;
    } else {
      const { configDir, secretsDir } = configPaths(runtime.runtimeDir);
      appendLog("stopping the local services");
      await services.down(settings.home, {
        composeFile: composeFile(),
        configDir,
        secretsDir,
        onLine: appendLog,
      });
    }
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

function ensureAppWindow() {
  if (appWindow && !appWindow.isDestroyed()) return appWindow;
  const window = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#0b1220",
    title: "MyTutorOS",
    icon: iconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.on("closed", () => {
    if (appWindow === window) appWindow = null;
  });
  appWindow = window;
  return window;
}

function showWindow(window) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  // `ready-to-show` normally fires first; showing after the load also covers machines where
  // the first paint is delayed, so the icon click never leaves an invisible window running.
  window.show();
  window.focus();
}

async function showSplash() {
  const window = ensureAppWindow();
  await window.loadFile(path.join(__dirname, "renderer", "splash.html"));
  showWindow(window);
}

async function openApp(url) {
  if (quitting) return;
  const window = ensureAppWindow();
  await window.loadURL(url);
  showWindow(window);
  if (launcherWindow && !launcherWindow.isDestroyed()) launcherWindow.minimize();
}

async function showFatal(detail) {
  if (appWindow && !appWindow.isDestroyed()) appWindow.destroy();
  const result = await dialog.showMessageBox({
    type: "error",
    title: "MyTutorOS",
    message: "MyTutorOS could not start",
    detail,
    buttons: ["Open data folder", "Open logs", "Quit"],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (result.response === 0) await shell.openPath(settings.home);
  if (result.response === 1) await shell.openPath(path.join(settings.home, "logs"));
  app.quit();
}

async function bootstrap() {
  settings = settingsModule.loadSettings(app.getPath("userData"));
  signinSettings = signinModule.load(app.getPath("userData"), secretBox());
  // A crash must not leave decrypted secrets behind.
  vault.clearRuntime(path.join(settings.home, "runtime"));
  registerIpc();
  Menu.setApplicationMenu(buildMenu());

  const backend = runtimeMode();
  let state = homeState();
  // A normal desktop app: first launch creates the home with no setup screen.
  if (!state.locked && !state.initialized) {
    try {
      if (backend === "device") deviceModule.initHome(settings.home);
      else homeModule.initHome(settings.home);
      state = homeState();
    } catch (error) {
      await showFatal(`Could not create the data folder at ${settings.home}.\n\n${error.message}`);
      return;
    }
  }
  if (state.locked) {
    // Passphrase-protected homes are the only case that needs an unlock screen.
    createLauncher();
    return;
  }
  if (!state.initialized || state.problems.length > 0) {
    await showFatal(
      `The data folder at ${settings.home} is not usable.\n\n${
        state.problems.join("\n") || "no home manifest"
      }`,
    );
    return;
  }
  if (backend === "compose" && !state.images) {
    await showFatal(
      "The compose runtime is selected but its images are not built. Run `docker compose build` or switch to the device runtime.",
    );
    return;
  }
  try {
    // Show the brand splash at once; starting the local services takes a few seconds.
    await showSplash();
  } catch (error) {
    appendLog(`splash failed: ${error.message}`);
  }
  try {
    // Clicking the desktop icon goes straight to the app, not the launcher.
    await startRuntime({ build: false });
    void maybePromptSignin();
    // Support and testing can ask for the settings window directly.
    if (process.argv.includes("--signin-settings")) createSigninWindow();
  } catch (error) {
    await showFatal(
      `MyTutorOS could not start.\n\n${error.message}\n\nLogs: ${path.join(
        settings.home,
        "logs",
        "desktop.log",
      )}`,
    );
  }
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: "Runtime",
      submenu: [
        {
          label: "Sign-in settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => createSigninWindow(),
        },
        { type: "separator" },
        {
          label: "Open data folder",
          click: () => shell.openPath(settings.home),
        },
        {
          label: "Open logs",
          click: () => shell.openPath(path.join(settings.home, "logs")),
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
    icon: iconPath(),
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

function signinView() {
  return {
    ...signinModule.view(signinSettings, { safeStorage: secretBox().available() }),
    redirectUri: `${deviceModule.WEB_URL}/api/v1/auth/google/callback`,
  };
}

function createSigninWindow() {
  if (signinWindow && !signinWindow.isDestroyed()) {
    signinWindow.show();
    signinWindow.focus();
    return signinWindow;
  }
  signinWindow = new BrowserWindow({
    width: 760,
    height: 880,
    minWidth: 680,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#0b1220",
    title: "MyTutorOS sign-in settings",
    icon: iconPath(),
    parent: appWindow && !appWindow.isDestroyed() ? appWindow : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  signinWindow.once("ready-to-show", () => signinWindow.show());
  signinWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  signinWindow.on("closed", () => {
    signinWindow = null;
  });
  void signinWindow.loadFile(path.join(__dirname, "renderer", "signin.html"));
  return signinWindow;
}

/**
 * Persist the settings and, when the app is already running, restart the local services so the
 * new SMTP and Google values reach the API. The splash covers the restart.
 */
async function applySignin(values) {
  signinSettings = signinModule.save(app.getPath("userData"), values, secretBox());
  if (runtime.running || runtime.starting) {
    appendLog("restarting the local services for new sign-in settings");
    try {
      await showSplash();
      await stopRuntime();
      await startRuntime({ build: false });
    } catch (error) {
      appendLog(`sign-in settings restart failed: ${error.message}`);
      throw error;
    }
  }
  return signinView();
}

/** A one-time, dismissible prompt so the feature is discoverable without a visible menu bar. */
async function maybePromptSignin() {
  if (!signinSettings || signinModule.configured(signinSettings) || signinSettings.promptDismissed) return;
  if (runtimeMode() !== "device") return;
  if (!appWindow || appWindow.isDestroyed()) return;
  const result = await dialog.showMessageBox(appWindow, {
    type: "info",
    title: "MyTutorOS",
    message: "Use real accounts?",
    detail:
      "You can send verification email and let people continue with Google. Add an SMTP account and a Google OAuth client in the sign-in settings; until then new local accounts are verified at sign-up.",
    buttons: ["Open sign-in settings", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response === 0) {
    createSigninWindow();
    return;
  }
  signinSettings = signinModule.save(
    app.getPath("userData"),
    { ...signinSettings, promptDismissed: true },
    secretBox(),
  );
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
      if (runtimeMode() === "device") {
        deviceModule.initHome(settings.home);
      } else {
        homeModule.initHome(settings.home);
      }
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
    if (!runtime.running) return { ok: false, error: "The runtime is not running." };
    await openApp(runtimeMode() === "device" ? deviceModule.WEB_URL : services.WEB_URL);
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
  ipcMain.handle("signin:get", () => signinView());
  ipcMain.handle("signin:save", async (_event, values = {}) => {
    try {
      return { ok: true, view: await applySignin(values) };
    } catch (error) {
      return { ok: false, error: error.message, view: signinView() };
    }
  });
  ipcMain.handle("signin:close", () => {
    if (signinWindow && !signinWindow.isDestroyed()) signinWindow.close();
    return true;
  });
}

async function smokeTest() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-desktop-smoke-"));
  const home = path.join(temp, "home");
  const deviceHome = path.join(temp, "device-home");
  const checks = [];
  try {
    const manifest = homeModule.initHome(home);
    checks.push(["init", manifest.schema === 1 && homeModule.problems(home).length === 0]);
    vault.lockHome(home, "smoke-test-passphrase");
    checks.push(["lock", vault.isLocked(home) && !fs.existsSync(path.join(home, "config", ".env"))]);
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

    const deviceManifest = deviceModule.initHome(deviceHome);
    checks.push([
      "device init",
      deviceManifest.schema === 1 &&
        deviceManifest.kind === "mytutoros-device-home" &&
        deviceModule.problems(deviceHome).length === 0,
    ]);
    vault.lockHome(deviceHome, "smoke-test-passphrase");
    checks.push([
      "device lock",
      vault.isLocked(deviceHome) &&
        !fs.existsSync(path.join(deviceHome, "config", ".env")) &&
        !fs.existsSync(path.join(deviceHome, "agent", "config", ".env")) &&
        fs.existsSync(path.join(deviceHome, "agent", "config", ".env.vault")),
    ]);
    const deviceRuntime = vault.unlockHome(deviceHome, "smoke-test-passphrase");
    const env = deviceModule.processEnv(deviceHome, {
      configDir: path.join(deviceRuntime, "config"),
      secretsDir: path.join(deviceRuntime, "secrets"),
    });
    checks.push([
      "device env",
      env.api.DATA_HOME === "device" &&
        env.api.AGENT_PUBLIC_KEYS.includes("BEGIN PUBLIC KEY") &&
        env.agent.DATA_HOME === "device" &&
        env.agent.AGENT_JWT_PRIVATE_KEY.includes("BEGIN PRIVATE KEY"),
    ]);
    vault.clearRuntime(deviceRuntime);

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
      const target = appWindow && !appWindow.isDestroyed() ? appWindow : launcherWindow;
      if (!target || target.isDestroyed()) return;
      if (target.isMinimized()) target.restore();
      target.show();
      target.focus();
    });

    app.whenReady().then(() => {
      if (process.platform === "win32") app.setAppUserModelId("os.mytutoros.desktop");
      void bootstrap();
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && runtime.running) {
        void openApp(runtimeMode() === "device" ? deviceModule.WEB_URL : services.WEB_URL);
      }
    });

    app.on("before-quit", event => {
      if (quitting || (!runtime.running && !runtime.starting)) return;
      event.preventDefault();
      quitting = true;
      void stopRuntime().finally(() => app.quit());
    });
  }
}
