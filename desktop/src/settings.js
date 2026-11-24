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
  };
}

function loadSettings(userData) {
  const fallback = defaults(userData);
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return {
      home: typeof parsed.home === "string" && parsed.home.trim() ? parsed.home : fallback.home,
      updateFeedUrl: typeof parsed.updateFeedUrl === "string" ? parsed.updateFeedUrl : fallback.updateFeedUrl,
    };
  } catch {
    return fallback;
  }
}

function saveSettings(userData, settings) {
  fs.mkdirSync(userData, { recursive: true });
  const value = {
    home: String(settings.home || "").trim() || defaults(userData).home,
    updateFeedUrl: String(settings.updateFeedUrl || "").trim(),
  };
  const target = settingsFile(userData);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8" });
  fs.renameSync(temporary, target);
  return value;
}

module.exports = { defaults, loadSettings, saveSettings, settingsFile };
