/**
 * MyTutorOS desktop: the monolith (API, worker, production web app, PostgreSQL, a local mail inbox)
 * running on this Windows account, with self-updates from the release feed.
 *
 * Clicking the icon creates the data home on the first run, shows the brand splash while the local
 * stack starts, then opens the web app. Quitting stops the stack. An update is offered on start and
 * from Help > Check for updates; it is installed only after the stack has stopped.
 */

const { app, BrowserWindow, dialog, Menu, safeStorage, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const config = require("./config");
const backupModule = require("./backup");
const homeModule = require("./home");
const secretsModule = require("./secrets");
const settingsModule = require("./settings");
const runtimesModule = require("./runtimes");
const updateModule = require("./update");
const { MonolithRuntime } = require("./monolith");

const APP_TITLE = "MyTutorOS";
const UPDATE_CHECK_DELAY_MS = 8000;

let settings = null;
let homePath = null;
let secrets = null;
let secretsEncrypted = false;
let runtime = null;
let paths = null;
let appWindow = null;
let quitting = false;
let stopping = null;
let updateCheckManual = false;
let backupBusy = false;
let stackBusy = false;

function iconPath() {
  // The window and taskbar use the PNG; Windows itself (exe, shortcuts) uses assets/icon.ico. Both
  // are packaged through electron-builder's `files` list, so they exist inside app.asar.
  const png = path.join(__dirname, "assets", "icon.png");
  return fs.existsSync(png) ? png : path.join(__dirname, "assets", "icon.ico");
}

/** DPAPI-backed encryption for the per-home secrets (Electron's async safeStorage API). */
function secretBox() {
  return {
    available: async () => {
      try {
        return await safeStorage.isAsyncEncryptionAvailable();
      } catch {
        return false;
      }
    },
    encrypt: async value => (await safeStorage.encryptStringAsync(value)).toString("base64"),
    decrypt: async value => (await safeStorage.decryptStringAsync(Buffer.from(value, "base64"))).result,
  };
}

function logsDir() {
  return path.join(homePath, "logs");
}

/** Append a timestamped line to the home's desktop.log. Logging never stops the app. */
function appendLog(line) {
  const text = String(line || "").trimEnd();
  if (!text) return;
  try {
    if (homePath && fs.existsSync(logsDir())) {
      fs.appendFileSync(path.join(logsDir(), "desktop.log"), `${new Date().toISOString()} ${text}\n`, "utf8");
    }
  } catch {
    // Logging must never stop the app.
  }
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
    title: APP_TITLE,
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
  window.show();
  window.focus();
}

async function showSplash() {
  const window = ensureAppWindow();
  await window.loadFile(path.join(__dirname, "renderer", "splash.html"));
  showWindow(window);
}

async function setSplashStatus(text) {
  if (!appWindow || appWindow.isDestroyed()) return;
  try {
    await appWindow.webContents.executeJavaScript(
      `document.querySelector("p").textContent = ${JSON.stringify(String(text))};`,
    );
  } catch {
    // The splash is cosmetic; the runtime start must not depend on it.
  }
}

/** The extracted runtime is local, regenerable and large; keep it out of the roaming profile. */
function runtimeCacheRoot() {
  const local = String(process.env.LOCALAPPDATA || "").trim();
  return local ? path.join(local, "MyTutorOS") : app.getPath("userData");
}

async function openApp(url) {
  if (quitting) return;
  const window = ensureAppWindow();
  await window.loadURL(url);
  showWindow(window);
}

async function showFatal(detail) {
  const logs = logsDir();
  const result = await dialog.showMessageBox({
    type: "error",
    title: APP_TITLE,
    message: "MyTutorOS could not start",
    detail,
    buttons: ["Open logs", "Quit"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response === 0 && homePath) await shell.openPath(logs);
  quitting = true;
  app.quit();
}

function stopRuntime() {
  if (!runtime) return Promise.resolve();
  if (!stopping) {
    appendLog("stopping MyTutorOS services");
    stackBusy = true;
    setServiceMenuEnabled();
    stopping = runtime.down().catch(error => appendLog(`stop failed: ${error.message}`)).finally(() => {
      stackBusy = false;
      setServiceMenuEnabled();
      stopping = null;
    });
  }
  return stopping;
}

async function startMonolith() {
  stackBusy = true;
  setServiceMenuEnabled();
  runtime = new MonolithRuntime({
    home: homePath,
    secrets,
    paths,
    onLine: appendLog,
  });
  try {
    await runtime.up();
    await openApp(config.WEB_URL);
  } finally {
    stackBusy = false;
    setServiceMenuEnabled();
  }
}

function isStackUp() {
  return Boolean(runtime && (runtime.running || runtime.postgresStarted || runtime.children.size > 0));
}

/**
 * Start the stack, but treat crash recovery as progress rather than failure. A real failure still
 * propagates to the fatal dialog. "Quit" reaps PostgreSQL before the app exits.
 */
async function startMonolithWithRecovery() {
  for (;;) {
    try {
      await startMonolith();
      return true;
    } catch (error) {
      if (!error.recovering) throw error;
      appendLog(`PostgreSQL is still recovering: ${error.message}`);
      const keepWaiting = await showRecoveryPrompt(error.message);
      if (!keepWaiting) {
        appendLog("quitting while PostgreSQL is still recovering");
        await stopRuntime();
        quitting = true;
        app.quit();
        return false;
      }
      appendLog("still waiting for PostgreSQL recovery");
    }
  }
}

async function showRecoveryPrompt(detail) {
  const options = {
    type: "info",
    title: APP_TITLE,
    message: "MyTutorOS is still starting",
    detail: `${detail}\n\nThe database has not failed. On a slow disk recovery can take several minutes. Keep waiting?`,
    buttons: ["Keep waiting", "Quit"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  // During startup there may be no window to parent the dialog to.
  const result = appWindow
    ? await dialog.showMessageBox(appWindow, options)
    : await dialog.showMessageBox(options);
  return result.response === 0;
}

/** Both data actions are refused while one runs or while the local stack is starting or stopping. */
function setServiceMenuEnabled() {
  const menu = Menu.getApplicationMenu();
  const enabled = !backupBusy && !stackBusy;
  for (const id of ["backup-now", "restore-backup"]) {
    const item = menu && menu.getMenuItemById(id);
    if (item) item.enabled = enabled;
  }
}

/** Stop the stack for the file work, then start it again only if it was running. */
async function withStackStopped(work) {
  const wasRunning = isStackUp();
  await stopRuntime();
  try {
    return await work();
  } finally {
    if (wasRunning) {
      try {
        await startMonolith();
      } catch (error) {
        appendLog(`restart after backup work failed: ${error.message}`);
        await showFatal(error.message);
      }
    }
  }
}

async function backupNow() {
  if (backupBusy || stackBusy) return;
  const running = isStackUp();
  const prompt = await dialog.showMessageBox(appWindow || undefined, {
    type: "question",
    title: APP_TITLE,
    message: "Back up MyTutorOS data now?",
    detail: running
      ? "MyTutorOS will close its local services for a few seconds while it copies the database, your files and the agent state."
      : "The local services are already stopped; the database, your files and the agent state will be copied.",
    buttons: ["Back up", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (prompt.response !== 0) return;

  backupBusy = true;
  setServiceMenuEnabled();
  appendLog("backup started");
  try {
    const result = await withStackStopped(() => backupModule.createSnapshot({ home: homePath }));
    appendLog(`backup written: ${result.path} (${backupModule.formatBytes(result.bytes)})`);
    await dialog.showMessageBox(appWindow || undefined, {
      type: "info",
      title: APP_TITLE,
      message: "Backup complete",
      detail: `${result.path}\n${backupModule.formatBytes(result.bytes)}. The last ${backupModule.RETENTION} backups are kept; older ones are removed.`,
      buttons: ["OK"],
    });
  } catch (error) {
    appendLog(`backup failed: ${error.message}`);
    await dialog.showMessageBox(appWindow || undefined, {
      type: "error",
      title: APP_TITLE,
      message: "The backup could not be written.",
      detail: error.message,
      buttons: ["OK"],
    });
  } finally {
    backupBusy = false;
    setServiceMenuEnabled();
  }
}

async function restoreBackup() {
  if (backupBusy || stackBusy) return;
  const snapshots = backupModule.listSnapshots(homePath);
  if (snapshots.length === 0) {
    await dialog.showMessageBox(appWindow || undefined, {
      type: "info",
      title: APP_TITLE,
      message: "There are no backups to restore yet.",
      detail: "Use Runtime > Back up data now first.",
      buttons: ["OK"],
    });
    return;
  }
  const buttons = snapshots.map(snapshot => `${snapshot.name}  ${backupModule.formatBytes(snapshot.bytes)}`);
  const chosen = await dialog.showMessageBox(appWindow || undefined, {
    type: "question",
    title: APP_TITLE,
    message: "Restore a backup",
    detail: "The whole data set is replaced: the database, uploaded files and the agent state. The current database folder is kept beside the new one.",
    buttons: [...buttons, "Cancel"],
    defaultId: 0,
    cancelId: buttons.length,
    noLink: true,
  });
  if (chosen.response >= buttons.length) return;

  const snapshot = snapshots[chosen.response];
  const confirm = await dialog.showMessageBox(appWindow || undefined, {
    type: "warning",
    title: APP_TITLE,
    message: `Restore ${snapshot.name}?`,
    detail:
      "MyTutorOS will close its local services for a few seconds, check every file in the backup, then replace the data. " +
      "The current database folder is moved aside as pgdata.before-restore-<time>, so a bad restore can be undone.",
    buttons: ["Restore", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (confirm.response !== 0) return;

  backupBusy = true;
  setServiceMenuEnabled();
  appendLog(`restore started from ${snapshot.path}`);
  try {
    const result = await withStackStopped(() => backupModule.restoreSnapshot({ home: homePath, source: snapshot.path }));
    const aside = result.movedAside.map(moved => moved.to).join(", ");
    appendLog(`restore finished from ${snapshot.path}; kept aside: ${aside || "nothing"}`);
    await dialog.showMessageBox(appWindow || undefined, {
      type: "info",
      title: APP_TITLE,
      message: "Restore complete",
      detail: `Restored ${result.restored.length} data folders from ${snapshot.name}.${aside ? `\nThe previous data is kept at:\n${aside}` : ""}`,
      buttons: ["OK"],
    });
  } catch (error) {
    appendLog(`restore failed: ${error.message}`);
    await dialog.showMessageBox(appWindow || undefined, {
      type: "error",
      title: APP_TITLE,
      message: "The backup could not be restored.",
      detail: error.message,
      buttons: ["OK"],
    });
  } finally {
    backupBusy = false;
    setServiceMenuEnabled();
  }
}

async function bootstrap() {
  settings = settingsModule.loadSettings(app.getPath("userData"));
  homePath = path.resolve(settings.home);
  try {
    homeModule.initHome(homePath, { appVersion: app.getVersion() });
  } catch (error) {
    await showFatal(`The data folder at ${homePath} could not be created.\n\n${error.message}`);
    return;
  }
  try {
    const stored = await secretsModule.ensureSecrets(homePath, secretBox());
    secrets = stored.secrets;
    secretsEncrypted = stored.encrypted;
  } catch (error) {
    await showFatal(`The secrets for this data folder could not be opened.\n\n${error.message}`);
    return;
  }
  if (!secretsEncrypted) appendLog("warning: Windows could not encrypt the secret store; it is stored as plain text under your user folder");
  try {
    await showSplash();
  } catch (error) {
    appendLog(`splash failed: ${error.message}`);
  }
  try {
    paths = await runtimesModule.ensureRuntime({
      resourcesPath: process.resourcesPath,
      here: __dirname,
      cacheRoot: runtimeCacheRoot(),
      onStatus: text => {
        appendLog(text);
        void setSplashStatus(text);
      },
    });
  } catch (error) {
    await showFatal(error.message);
    return;
  }
  registerUpdater();
  Menu.setApplicationMenu(buildMenu());
  appendLog(`runtime folder: ${paths.root}`);
  try {
    appendLog(`MyTutorOS ${app.getVersion()} starting; data folder ${homePath}`);
    if (!(await startMonolithWithRecovery())) return;
    if (app.isPackaged) setTimeout(() => checkForUpdates({ manual: false }), UPDATE_CHECK_DELAY_MS).unref?.();
  } catch (error) {
    appendLog(`start failed: ${error.message}`);
    await stopRuntime();
    await showFatal(error.message);
  }
}

/** The effective feed URL, or "" when none is configured or the configured one is refused. */
function feedUrl() {
  try {
    return updateModule.resolveFeedUrl({
      envValue: process.env.MYTUTOROS_UPDATE_FEED_URL || "",
      settingsValue: settings ? settings.updateFeedUrl : "",
    });
  } catch (error) {
    appendLog(`update feed refused: ${error.message}`);
    return "";
  }
}

function autoUpdater() {
  return require("electron-updater").autoUpdater;
}

/** Attach the electron-updater events once. Only the installed app updates; a dev run never does. */
function registerUpdater() {
  if (!app.isPackaged) return;
  const updater = autoUpdater();
  const logger = {
    info: message => appendLog(`update: ${message}`),
    warn: message => appendLog(`update: ${message}`),
    error: message => appendLog(`update error: ${message}`),
    debug: () => {},
  };
  const url = feedUrl();
  if (!url) return;
  updateModule.configureUpdater(updater, url, logger);

  updater.on("update-available", info => {
    appendLog(`update available: ${info.version}`);
    void promptDownload(info.version);
  });
  updater.on("update-not-available", () => {
    appendLog("no update available");
    if (updateCheckManual) {
      void dialog.showMessageBox(appWindow || undefined, {
        type: "info",
        title: APP_TITLE,
        message: `MyTutorOS is up to date (v${app.getVersion()}).`,
        buttons: ["OK"],
      });
    }
  });
  updater.on("download-progress", progress => {
    if (appWindow && !appWindow.isDestroyed()) {
      appWindow.setTitle(`${APP_TITLE} - downloading update ${Math.round(progress.percent)}%`);
    }
  });
  updater.on("update-downloaded", info => {
    if (appWindow && !appWindow.isDestroyed()) appWindow.setTitle(APP_TITLE);
    appendLog(`update downloaded and verified: ${info.version}`);
    void promptInstall(info.version);
  });
  updater.on("error", error => {
    const described = updateModule.describeUpdateError(error);
    appendLog(`update error (${described.kind}): ${described.message}`);
    if (updateCheckManual) {
      void dialog.showMessageBox(appWindow || undefined, {
        type: described.kind === "no-release" ? "info" : "error",
        title: APP_TITLE,
        message: described.kind === "no-release" ? "No update is available yet." : "The update could not be checked.",
        detail: described.message,
        buttons: ["OK"],
      });
    }
  });
}

function checkForUpdates({ manual }) {
  updateCheckManual = Boolean(manual);
  if (!app.isPackaged) {
    if (manual) {
      void dialog.showMessageBox(appWindow || undefined, {
        type: "info",
        title: APP_TITLE,
        message: "Updates are checked in the installed app only.",
        buttons: ["OK"],
      });
    }
    return;
  }
  const url = feedUrl();
  if (!url) {
    if (manual) {
      void dialog.showMessageBox(appWindow || undefined, {
        type: "info",
        title: APP_TITLE,
        message: "No update feed is configured.",
        buttons: ["OK"],
      });
    }
    return;
  }
  autoUpdater()
    .checkForUpdates()
    .catch(error => appendLog(`update check failed: ${error.message}`));
}

async function promptDownload(version) {
  const result = await dialog.showMessageBox(appWindow || undefined, {
    type: "info",
    title: APP_TITLE,
    message: `Update available v${version}`,
    detail: `You have v${app.getVersion()}. The new version is downloaded from the release feed, checked against its published SHA-512 before it is installed, and then MyTutorOS restarts. Your data folder is not changed.`,
    buttons: ["Download", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response !== 0) return;
  try {
    await autoUpdater().downloadUpdate();
  } catch (error) {
    appendLog(`download failed: ${error.message}`);
  }
}

async function promptInstall(version) {
  const result = await dialog.showMessageBox(appWindow || undefined, {
    type: "info",
    title: APP_TITLE,
    message: `MyTutorOS v${version} is ready`,
    detail: "Restart to install it now. The local services stop first and start again with the new version.",
    buttons: ["Restart and install", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response !== 0) return;
  await installUpdate();
}

async function installUpdate() {
  quitting = true;
  await stopRuntime();
  // Silent install, then relaunch. The installer replaces the app folder, not the data home.
  autoUpdater().quitAndInstall(true, true);
}

async function showAbout() {
  await dialog.showMessageBox(appWindow || undefined, {
    type: "info",
    title: APP_TITLE,
    message: `MyTutorOS ${app.getVersion()}`,
    detail: [
      `Data folder: ${homePath}`,
      `Update feed: ${feedUrl() || "not configured"}`,
      `Services: ${runtime && runtime.running ? `running at ${config.WEB_URL}` : "stopped"}`,
    ].join("\n"),
    buttons: ["OK"],
  });
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: "Runtime",
      submenu: [
        { id: "backup-now", label: "Back up data now", click: () => void backupNow() },
        { id: "restore-backup", label: "Restore from backup...", click: () => void restoreBackup() },
        { label: "Open data folder", click: () => shell.openPath(homePath) },
        { label: "Open logs", click: () => shell.openPath(logsDir()) },
        { label: "Open local mail inbox", click: () => shell.openExternal(config.MAIL_URL) },
      ],
    },
    {
      label: "Help",
      submenu: [
        { label: "Check for updates", click: () => checkForUpdates({ manual: true }) },
        { label: "About MyTutorOS", click: () => void showAbout() },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
      ],
    },
  ]);
}

async function smokeTest() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-desktop-smoke-"));
  const home = path.join(temp, "home");
  const checks = [];
  try {
    const manifest = homeModule.initHome(home, { appVersion: app.getVersion() });
    checks.push(["home initialised", manifest.kind === homeModule.KIND && homeModule.problems(home).length === 0]);
    const first = await secretsModule.ensureSecrets(home, null);
    const second = await secretsModule.ensureSecrets(home, null);
    checks.push([
      "secrets created once",
      first.secrets.postgresPassword === second.secrets.postgresPassword && first.secrets.postgresPassword.length === 48,
    ]);
    const env = config.platformEnv(home, first.secrets);
    checks.push([
      "database is the desktop database",
      env.PLATFORM_DATABASE_URL.endsWith(`/${config.DATABASE.name}`) &&
        !env.PLATFORM_DATABASE_URL.includes(config.DATABASE.forbidden),
    ]);
    const ports = Object.values(config.PORTS);
    checks.push([
      "desktop ports avoid the developer stack",
      ports.every(port => !config.RESERVED_PORTS.includes(port)) && new Set(ports).size === ports.length,
    ]);
    const parentLeak = Object.keys(config.cleanBaseEnv()).some(name => name.startsWith("PLATFORM_"));
    checks.push(["child environment has no PLATFORM_ values", !parentLeak]);
    checks.push([
      "update feed refuses credentials",
      (() => {
        try {
          updateModule.normalizeFeedUrl("https://user:token@example.test/releases/");
          return false;
        } catch {
          return true;
        }
      })(),
    ]);
    checks.push([
      "update feed accepts the public default",
      updateModule.resolveFeedUrl({}).startsWith("https://github.com/") && updateModule.resolveFeedUrl({}).endsWith("/"),
    ]);
    checks.push(["version compare", updateModule.compareVersions("0.0.2", "0.0.1") === 1]);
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
      if (appWindow && !appWindow.isDestroyed()) showWindow(appWindow);
    });

    app.whenReady().then(() => {
      if (process.platform === "win32") app.setAppUserModelId("os.mytutoros.monolith.desktop");
      void bootstrap();
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });

    app.on("activate", () => {
      if (appWindow === null && runtime && runtime.running) void openApp(config.WEB_URL);
    });

    app.on("before-quit", event => {
      if (quitting || !runtime || (!runtime.running && !runtime.postgresStarted && runtime.children.size === 0)) {
        return;
      }
      event.preventDefault();
      quitting = true;
      void stopRuntime().finally(() => app.quit());
    });
  }
}

