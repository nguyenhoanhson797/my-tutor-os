/**
 * External links from the product page to the operating system's browser.
 *
 * The window denies `window.open` and runs sandboxed with context isolation, so the web app can
 * only leave the app through the narrow bridge in preload.js. Both sides of that bridge use the
 * same rule: a string, at most MAX_URL_LENGTH characters, parsing as http:, https: or mailto:.
 * Everything else - file:, javascript:, data:, chrome:, malformed input, non-strings - is refused
 * before it can reach `shell.openExternal`.
 *
 * This module is required by main.js; preload.js cannot require it because a sandboxed preload may
 * only load `electron` and a few Node builtins, so it repeats the same three-protocol check there.
 */
const CHANNEL = "mytutoros:open-external";
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const MAX_URL_LENGTH = 2048;

/** The normalized URL when it may be opened outside the app, otherwise null. */
function parseExternalUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > MAX_URL_LENGTH) return null;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  return parsed.toString();
}

/**
 * Register the renderer -> main half of the bridge.
 *
 * Returns the handler so tests can drive the whole matrix without an Electron instance. The refused
 * case is logged without the address: a link can carry a token in its query string.
 */
function registerExternalLinks({ ipcMain, shell, log = () => {} }) {
  const handler = async (_event, value) => {
    const url = parseExternalUrl(value);
    if (!url) {
      log(`external link refused (type=${Array.isArray(value) ? "array" : typeof value})`);
      return false;
    }
    await shell.openExternal(url);
    return true;
  };
  ipcMain.handle(CHANNEL, handler);
  return handler;
}

module.exports = { ALLOWED_PROTOCOLS, CHANNEL, MAX_URL_LENGTH, parseExternalUrl, registerExternalLinks };
