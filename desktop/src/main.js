/**
 * MyTutorOS desktop: the monolith (API, worker, production web app, PostgreSQL, a local mail inbox)
 * running on this Windows account, with self-updates from the release feed.
 *
 * Startup order is chosen for the time the user waits: the window and the web server come first, the
 * database/API chain runs in parallel, and a later launch adopts the services the previous one left
 * warm. Every stage is timed in monotonic milliseconds and written to logs/desktop.log; see
 * scripts/startup-budget.ps1. The product is loaded only once the whole stack is up: the web server
 * answers before the API, and a page loaded earlier only paints a skeleton against an API that is
 * not there yet. The splash carries the boot lines until then; on a warm start the gap is under a
 * second.
 */

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, safeStorage, screen, session, shell, Tray } = require("electron");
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
const updateStateModule = require("./update-state");
const warmstack = require("./warmstack");
const { registerExternalLinks } = require("./external-links");
const { createSessionKeeper, createTokenVault, registerMarketplaceTokens } = require("./marketplace-tokens");
const {
  configuredMarketplaceBase,
  createMarketplaceTransport,
  registerMarketplaceTransport,
} = require("./marketplace-transport");
const { StartupTrace } = require("./startup");
const { classifyShellState } = require("./shell");
const { MonolithRuntime } = require("./monolith");
const profileModule = require("./profile");

// Isolated packaged profile (item 232): apply an explicitly requested user-data dir BEFORE the
// single-instance lock (bottom of this file) and every settings read, or a test launch shares the
// real profile's lock and settings file. The NSIS relaunch after an update drops CLI args and the
// startup environment, so a profile isolated at install time leaves a short-lived marker in the
// updater cache that this launch consumes instead of landing on the default real profile.
const isolatedUserData = profileModule.resolveIsolatedUserData();
let relaunchProfile = null;
if (isolatedUserData) {
  app.setPath("userData", path.resolve(isolatedUserData));
} else {
  relaunchProfile = profileModule.readRelaunchMarker();
  if (relaunchProfile) {
    app.setPath("userData", path.resolve(relaunchProfile.userData));
    if (relaunchProfile.home) process.env.MYTUTOROS_HOME = relaunchProfile.home;
  }
}
const profileIsExplicit = Boolean(isolatedUserData || relaunchProfile);

const APP_TITLE = "MyTutorOS";
const UPDATE_CHECK_DELAY_MS = 8000;
// The product should paint within a second of the web server answering; after this the splash is
// shown with the honest stage text instead of an empty window.
const SPLASH_DELAY_MS = 900;
// How long a loaded page may take to paint the product shell (nav) before the app stops waiting.
const SHELL_TIMEOUT_MS = 5000;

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
// The update UI: one state (src/update-state.js) rendered on every surface below.
let updateState = updateStateModule.createState();
let updateCard = null;
let updateTray = null;
let updateTicker = null;
let updateMenuLabel = "";
let updateAutotest = { downloaded: false, restarted: false, checked: false };
let backupBusy = false;
let stackBusy = false;
let stopOnQuit = false;
let splashVisible = false;
let splashLoaded = null;
let splashTimer = null;
let shellPainted = false;
let shellInFlight = false;
let sawFirstData = false;

// This home's assigned ports (item 463), set in bootstrap before any session handler, marketplace
// origin or runtime URL is used. Until then they are the fixed defaults the default profile keeps.
let activePorts = { ...config.PORTS };
let activeWebUrl = config.WEB_URL;
let activeApiUrl = config.API_URL;
let activeMailUrl = config.MAIL_URL;

function applyActivePorts(ports) {
  activePorts = { ...ports };
  const urls = config.urlsForPorts(activePorts);
  activeWebUrl = urls.webUrl;
  activeApiUrl = urls.apiUrl;
  activeMailUrl = urls.mailUrl;
  // The marketplace registrations captured this array by reference; retarget it in place.
  marketplaceOrigins.splice(0, marketplaceOrigins.length, activeWebUrl, `http://localhost:${activePorts.web}`);
}

let trace = new StartupTrace({ log: line => appendLog(line) });

// Registered before the first window exists; the handler repeats the preload's protocol rule.
registerExternalLinks({ ipcMain, shell, log: line => appendLog(line) });

// The marketplace. This process owns the transport and the sign-in: the page asks, main makes the
// HTTPS call with the bearer read from the DPAPI vault (its own file under the home), and the page
// never sees a token. Only the product's own origin may call either bridge. The origin comes from
// MYTUTOROS_MARKETPLACE_URL, then config/marketplace.json, then the build's own address (the
// manifest prepare-runtime writes from NEXT_PUBLIC_MARKETPLACE_URL), read once here. Nothing set
// means it is off, and every request is refused with `marketplace_host_not_configured`.
function buildMarketplaceValue() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(runtimesModule.runtimeRoot(), "manifest.json"), "utf8"));
    return typeof manifest.marketplace_url === "string" ? manifest.marketplace_url : "";
  } catch {
    return "";
  }
}
const marketplaceKeeper = createSessionKeeper({
  vault: createTokenVault({ getHome: () => homePath, box: secretBox(), log: line => appendLog(line) }),
  log: line => appendLog(line),
});
const marketplaceOrigins = [config.WEB_URL, `http://localhost:${config.PORTS.web}`];
registerMarketplaceTokens({
  ipcMain,
  keeper: marketplaceKeeper,
  trustedOrigins: marketplaceOrigins,
  log: line => appendLog(line),
});
registerMarketplaceTransport({
  ipcMain,
  transport: createMarketplaceTransport({
    base: configuredMarketplaceBase({
      configPath: path.join(__dirname, "..", "config", "marketplace.json"),
      buildValue: buildMarketplaceValue(),
    }),
    keeper: marketplaceKeeper,
    fetchImpl: (url, init) => net.fetch(url, init),
    log: line => appendLog(line),
  }),
  trustedOrigins: marketplaceOrigins,
  log: line => appendLog(line),
});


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
      // The only bridge: window.mytutorosDesktop.openExternal(url). The window still denies
      // window.open, so this is the single way an address leaves the app.
      preload: path.join(__dirname, "preload.js"),
      // A hidden window is the normal case for the first second. Chromium otherwise throttles its
      // renderer and the product can take seconds longer to paint once shown.
      backgroundThrottling: false,
    },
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

/**
 * Create the window as early as possible. The splash is loaded lazily, only if the product is not
 * ready within SPLASH_DELAY_MS: navigating to it at window creation would abort the product load on
 * a warm start (and make `did-finish-load` report the splash as the product).
 */
function prepareSplash() {
  const window = ensureAppWindow();
  appWindow = window;
  trace.mark("window-created");
  return window;
}

function loadSplash() {
  if (splashLoaded) return splashLoaded;
  const window = ensureAppWindow();
  splashLoaded = window
    .loadFile(path.join(__dirname, "renderer", "splash.html"))
    .then(() => trace.mark("splash-ready"))
    .catch(error => {
      // A warm start may navigate to the product while the splash is still loading; that abort is
      // the intended outcome, not a failure.
      const code = String(error && (error.code || error.message) || "");
      if (!/ERR_ABORTED/.test(code)) appendLog(`splash failed: ${error.message}`);
    });
  return splashLoaded;
}

async function setSplashStatus(text) {
  if (!splashVisible || !appWindow || appWindow.isDestroyed()) return;
  // While the web app is loading, the window may already show it; never edit the product page.
  let url = "";
  try {
    url = appWindow.webContents.getURL();
  } catch {
    return;
  }
  if (!url.startsWith("file:")) return;
  try {
    await appWindow.webContents.executeJavaScript(
      `document.querySelector("p").textContent = ${JSON.stringify(String(text))};`,
    );
  } catch {
    // The splash is cosmetic; the runtime start must not depend on it.
  }
}

/** Show the splash with the current stage, at most once per launch. */
async function revealSplash(text) {
  if (splashVisible) {
    if (text) await setSplashStatus(text);
    return;
  }
  if (!appWindow || appWindow.isDestroyed() || shellPainted) return;
  // Show the window even while its content is still loading: a dark branded window is better than
  // nothing on a slow renderer, and the splash content replaces it as soon as it is ready.
  splashVisible = true;
  showWindow(appWindow);
  trace.mark("splash-shown");
  const loading = loadSplash();
  try {
    await loading;
  } catch {
    return;
  }
  if (!appWindow || appWindow.isDestroyed() || shellPainted) return;
  if (text) await setSplashStatus(text);
}

function armSplashTimer() {
  splashTimer = setTimeout(() => {
    splashTimer = null;
    void revealSplash("Starting MyTutorOS...");
  }, SPLASH_DELAY_MS);
  splashTimer.unref?.();
}

/**
 * Wait for the product UI to exist in the loaded page. A nav with real links is the signed-in
 * shell; the loading skeleton the web app paints while its data calls fail renders a placeholder
 * nav with no links and must not count (that false positive showed the window on a skeleton on
 * first launch). A signed-out profile lands on the bare sign-in page, which is the product's first
 * screen but has no nav. Both real states are recorded under different stage names so a run says
 * which one it measured. Polling in the page is the only reliable signal: `did-finish-load` can
 * fire before a client-rendered shell paints.
 */
async function waitForShell(window, timeoutMs = SHELL_TIMEOUT_MS) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (!window || window.isDestroyed()) return null;
    try {
      const probe = await window.webContents.executeJavaScript(
        `(() => ({
          hasNavLink: Boolean(document.querySelector('nav a[href], [role="navigation"] a[href]')),
          hasAuthControl: Boolean(document.querySelector('form, input[type="email"], button')),
          path: location.pathname,
        }))()`,
        true,
      );
      const found = classifyShellState(probe);
      if (found) return found;
    } catch {
      // A navigation replaced the page; the next poll reads the new document.
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return null;
}

/**
 * Ask the local API for this install's owner session, presenting the
 * per-install desktop secret only this shell holds, and park the issued
 * cookie in the web session jar. The cookie then authenticates the first
 * session read whether the page reaches the API directly or through the web
 * server's proxy. Failures are logged and left fail-closed (sign-in wall),
 * never retried into a bare loopback issuance: the API mints nothing
 * without the secret.
 */
async function primeDesktopLocalSession() {
  if (!secrets || !secrets.desktopLocalSecret) return;
  try {
    const response = await session.defaultSession.fetch(
      `${activeApiUrl}/api/v1/auth/session`,
      { headers: { "x-mytutoros-desktop-secret": secrets.desktopLocalSecret } },
    );
    const setCookies =
      typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const header of setCookies) {
      const pair = String(header).split(";")[0];
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      await session.defaultSession.cookies.set({
        url: activeApiUrl,
        name: pair.slice(0, eq).trim(),
        value: pair.slice(eq + 1).trim(),
        path: "/",
        httpOnly: true,
      });
    }
  } catch (error) {
    appendLog(`desktop session priming failed: ${error.message}`);
  }
}

async function openApp(url) {
  if (quitting) return;
  if (splashTimer) {
    clearTimeout(splashTimer);
    splashTimer = null;
  }
  const window = ensureAppWindow();
  if (window.isDestroyed()) return;
  if (shellInFlight) return;
  shellInFlight = true;
  trace.mark("web-load-start");
  try {
    await window.loadURL(url);
  } catch (error) {
    appendLog(`loading ${url} failed: ${error.message}`);
    return;
  } finally {
    shellInFlight = false;
  }
  const currentUrl = window.webContents.getURL();
  trace.mark("web-loaded", `url=${currentUrl}`);
  const painted = await waitForShell(window);
  if (painted) {
    shellPainted = true;
    trace.mark("first-paint", `kind=${painted}`);
    trace.mark(painted === "auth" ? "auth-painted" : "shell-painted");
    if (splashVisible) splashVisible = false;
    showWindow(window);
    trace.mark("window-shown");
    return;
  }
  // The page loaded but its UI did not appear. Show it anyway (an error page beats a hidden
  // window), and let the ready path reload once if the stack was still starting.
  trace.mark("shell-timeout");
  if (!splashVisible) {
    showWindow(window);
    trace.mark("window-shown");
  }
}

/**
 * The extracted runtime is local, regenerable and large; keep it out of the roaming profile.
 * An explicitly isolated profile extracts under its own data home (item 463), never into the
 * default profile's shared LocalAppData runtime tree.
 */
function runtimeCacheRoot() {
  return profileModule.profileRuntimeCacheRoot({
    explicit: profileIsExplicit,
    homePath,
    localAppData: process.env.LOCALAPPDATA,
    userData: app.getPath("userData"),
  });
}

/**
 * Where an isolated profile may seed its runtime from (item 475): the default profile's shared
 * LocalAppData cache, which the installer extracts at install time. The seed tree is only read;
 * hardlinking into the profile's own tree never writes into the shared one (item 463 isolation).
 */
function runtimeSeedRoot() {
  if (!profileIsExplicit) return undefined;
  return profileModule.profileRuntimeCacheRoot({
    explicit: false,
    homePath,
    localAppData: process.env.LOCALAPPDATA,
    userData: app.getPath("userData"),
  });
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
    ports: { ...activePorts },
    version: app.getVersion(),
    onLine: line => {
      appendLog(line);
      void setSplashStatus(line);
    },
  });
  // The normal launch is the product root. A measurement or support run may point at one of the
  // desktop's own routes (for example the public marketplace) without changing the shipped path.
  const requested = String(process.env.MYTUTOROS_START_URL || "").trim();
  const startUrl = requested.startsWith(`${activeWebUrl}/`) ? requested : activeWebUrl;
  if (startUrl !== activeWebUrl) appendLog(`start url (diagnostic): ${startUrl}`);
  // Load the product only once the whole stack is up. The web server answers long before the API
  // on a cold first start, so loading on web-ready paints the shell skeleton against a stack whose
  // API refuses connections (the 0.0.9 first-launch bug). up() resolves after api-ready and
  // worker-ready, so this first load always has a stack behind it; a warm start adopts the services
  // and up() returns in moments, so it stays fast. Until then the splash (armed in bootstrap,
  // revealed after SPLASH_DELAY_MS) carries the boot lines.
  try {
    await runtime.up({
      trace: (stage, detail) => trace.mark(stage, detail),
    });
    await primeDesktopLocalSession();
    await openApp(startUrl);
    trace.mark("ready");
  } finally {
    stackBusy = false;
    setServiceMenuEnabled();
  }
}

function isStackUp() {
  return Boolean(
    runtime &&
      (runtime.running || runtime.postgresStarted || runtime.children.size > 0 || runtime.adopted.size > 0),
  );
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
  trace.mark("app-ready");
  // The window exists before any service is touched: it is hidden while the product loads, and
  // the splash is only revealed if that takes longer than SPLASH_DELAY_MS.
  prepareSplash();
  armSplashTimer();
  // This home's ports (item 463) are assigned now — after the home exists, before the session
  // handlers below are registered for one fixed address, and before the runtime extracts — so
  // every URL, origin and env value from here on names this profile's own stack. A recorded
  // port held by another program is refused here, by name, before any extraction starts.
  try {
    const savedWarm = warmstack.read(homePath);
    applyActivePorts(
      await homeModule.assignDesktopPorts(homePath, {
        preferred: config.PORTS,
        reservedPorts: config.RESERVED_PORTS,
        isolated: profileIsExplicit,
        warm: Boolean(savedWarm && warmstack.sameBoot(savedWarm)),
      }),
    );
    appendLog(
      `profile ports: web=${activePorts.web} api=${activePorts.api} mailSmtp=${activePorts.mailSmtp} mailHttp=${activePorts.mailHttp} postgres=${activePorts.postgres}`,
    );
  } catch (error) {
    await showFatal(error.message);
    return;
  }
  // The page's own data calls are the honest "data is flowing" signal, whether they are a session
  // lookup proxied by the web server or a direct call to the local API.
  session.defaultSession.webRequest.onCompleted(
    { urls: [`${activeApiUrl}/*`, `${activeWebUrl}/api/*`] },
    details => {
      if (sawFirstData) return;
      if (details.statusCode && details.statusCode < 500) {
        sawFirstData = true;
        trace.mark("first-data-response", `status=${details.statusCode}`);
      }
    },
  );
  // Direct calls to the local API carry this install's desktop secret so the
  // local-owner session path can tell the shell from any other loopback
  // caller. The store value is read lazily: registration precedes
  // ensureSecrets, requests only happen afterwards.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: [`${activeApiUrl}/*`] },
    (details, callback) => {
      if (secrets && secrets.desktopLocalSecret) {
        details.requestHeaders["x-mytutoros-desktop-secret"] = secrets.desktopLocalSecret;
      }
      callback({ requestHeaders: details.requestHeaders });
    },
  );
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
    paths = await runtimesModule.ensureRuntime({
      resourcesPath: process.resourcesPath,
      here: __dirname,
      cacheRoot: runtimeCacheRoot(),
      seedRoot: runtimeSeedRoot(),
      onStatus: text => {
        appendLog(text);
        void setSplashStatus(text);
      },
    });
  } catch (error) {
    await showFatal(error.message);
    return;
  }
  trace.mark("runtime-ready");
  registerUpdater();
  Menu.setApplicationMenu(buildMenu());
  appendLog(`runtime folder: ${paths.root}`);
  try {
    appendLog(`MyTutorOS ${app.getVersion()} starting; data folder ${homePath}`);
    if (profileIsExplicit) {
      appendLog(`profile isolation: userData ${app.getPath("userData")} (${isolatedUserData ? "explicit" : "relaunch marker"})`);
    }
    if (!(await startMonolithWithRecovery())) return;
    if (app.isPackaged) setTimeout(() => checkForUpdates({ manual: false }), UPDATE_CHECK_DELAY_MS).unref?.();
  } catch (error) {
    appendLog(`start failed: ${error.message}`);
    await stopRuntime();
    await showFatal(error.message);
  }
}

/** `MyTutorOS --stop-services`: stop a warm stack and exit, without opening a window. */
async function stopServicesOnly() {
  settings = settingsModule.loadSettings(app.getPath("userData"));
  homePath = path.resolve(settings.home);
  const state = warmstack.read(homePath);
  if (!state) {
    console.log(JSON.stringify({ stopped: false, reason: "no warm stack is recorded" }));
    app.exit(0);
    return;
  }
  await MonolithRuntime.stopFromState({ home: homePath, state, onLine: line => console.log(line) });
  console.log(JSON.stringify({ stopped: true }));
  app.exit(0);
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

/* ------------------------------------------------------------------------------------------------
 * Update UI. One state machine (src/update-state.js) feeds every surface: the tray icon, the
 * taskbar progress/overlay, the window title, the Help menu item and the card. The card is an
 * invitation, never a gate - no state disables the window (tests enumerate every phase). The
 * state reaches "ready" only from electron-updater's update-downloaded event, which it emits after
 * its own SHA-512 check, so the UI cannot shortcut verification.
 * ---------------------------------------------------------------------------------------------- */

const UPDATE_ICON_DIR = path.join(__dirname, "icons");
const updateIcons = {};

function updateIcon(name) {
  if (!updateIcons[name]) {
    updateIcons[name] = nativeImage.createFromPath(path.join(UPDATE_ICON_DIR, `update-${name}.png`));
  }
  return updateIcons[name];
}

function updatePhaseIcon() {
  switch (updateState.phase) {
    case updateStateModule.PHASES.READY:
      return "ready";
    case updateStateModule.PHASES.FAILED:
      return "alert";
    case updateStateModule.PHASES.AVAILABLE:
    case updateStateModule.PHASES.DOWNLOADING:
    case updateStateModule.PHASES.VERIFYING:
      return "download";
    default:
      return "neutral";
  }
}

function updateTrayLabel() {
  switch (updateState.phase) {
    case updateStateModule.PHASES.AVAILABLE:
      return `MyTutorOS — update ${updateState.version} available`;
    case updateStateModule.PHASES.DOWNLOADING:
      return `MyTutorOS — downloading update ${Math.round(updateState.percent || 0)}%`;
    case updateStateModule.PHASES.VERIFYING:
      return "MyTutorOS — checking the update download";
    case updateStateModule.PHASES.READY:
      return `MyTutorOS — restart to install ${updateState.version}`;
    case updateStateModule.PHASES.INSTALLING:
      return "MyTutorOS — restarting to install";
    case updateStateModule.PHASES.FAILED:
      return "MyTutorOS — update failed";
    case updateStateModule.PHASES.CHECKING:
      return "MyTutorOS — checking for updates";
    default:
      return "MyTutorOS — updates";
  }
}

function ensureUpdateTray() {
  if (updateTray) return updateTray;
  if (!app.isReady()) return null;
  try {
    updateTray = new Tray(updateIcon("neutral"));
  } catch (error) {
    // A tray that cannot be created must not stop the update or the app: the card, the taskbar and
    // the title still carry the state.
    appendLog(`update tray could not be created: ${error.message}`);
    return null;
  }
  updateTray.setToolTip(updateTrayLabel());
  updateTray.on("click", () => applyUpdateEvent({ type: "show-card" }));
  return updateTray;
}

function updateTrayMenu() {
  const tray = ensureUpdateTray();
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: updateMenuEntryLabel(),
        enabled: updateStateModule.CARD_PHASES.has(updateState.phase),
        click: () => updateMenuEntryAction(),
      },
      { type: "separator" },
      {
        label: "Check for updates",
        enabled: ![
          updateStateModule.PHASES.DOWNLOADING,
          updateStateModule.PHASES.VERIFYING,
          updateStateModule.PHASES.READY,
          updateStateModule.PHASES.INSTALLING,
        ].includes(updateState.phase),
        click: () => checkForUpdates({ manual: true }),
      },
      {
        label: "Restart and install",
        enabled: updateState.phase === updateStateModule.PHASES.READY,
        click: () => void handleUpdateAction("restart"),
      },
      { label: "Open logs", click: () => shell.openPath(logsDir()) },
      { type: "separator" },
      { label: "Quit MyTutorOS", click: () => app.quit() },
    ]),
  );
}

function updateTaskbar() {
  if (!appWindow || appWindow.isDestroyed()) return;
  const phase = updateState.phase;
  if (phase === updateStateModule.PHASES.DOWNLOADING) {
    appWindow.setProgressBar(Math.min(1, Math.max(0, (updateState.percent || 0) / 100)));
  } else if (
    phase === updateStateModule.PHASES.VERIFYING ||
    phase === updateStateModule.PHASES.INSTALLING
  ) {
    appWindow.setProgressBar(0.5, { mode: "indeterminate" });
  } else {
    appWindow.setProgressBar(-1);
  }
  if (phase === updateStateModule.PHASES.READY) {
    appWindow.setOverlayIcon(updateIcon("ready"), "Update ready to install");
  } else if (phase === updateStateModule.PHASES.FAILED) {
    appWindow.setOverlayIcon(updateIcon("alert"), "Update failed");
  } else {
    appWindow.setOverlayIcon(null, "");
  }
}

function updateWindowTitle() {
  if (!appWindow || appWindow.isDestroyed()) return;
  const phase = updateState.phase;
  let title = APP_TITLE;
  if (phase === updateStateModule.PHASES.DOWNLOADING) {
    title = `${APP_TITLE} - downloading update ${Math.round(updateState.percent || 0)}%`;
  } else if (phase === updateStateModule.PHASES.VERIFYING) {
    title = `${APP_TITLE} - checking the download`;
  } else if (phase === updateStateModule.PHASES.READY) {
    title = `${APP_TITLE} - update ready`;
  } else if (phase === updateStateModule.PHASES.INSTALLING) {
    title = `${APP_TITLE} - restarting`;
  }
  if (appWindow.getTitle() !== title) appWindow.setTitle(title);
}

function updateMenuEntryLabel() {
  switch (updateState.phase) {
    case updateStateModule.PHASES.AVAILABLE:
      return `Update to ${updateState.version}...`;
    case updateStateModule.PHASES.DOWNLOADING:
      return `Downloading update ${Math.round(updateState.percent || 0)}%...`;
    case updateStateModule.PHASES.VERIFYING:
      return "Checking the update download...";
    case updateStateModule.PHASES.READY:
      return `Restart to install ${updateState.version}`;
    case updateStateModule.PHASES.INSTALLING:
      return "Restarting to install...";
    case updateStateModule.PHASES.CHECKING:
      return "Checking for updates...";
    case updateStateModule.PHASES.FAILED:
      return "Update failed - show details";
    default:
      return "Check for updates";
  }
}

function updateMenuEntryAction() {
  switch (updateState.phase) {
    case updateStateModule.PHASES.READY:
      void handleUpdateAction("restart");
      break;
    case updateStateModule.PHASES.AVAILABLE:
    case updateStateModule.PHASES.DOWNLOADING:
    case updateStateModule.PHASES.VERIFYING:
    case updateStateModule.PHASES.FAILED:
      applyUpdateEvent({ type: "show-card" });
      break;
    default:
      checkForUpdates({ manual: true });
  }
}

/** Bottom-right inside the app window, clamped to the display so a large or half-off window cannot
 * push the card out of reach. */
function updateCardBounds() {
  const bounds = appWindow && !appWindow.isDestroyed() ? appWindow.getBounds() : null;
  let area = null;
  try {
    area = screen.getDisplayMatching(bounds || screen.getPrimaryDisplay().workArea).workArea;
  } catch {
    area = null;
  }
  return updateStateModule.cardBounds({ windowBounds: bounds, workArea: area });
}

function ensureUpdateCard() {
  if (updateCard && !updateCard.isDestroyed()) return updateCard;
  updateCard = new BrowserWindow({
    ...updateCardBounds(),
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: false,
    parent: appWindow || undefined,
    backgroundColor: "#00000000",
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, "updater", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  updateCard.setMenu(null);
  updateCard.loadFile(path.join(__dirname, "updater", "updater.html"));
  updateCard.on("close", event => {
    if (quitting) return;
    event.preventDefault();
    applyUpdateEvent({ type: "hide-card" });
  });
  updateCard.on("closed", () => {
    updateCard = null;
  });
  updateCard.webContents.on("did-finish-load", () => sendCardState());
  return updateCard;
}

function sendCardState() {
  if (!updateCard || updateCard.isDestroyed()) return;
  updateCard.webContents.send(
    "update:state",
    updateStateModule.formatStatus(updateState, Date.now(), { appVersion: app.getVersion() }),
  );
}

/**
 * Verifying and installing have no events to render, but their copy carries elapsed seconds (the
 * "still checking" line and the stop counter). One timer repaints the card while either is on
 * screen, so neither can look frozen.
 */
function ensureUpdateTicker() {
  const phase = updateState.phase;
  const needed =
    phase === updateStateModule.PHASES.VERIFYING || phase === updateStateModule.PHASES.INSTALLING;
  if (needed && !updateTicker) {
    updateTicker = setInterval(() => {
      if (updateState.cardVisible) sendCardState();
    }, 1000);
    updateTicker.unref?.();
  } else if (!needed && updateTicker) {
    clearInterval(updateTicker);
    updateTicker = null;
  }
}

function showUpdateCard() {
  const card = ensureUpdateCard();
  card.setBounds(updateCardBounds());
  card.showInactive();
  sendCardState();
}

function hideUpdateCard() {
  if (updateCard && !updateCard.isDestroyed()) updateCard.hide();
}

/** The one place a state event enters: reduce, then repaint every surface. */
function applyUpdateEvent(event) {
  updateState = updateStateModule.reduce(updateState, event, Date.now());
  renderUpdateState();
  // Progress ticks repaint the card, the taskbar and the title; they would flood the log, so only
  // state changes are recorded there (the card and title carry the live percent).
  if (event && event.type && event.type !== "download-progress") {
    appendLog(`update ui: ${updateState.phase}${updateState.version ? ` ${updateState.version}` : ""}`);
  }
  autotestMaybe();
}

function renderUpdateState() {
  updateWindowTitle();
  updateTaskbar();
  const tray = ensureUpdateTray();
  if (tray) {
    tray.setImage(updateIcon(updatePhaseIcon()));
    tray.setToolTip(updateTrayLabel());
    updateTrayMenu();
  }
  const label = updateMenuEntryLabel();
  if (label !== updateMenuLabel) {
    updateMenuLabel = label;
    Menu.setApplicationMenu(buildMenu());
  }
  if (updateState.cardVisible) showUpdateCard();
  else hideUpdateCard();
  ensureUpdateTicker();
}

/**
 * Proof hook only: MYTUTOROS_UPDATE_AUTOTEST=1 presses the same buttons a user would, so a sandbox
 * capture can walk every state unattended. It never touches verification: it just clicks Download
 * and Restart, and logs that it did.
 */
function autotestMaybe() {
  if (process.env.MYTUTOROS_UPDATE_AUTOTEST !== "1") return;
  if (updateState.phase === updateStateModule.PHASES.IDLE && !updateAutotest.checked) {
    // After a relaunch the feed has nothing newer; press the manual check once so the "you're up
    // to date" receipt can be captured too.
    updateAutotest.checked = true;
    setTimeout(() => {
      appendLog("update autotest: pressing check");
      checkForUpdates({ manual: true });
    }, 4000).unref?.();
  }
  if (updateState.phase === updateStateModule.PHASES.AVAILABLE && !updateAutotest.downloaded) {
    updateAutotest.downloaded = true;
    setTimeout(() => {
      appendLog("update autotest: pressing download");
      void handleUpdateAction("download");
    }, 2500).unref?.();
  }
  if (updateState.phase === updateStateModule.PHASES.READY && !updateAutotest.restarted) {
    updateAutotest.restarted = true;
    setTimeout(() => {
      appendLog("update autotest: pressing restart");
      void handleUpdateAction("restart");
    }, 2500).unref?.();
  }
}

/** One handler for the card, tray and menu: the same action whichever surface asked. */
async function handleUpdateAction(action) {
  switch (action) {
    case "download": {
      applyUpdateEvent({ type: "download-started" });
      try {
        await autoUpdater().downloadUpdate();
      } catch (error) {
        appendLog(`download failed: ${error.message}`);
        applyUpdateEvent({ type: "download-failed", kind: "failed", message: error.message });
      }
      return;
    }
    case "restart": {
      applyUpdateEvent({ type: "install-started" });
      try {
        await installUpdate();
      } catch (error) {
        appendLog(`install failed: ${error.message}`);
        applyUpdateEvent({ type: "install-failed", message: error.message });
      }
      return;
    }
    case "retry":
      checkForUpdates({ manual: true });
      return;
    case "release-page": {
      // The public release page in the browser, never an in-app notes viewer.
      const page = updateStateModule.releasesPageUrl(updateModule.DEFAULT_FEED_CONFIG.feedUrl);
      if (!page) {
        appendLog("release page: the configured feed has no public release page");
        return;
      }
      appendLog(`release page: opening ${page}`);
      void shell.openExternal(page);
      return;
    }
    case "logs":
      void shell.openPath(logsDir());
      return;
    case "dismiss":
      applyUpdateEvent({ type: "user-later" });
      return;
    case "hide":
    case "close":
      applyUpdateEvent({ type: "hide-card" });
      return;
    default:
      return;
  }
}

ipcMain.on("update:action", (_event, id) => {
  void handleUpdateAction(id);
});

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
    applyUpdateEvent({
      type: "update-available",
      version: info.version,
      size: info.files && info.files[0] ? info.files[0].size : null,
    });
  });
  updater.on("update-not-available", () => {
    appendLog("no update available");
    const manual = updateCheckManual;
    applyUpdateEvent({ type: "no-update", manual });
    if (manual) {
      // The "you're up to date" card is a receipt for a manual check, not a notification.
      setTimeout(() => applyUpdateEvent({ type: "hide-card" }), 5000).unref?.();
    }
  });
  updater.on("download-progress", progress => {
    applyUpdateEvent({
      type: "download-progress",
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    });
    if (Math.round(progress.percent) >= 100) {
      applyUpdateEvent({ type: "download-complete" });
    }
  });
  updater.on("update-downloaded", info => {
    appendLog(`update downloaded and verified: ${info.version}`);
    applyUpdateEvent({ type: "update-verified", version: info.version });
  });
  updater.on("error", error => {
    const described = updateModule.describeUpdateError(error);
    appendLog(`update error (${described.kind}): ${described.message}`);
    applyUpdateEvent({ type: "download-failed", kind: described.kind, message: described.message });
  });
}

function checkForUpdates({ manual }) {
  // A check must never race an update already in flight; the reducer guards the state, this keeps
  // the network call off as well.
  if (
    [
      updateStateModule.PHASES.DOWNLOADING,
      updateStateModule.PHASES.VERIFYING,
      updateStateModule.PHASES.READY,
      updateStateModule.PHASES.INSTALLING,
    ].includes(updateState.phase)
  ) {
    return;
  }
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
  applyUpdateEvent({ type: "check-started", manual });
  autoUpdater()
    .checkForUpdates()
    .catch(error => appendLog(`update check failed: ${error.message}`));
}

async function installUpdate() {
  quitting = true;
  // An explicitly isolated profile must survive the NSIS relaunch, which drops CLI args and the
  // startup environment: leave the short-lived marker the relaunched app consumes (item 232).
  if (profileIsExplicit) {
    const written = profileModule.writeRelaunchMarker({ userData: app.getPath("userData"), home: homePath });
    appendLog(`update relaunch profile marker: ${written.length ? written.join(", ") : "could not be written"}`);
  }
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
      `Services: ${isStackUp() ? `running at ${activeWebUrl}` : "stopped"}`,
      `After this window closes: ${
        settings && settings.keepStackWarm !== false ? "local services stay warm for the next launch" : "local services stop"
      }`,
    ].join("\n"),
    buttons: ["OK"],
  });
}

function setKeepStackWarm(value) {
  settings.keepStackWarm = Boolean(value);
  settingsModule.saveSettings(app.getPath("userData"), settings);
  Menu.setApplicationMenu(buildMenu());
  appendLog(`local services stay warm after quit: ${settings.keepStackWarm ? "yes" : "no"}`);
}

async function stopServicesNow() {
  if (!isStackUp()) {
    await dialog.showMessageBox(appWindow || undefined, {
      type: "info",
      title: APP_TITLE,
      message: "The local services are already stopped.",
      buttons: ["OK"],
    });
    return;
  }
  await stopRuntime();
  appendLog("local services stopped from the menu");
  await dialog.showMessageBox(appWindow || undefined, {
    type: "info",
    title: APP_TITLE,
    message: "The local services are stopped.",
    detail: "Use Runtime > Start local services to start them again, or open MyTutorOS as usual.",
    buttons: ["OK"],
  });
}

async function startServicesNow() {
  if (stackBusy || isStackUp()) return;
  try {
    await startMonolithWithRecovery();
    await openApp(activeWebUrl);
  } catch (error) {
    appendLog(`start from the menu failed: ${error.message}`);
    await showFatal(error.message);
  }
}

function quitStoppingServices() {
  stopOnQuit = true;
  app.quit();
}

function buildMenu() {
  // Mailpit and DevTools are development aids, not part of a consumer build. The local mail sink
  // keeps running either way; MYTUTOROS_DEV_TOOLS=1 brings both handles back for support work.
  const devTools = !app.isPackaged || process.env.MYTUTOROS_DEV_TOOLS === "1";
  return Menu.buildFromTemplate([
    {
      label: "Runtime",
      submenu: [
        { id: "backup-now", label: "Back up data now", click: () => void backupNow() },
        { id: "restore-backup", label: "Restore from backup...", click: () => void restoreBackup() },
        { type: "separator" },
        {
          id: "keep-stack-warm",
          label: "Keep local services running after this window closes",
          type: "checkbox",
          checked: Boolean(settings && settings.keepStackWarm !== false),
          click: item => setKeepStackWarm(item.checked),
        },
        { label: "Stop local services now", click: () => void stopServicesNow() },
        { label: "Start local services", click: () => void startServicesNow() },
        { label: "Stop local services and quit", click: () => quitStoppingServices() },
        { type: "separator" },
        { label: "Open data folder", click: () => shell.openPath(homePath) },
        { label: "Open logs", click: () => shell.openPath(logsDir()) },
        ...(devTools
          ? [{ label: "Open local mail inbox", click: () => shell.openExternal(activeMailUrl) }]
          : []),
      ],
    },
    {
      label: "Help",
      submenu: [
        { label: updateMenuEntryLabel(), click: () => updateMenuEntryAction() },
        { label: "About MyTutorOS", click: () => void showAbout() },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        ...(devTools ? [{ role: "toggleDevTools" }] : []),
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
    checks.push([
      "desktop local secret created once and reaches the API env",
      first.secrets.desktopLocalSecret === second.secrets.desktopLocalSecret &&
        typeof first.secrets.desktopLocalSecret === "string" &&
        first.secrets.desktopLocalSecret.length >= 32 &&
        config.platformEnv(home, first.secrets).MYTUTOROS_DESKTOP_LOCAL_SECRET ===
          first.secrets.desktopLocalSecret,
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
    warmstack.write(home, { version: "0.0.0", runtimeRoot: "C:\\runtime", pids: { web: 1234 } });
    checks.push(["warm stack state round-trips", warmstack.read(home)?.pids?.web === 1234]);
    warmstack.clear(home);
    let clock = 0;
    const smokeTrace = new StartupTrace({ run: "smoke", clock: () => (clock += 100), log: () => {} });
    smokeTrace.mark("app-ready");
    smokeTrace.mark("app-ready");
    smokeTrace.mark("ready");
    checks.push([
      "startup stages are recorded once and stay monotonic",
      smokeTrace.get("app-ready") === 100 && smokeTrace.get("ready") === 200,
    ]);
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
} else if (process.argv.includes("--stop-services")) {
  app.whenReady().then(stopServicesOnly);
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    // The lock is keyed on the app's userData folder, so this copy is a second launch of the same
    // profile. It used to quit without a word; say why first. The running copy brings its window
    // forward in its second-instance handler.
    dialog.showErrorBox(
      "MyTutorOS is already open",
      "This MyTutorOS profile is already running, so this copy has stopped. Use the window that is already open.",
    );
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
      if (appWindow === null && runtime && runtime.running) void openApp(activeWebUrl);
    });

    app.on("before-quit", event => {
      if (updateTray) {
        updateTray.destroy();
        updateTray = null;
      }
      if (quitting || !runtime || !isStackUp()) return;
      // Closing the window leaves the detached services running for the next launch. That is the
      // warm start; Runtime > Stop local services and quit (or the setting) is the clean stop.
      if (settings && settings.keepStackWarm !== false && !stopOnQuit) {
        appendLog("window closed; local services stay warm for the next launch");
        runtime.saveWarmState();
        quitting = true;
        return;
      }
      event.preventDefault();
      quitting = true;
      void stopRuntime().finally(() => app.quit());
    });
  }
}

// Exported for the menu test; Electron ignores a main module's exports.
module.exports = { buildMenu };

