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

/**
 * Turn an electron-updater failure into a message that fits the feed actually in use. A public
 * feed with no release answers 404; electron-updater reports that as a missing authentication
 * token, which sends the reader looking for a token that does not exist.
 */
function describeUpdateError(error) {
  const status = Number(error?.statusCode || error?.status || 0);
  const message = String(error?.message || error || "");
  const code = String(error?.code || "");
  if (
    status === 404 ||
    code.includes("CHANNEL_FILE_NOT_FOUND") ||
    /\b404\b/.test(message) ||
    /cannot find latest\.ya?ml/i.test(message)
  ) {
    return {
      kind: "no-release",
      message: "The release feed has no published release yet. Nothing is wrong with this copy of MyTutorOS.",
    };
  }
  if (status === 401 || status === 403 || /authentication token|\b401\b|\b403\b/i.test(message)) {
    return {
      kind: "refused",
      message: "The release feed refused the request. A public feed needs no token; check that the feed URL is correct.",
    };
  }
  return {
    kind: "failed",
    message: "The release feed did not give a usable update. Your data and this version are unchanged.",
  };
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
  describeUpdateError,
  normalizeFeedUrl,
  parseVersion,
  resolveFeedUrl,
};
