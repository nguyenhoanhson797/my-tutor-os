/**
 * Update feed for the desktop app.
 *
 * The app asks electron-updater, which reads `latest.yml` from a feed directory, compares the
 * version, downloads the installer and checks its SHA-512 against the manifest before it installs.
 * The feed is a plain URL: the default is the public releases repository, and a local directory
 * server can be used for tests. A feed URL never carries credentials, so no token is ever stored in
 * the app or in its settings.
 */

const DEFAULT_FEED_CONFIG = require("../config/update.json");

class UpdateError extends Error {}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value || "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

/**
 * Normalize a feed base URL: https, or http on loopback for tests. Credentials, query strings and
 * fragments are refused. The result ends with a slash so the manifest name can be appended.
 */
function normalizeFeedUrl(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new UpdateError("The update feed is not a valid URL.");
  }
  if (url.username || url.password) {
    throw new UpdateError("The update feed URL must not contain credentials. Public releases need no token.");
  }
  if (url.search || url.hash) throw new UpdateError("The update feed URL must not have a query or fragment.");
  const loopback = LOOPBACK.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new UpdateError("The update feed must use https (http is allowed only on 127.0.0.1 for tests).");
  }
  url.pathname = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  return url.href;
}

/** The effective feed: environment, then the user's settings, then the build's default. */
function resolveFeedUrl({ envValue = "", settingsValue = "", config = DEFAULT_FEED_CONFIG } = {}) {
  return normalizeFeedUrl(envValue || settingsValue || config.feedUrl || "");
}

/** Point an electron-updater instance at a generic feed and turn off its automatic behaviour. */
function configureUpdater(updater, feedUrl, logger) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  if (logger) updater.logger = logger;
  if (!feedUrl) throw new UpdateError("No update feed is configured.");
  updater.setFeedURL({ provider: "generic", url: feedUrl });
  return updater;
}

module.exports = {
  DEFAULT_FEED_CONFIG,
  UpdateError,
  compareVersions,
  configureUpdater,
  normalizeFeedUrl,
  parseVersion,
  resolveFeedUrl,
};
