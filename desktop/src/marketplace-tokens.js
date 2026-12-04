/**
 * The marketplace tokens, sealed at rest and handed to the product page over a narrow bridge.
 *
 * The page's marketplace sign-in (an access token and a refresh token) is a credential, so it gets
 * the same treatment as the desktop's other secrets (secrets.js): encrypted with Windows DPAPI
 * through Electron's safeStorage, in the desktop home under `secrets/`. Two differences, on
 * purpose:
 *
 * - It lives in its own file, `secrets/marketplace-session.json`, never in desktop-secrets.json.
 *   That file holds the database password and the key that seals provider keys; the page must not
 *   be able to reach them, and nothing here can.
 * - There is no plain-text fallback. secrets.js stores its file as plain text when Windows cannot
 *   encrypt, because the desktop cannot start without it. A sign-in can always be done again, so
 *   when sealing is unavailable `save` refuses and the page keeps the tokens in memory only.
 *
 * The vault stores one opaque string (the page serialises its own record). The IPC handlers answer
 * only the product's own origin, and nothing here ever logs a value.
 *
 * `box` is the safeStorage adapter from main.js: { available(), encrypt(text), decrypt(base64) }, all
 * async. Tests pass a fake box.
 */

const fs = require("node:fs");
const path = require("node:path");

const CHANNELS = Object.freeze({
  available: "mytutoros:marketplace-tokens:available",
  load: "mytutoros:marketplace-tokens:load",
  save: "mytutoros:marketplace-tokens:save",
  clear: "mytutoros:marketplace-tokens:clear",
});

/** An access token, a refresh token and a few timestamps are well under a kilobyte. */
const MAX_VALUE_LENGTH = 16 * 1024;

function tokensFile(home) {
  return path.join(home, "secrets", "marketplace-session.json");
}

/**
 * @param {object} options
 * @param {() => string|null} options.getHome  the desktop home; null until it is resolved
 * @param {object|null} options.box            the safeStorage adapter, or null
 * @param {(line: string) => void} [options.log]
 */
function createTokenVault({ getHome, box, log = () => {} }) {
  async function canSeal() {
    try {
      return Boolean(getHome() && box && (await box.available()));
    } catch {
      return false;
    }
  }

  function remove(file) {
    try {
      fs.rmSync(file, { force: true });
    } catch (error) {
      log(`marketplace session file could not be removed: ${error.code || "error"}`);
    }
  }

  return {
    available: canSeal,

    /** The stored string, or null when there is none or it cannot be opened. */
    async load() {
      const home = getHome();
      if (!home) return null;
      const file = tokensFile(home);
      let record;
      try {
        record = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") {
          log("marketplace session file is unreadable and was removed");
          remove(file);
        }
        return null;
      }
      // Only a sealed record is ever honoured: a plain one would be a credential at rest.
      if (!record || record.encryption !== "dpapi" || typeof record.data !== "string") {
        log("marketplace session file is not sealed and was removed");
        remove(file);
        return null;
      }
      if (!(await canSeal())) return null;
      try {
        const value = await box.decrypt(record.data);
        return typeof value === "string" && value.length <= MAX_VALUE_LENGTH ? value : null;
      } catch {
        log("marketplace session could not be opened and was removed");
        remove(file);
        return null;
      }
    },

    /** True when the value was sealed and written; false when it was not (nothing is written). */
    async save(value) {
      if (typeof value !== "string" || !value || value.length > MAX_VALUE_LENGTH) return false;
      if (!(await canSeal())) return false;
      try {
        const file = tokensFile(getHome());
        const record = { version: 1, encryption: "dpapi", data: await box.encrypt(value) };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temporary = `${file}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(temporary, file);
        return true;
      } catch (error) {
        log(`marketplace session could not be saved: ${error.code || "error"}`);
        return false;
      }
    },

    async clear() {
      const home = getHome();
      if (home) remove(tokensFile(home));
      return true;
    },
  };
}

/** True when the IPC call came from a page of the product's own origin. */
function isTrustedSender(event, origins) {
  try {
    const url = event && event.senderFrame && event.senderFrame.url;
    return typeof url === "string" && origins.includes(new URL(url).origin);
  } catch {
    return false;
  }
}

/**
 * Register the renderer -> main half of the bridge.
 *
 * Returns the handlers keyed by channel so tests can drive them without an Electron instance. A
 * call from any other origin is refused and logged without its arguments.
 */
function registerMarketplaceTokens({ ipcMain, vault, trustedOrigins, log = () => {} }) {
  const guarded = (name, fallback, run) => async (event, ...args) => {
    if (!isTrustedSender(event, trustedOrigins)) {
      log(`marketplace token ${name} refused (untrusted sender)`);
      return fallback;
    }
    return run(...args);
  };
  const handlers = {
    [CHANNELS.available]: guarded("available", false, () => vault.available()),
    [CHANNELS.load]: guarded("load", null, () => vault.load()),
    [CHANNELS.save]: guarded("save", false, value => vault.save(value)),
    [CHANNELS.clear]: guarded("clear", false, () => vault.clear()),
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
  return handlers;
}

module.exports = {
  CHANNELS,
  MAX_VALUE_LENGTH,
  createTokenVault,
  isTrustedSender,
  registerMarketplaceTokens,
  tokensFile,
};
