/** Per-user desktop settings: where the home lives, which runtime serves it, and updates. */

const fs = require("node:fs");
const path = require("node:path");

const RUNTIMES = new Set(["device", "compose"]);

function settingsFile(userData) {
  return path.join(userData, "settings.json");
}

function defaultRuntime() {
  const configured = String(process.env.MYTUTOROS_RUNTIME || "").trim().toLowerCase();
  return RUNTIMES.has(configured) ? configured : "device";
}

function defaults(userData) {
  return {
    home: process.env.MYTUTOROS_HOME || path.join(userData, "home"),
    runtime: defaultRuntime(),
    updateUrl: process.env.MYTUTOROS_UPDATE_URL || "",
  };
}

function loadSettings(userData) {
  const fallback = defaults(userData);
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(userData), "utf8"));
    return {
      home: typeof parsed.home === "string" && parsed.home.trim() ? parsed.home : fallback.home,
      runtime: RUNTIMES.has(parsed.runtime) ? parsed.runtime : fallback.runtime,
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
    runtime: RUNTIMES.has(settings.runtime) ? settings.runtime : defaults(userData).runtime,
    updateUrl: String(settings.updateUrl || "").trim(),
  };
  const target = settingsFile(userData);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, target);
  return value;
}

module.exports = { RUNTIMES, defaults, loadSettings, saveSettings, settingsFile };
