/**
 * Isolated packaged-test profile resolution (item 232).
 *
 * A packaged launch can be pointed at a throwaway profile so it can never share the real
 * profile's lock, settings or data home:
 *
 *   MyTutorOS.exe --user-data-dir=<dir>     (direct launch)
 *   MYTUTOROS_USER_DATA_DIR=<dir>           (env; also MYTUTOROS_HOME for the data home)
 *
 * Two facts shape this module, both measured in the item 184 proof:
 *   - The APPDATA environment variable does not isolate Electron's userData on Windows
 *     (known folders win), and an existing settings.json in the real userData wins over
 *     MYTUTOROS_HOME for the data home. So isolation must be applied to app's userData
 *     path before the single-instance lock, and MYTUTOROS_HOME must win over a saved home.
 *   - The NSIS auto-relaunch after an update carries only --updated: it drops CLI args and
 *     the environment the app was started with. The one place both the quitting app and the
 *     relaunched app compute the same path regardless of profile is the updater cache
 *     (LOCALAPPDATA\<updaterCacheDirName>\pending). So at install time an explicitly
 *     isolated profile writes a short-lived marker there; the next launch consumes it
 *     (reads, applies, deletes) instead of landing on the default real profile. The marker
 *     is written only for an explicitly isolated profile, expires quickly, and is deleted
 *     on first read either way, so a normal launch hours later is never redirected.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MARKER_NAME = "profile-isolation.json";
// updaterCacheDirName from app-update.yml (shipped). Keep in step with it.
const UPDATER_CACHE_DIR_NAME = "mytutoros-monolith-desktop-updater";
const MARKER_TTL_MS = 10 * 60 * 1000;

function parseUserDataArg(argv) {
  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    if (arg.startsWith("--user-data-dir=")) {
      const value = arg.slice("--user-data-dir=".length).trim();
      if (value) return value;
    } else if (arg === "--user-data-dir" && i + 1 < args.length && String(args[i + 1]).trim()) {
      return String(args[i + 1]).trim();
    }
  }
  return null;
}

/** The explicitly requested isolated userData dir, or null. CLI arg wins over env: it is per-launch intent. */
function resolveIsolatedUserData({ argv = process.argv, env = process.env } = {}) {
  return parseUserDataArg(argv) || String(env.MYTUTOROS_USER_DATA_DIR || "").trim() || null;
}

/**
 * Where the extracted runtime cache lives (item 463). An explicitly isolated profile extracts
 * under its own data home, so a second profile never writes into (or cleans up) the default
 * profile's shared LocalAppData runtime tree. The default profile keeps the shared cache.
 */
function profileRuntimeCacheRoot({ explicit = false, homePath = "", localAppData = "", userData = "" } = {}) {
  if (explicit && homePath) return path.resolve(homePath);
  const local = String(localAppData || "").trim();
  if (local) return path.join(local, "MyTutorOS");
  return userData ? path.resolve(userData) : "";
}

function markerPaths({ env = process.env, homedir = os.homedir() } = {}) {
  const paths = [];
  const local = String(env.LOCALAPPDATA || "").trim();
  if (local) paths.push(path.join(local, UPDATER_CACHE_DIR_NAME, "pending", MARKER_NAME));
  const home = String(homedir || "").trim();
  if (home) paths.push(path.join(home, "AppData", "Local", UPDATER_CACHE_DIR_NAME, "pending", MARKER_NAME));
  return [...new Set(paths)];
}

/** Record the current isolated profile for the relaunched app. Returns the paths written. */
function writeRelaunchMarker({ userData, home }, { env = process.env, homedir = os.homedir(), now = Date.now() } = {}) {
  const body = `${JSON.stringify({ userData: path.resolve(userData), home: home ? path.resolve(home) : "", writtenAt: now })}\n`;
  const written = [];
  for (const target of markerPaths({ env, homedir })) {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, body, "utf8");
      written.push(target);
    } catch {
      // A marker that cannot be written degrades to the pre-232 behaviour; never block an install on it.
    }
  }
  return written;
}

function readMarkerFile(target, now) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(target, "utf8"));
  } catch {
    return null;
  }
  const userData = typeof parsed.userData === "string" ? parsed.userData.trim() : "";
  const writtenAt = Number(parsed.writtenAt);
  const fresh = userData && Number.isFinite(writtenAt) && now - writtenAt >= 0 && now - writtenAt <= MARKER_TTL_MS;
  if (!fresh) return null;
  return { userData: path.resolve(userData), home: typeof parsed.home === "string" ? parsed.home.trim() : "" };
}

/**
 * Consume a fresh relaunch marker left by an isolated profile's install. Every marker file
 * seen is deleted (consumed or expired), so one install redirects at most one launch.
 */
function readRelaunchMarker({ env = process.env, homedir = os.homedir(), now = Date.now() } = {}) {
  let found = null;
  for (const target of markerPaths({ env, homedir })) {
    if (!fs.existsSync(target)) continue;
    const marker = readMarkerFile(target, now);
    try {
      fs.rmSync(target, { force: true });
    } catch {
      // Deletion is best-effort; expiry still bounds any later read.
    }
    if (!found && marker) found = marker;
  }
  return found;
}

module.exports = {
  MARKER_NAME,
  MARKER_TTL_MS,
  UPDATER_CACHE_DIR_NAME,
  parseUserDataArg,
  resolveIsolatedUserData,
  profileRuntimeCacheRoot,
  markerPaths,
  writeRelaunchMarker,
  readRelaunchMarker,
};
