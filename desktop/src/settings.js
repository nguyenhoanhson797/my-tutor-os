/** Per-user desktop settings: where the home lives and where updates come from. */

const fs = require("node:fs");
const path = require("node:path");

function settingsFile(userData) {
  return path.join(userData, "settings.json");
}

function defaults(userData) {
  return {
    home: String(process.env.MYTUTOROS_HOME || "").trim() || path.join(userData, "home"),
    updateFeedUrl: String(process.env.MYTUTOROS_UPDATE_FEED_URL || "").trim(),
    // The local services stay warm after the window closes, so the next launch paints the product
    // in a few seconds. Off means every start is a cold stack start (30-70 s on the test machine).
    keepStackWarm: true,
  };
}

/** The explicit MYTUTOROS_HOME override for this launch, or "" when unset. */
function envHome() {
  return String(process.env.MYTUTOROS_HOME || "").trim();
}

function loadSettings(userData) {
  const fallback = defaults(userData);
  const file = settingsFile(userData);
  const saved = fs.existsSync(file);
  let settings;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    settings = {
      // An explicit MYTUTOROS_HOME wins over the saved home (item 232): an existing profile's
      // settings.json must not silently redirect an isolated test launch onto the real home.
      // saveSettings preserves the saved home on disk in that case, so this stays session-only.
      home: envHome() || (typeof parsed.home === "string" && parsed.home.trim() ? parsed.home : fallback.home),
      updateFeedUrl: typeof parsed.updateFeedUrl === "string" ? parsed.updateFeedUrl : fallback.updateFeedUrl,
      keepStackWarm: typeof parsed.keepStackWarm === "boolean" ? parsed.keepStackWarm : fallback.keepStackWarm,
    };
  } catch {
    settings = fallback;
  }
  // electron-updater relaunches the app after an update without the environment it was started
  // with. Persist an explicit feed override so the next start still points at the same feed.
  const envFeed = String(process.env.MYTUTOROS_UPDATE_FEED_URL || "").trim();
  if (envFeed && (!saved || envFeed !== settings.updateFeedUrl)) {
    settings.updateFeedUrl = envFeed;
    saveSettings(userData, settings);
  }
  return settings;
}

/** The home recorded in an existing settings file, or "" when there is none to read. */
function savedHome(userData) {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return typeof parsed.home === "string" ? parsed.home.trim() : "";
  } catch {
    return "";
  }
}

function saveSettings(userData, settings) {
  fs.mkdirSync(userData, { recursive: true });
  // MYTUTOROS_HOME is a per-launch override (item 232): never persist it over a different home
  // an existing settings file already records. That file may belong to the real profile while
  // only the home was isolated for this launch; writing the override home into it would
  // redirect the owner's next ordinary launch. With no existing file, the profile is new and
  // the override home is its home to record.
  const override = envHome();
  const recorded = savedHome(userData);
  const preserveRecorded = override && recorded && recorded !== override;
  const value = {
    home: preserveRecorded ? recorded : String(settings.home || "").trim() || defaults(userData).home,
    updateFeedUrl: String(settings.updateFeedUrl || "").trim(),
    keepStackWarm: settings.keepStackWarm !== false,
  };
  const target = settingsFile(userData);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8" });
  fs.renameSync(temporary, target);
  return value;
}

module.exports = { defaults, loadSettings, saveSettings, settingsFile, envHome, savedHome };
