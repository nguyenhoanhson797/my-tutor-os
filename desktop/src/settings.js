/** Per-user desktop settings: where the home lives and where updates are announced. */

const fs = require("node:fs");
const path = require("node:path");

function settingsFile(userData) {
  return path.join(userData, "settings.json");
}

function defaults(userData) {
  return {
    home: process.env.MYTUTOROS_HOME || path.join(userData, "home"),
    updateUrl: process.env.MYTUTOROS_UPDATE_URL || "",
  };
}

function loadSettings(userData) {
  const fallback = defaults(userData);
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return {
      home: typeof parsed.home === "string" && parsed.home.trim() ? parsed.home : fallback.home,
      updateUrl: typeof parsed.updateUrl === "string" ? parsed.updateUrl : fallback.updateUrl,
    };
  } catch {
    return fallback;
  }
}

function saveSettings(userData, settings) {
  fs.mkdirSync(userData, { recursive: true });
  const value = {
    home: String(settings.home || "").trim() || defaults(userData).home,
    updateUrl: String(settings.updateUrl || "").trim(),
  };
  const target = settingsFile(userData);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, target);
  return value;
}

module.exports = { defaults, loadSettings, saveSettings, settingsFile };
