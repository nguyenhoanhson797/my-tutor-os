/**
 * The marketplace session, sealed at rest and owned by the main process.
 *
 * The marketplace sign-in (an access token and a refresh token) is a credential, so it gets the same
 * treatment as the desktop's other secrets (secrets.js): encrypted with Windows DPAPI through
 * Electron's safeStorage, in the desktop home under `secrets/`. Two differences, on purpose:
 *
 * - It lives in its own file, `secrets/marketplace-session.json`, never in desktop-secrets.json.
 *   That file holds the database password and the key that seals provider keys; the page must not
 *   be able to reach them, and nothing here can.
 * - There is no plain-text fallback. secrets.js stores its file as plain text when Windows cannot
 *   encrypt, because the desktop cannot start without it. A sign-in can always be done again, so
 *   when sealing is unavailable the session is kept in this process's memory only and is gone when
 *   the app quits.
 *
 * The vault stores one opaque string. The session keeper (below) is the only thing that gives it a
 * meaning: it serialises the record, holds the in-memory fallback, and is what the transport
 * (marketplace-transport.js) reads the bearer from. The page never sees a token: the IPC handlers
 * here answer only the product's own origin, and answer with the session's timing (when it lapses,
 * whose it is, whether it is sealed), never its strings. Nothing here ever logs a value.
 *
 * `box` is the safeStorage adapter from main.js: { available(), encrypt(text), decrypt(base64) }, all
 * async. Tests pass a fake box.
 */

const fs = require("node:fs");
const path = require("node:path");

/**
 * Renderer -> main. There is no `save`: the page never holds a token, so it has nothing to write.
 * Main stores the pair itself when the marketplace issues it (see marketplace-transport.js).
 */
const CHANNELS = Object.freeze({
  /** Could a session be sealed on this machine? */
  available: "mytutoros:marketplace-tokens:available",
  /** The session's timing, or null: { accessExpiresAt, refreshExpiresAt, accountId, sealed }. No token. */
  load: "mytutoros:marketplace-tokens:load",
  /** Forget the session. */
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

/** A session record as the keeper stores it; null when the text is not one. */
function parseSession(raw) {
  try {
    const value = JSON.parse(raw);
    if (
      value &&
      typeof value.accessToken === "string" && value.accessToken &&
      typeof value.refreshToken === "string" && value.refreshToken &&
      typeof value.accountId === "string" &&
      Number.isFinite(value.accessExpiresAt) &&
      Number.isFinite(value.refreshExpiresAt)
    ) {
      return {
        accessToken: value.accessToken,
        refreshToken: value.refreshToken,
        accessExpiresAt: value.accessExpiresAt,
        refreshExpiresAt: value.refreshExpiresAt,
        accountId: value.accountId,
      };
    }
  } catch {
    /* an unreadable record is the same as none */
  }
  return null;
}

/**
 * The one holder of the marketplace session in this process.
 *
 * `current()` is for the transport only: it is the only place a token string leaves the keeper, and
 * the transport is the only caller. `stamp()` is what the page may know. Writes are serialised and
 * carry the epoch the request started in, so a sign-in or refresh that lands after the person
 * signed out is dropped instead of bringing the session back.
 *
 * @param {object} options
 * @param {ReturnType<typeof createTokenVault>} options.vault
 * @param {(line: string) => void} [options.log]
 */
function createSessionKeeper({ vault, log = () => {} }) {
  // A session the vault could not seal. Never written anywhere.
  let memory = null;
  // Bumped by every clear(); a write that started before it is stale.
  let epoch = 0;
  let queue = Promise.resolve();
  const serialised = task => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  async function current() {
    if (memory) return memory;
    const raw = await vault.load();
    if (raw === null) return null;
    const record = parseSession(raw);
    if (!record) {
      log("marketplace session record is not one this build reads and was removed");
      await vault.clear();
    }
    return record;
  }

  return {
    available: () => vault.available(),
    epoch: () => epoch,
    current,

    /** What the page may know: no token string, ever. Null when there is no session. */
    async stamp() {
      const record = await current();
      if (!record) return null;
      return {
        accessExpiresAt: record.accessExpiresAt,
        refreshExpiresAt: record.refreshExpiresAt,
        accountId: record.accountId,
        sealed: memory === null,
      };
    },

    /**
     * Keep a new pair. Resolves "sealed" (in the vault), "memory" (the vault could not seal it) or
     * "stale" (the session was cleared after `startedEpoch`; nothing is kept).
     */
    replace(record, startedEpoch) {
      return serialised(async () => {
        if (startedEpoch !== epoch) return "stale";
        if (await vault.save(JSON.stringify(record))) {
          memory = null;
          return "sealed";
        }
        // Not sealable: hold it in memory, and do not leave an older (now rotated) record on disk.
        await vault.clear();
        memory = record;
        return "memory";
      });
    },

    clear() {
      epoch += 1;
      return serialised(async () => {
        memory = null;
        return vault.clear();
      });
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
 * Register the renderer -> main token channels. The page asks whether a session could be sealed, what
 * its timing is, and to forget it. It cannot read or write a token.
 *
 * Returns the handlers keyed by channel so tests can drive them without an Electron instance. A
 * call from any other origin is refused and logged without its arguments.
 */
function registerMarketplaceTokens({ ipcMain, keeper, trustedOrigins, log = () => {} }) {
  const guarded = (name, fallback, run) => async event => {
    if (!isTrustedSender(event, trustedOrigins)) {
      log(`marketplace token ${name} refused (untrusted sender)`);
      return fallback;
    }
    return run();
  };
  const handlers = {
    [CHANNELS.available]: guarded("available", false, () => keeper.available()),
    [CHANNELS.load]: guarded("load", null, () => keeper.stamp()),
    [CHANNELS.clear]: guarded("clear", false, () => keeper.clear()),
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
  return handlers;
}

module.exports = {
  CHANNELS,
  MAX_VALUE_LENGTH,
  createSessionKeeper,
  createTokenVault,
  isTrustedSender,
  registerMarketplaceTokens,
  tokensFile,
};
