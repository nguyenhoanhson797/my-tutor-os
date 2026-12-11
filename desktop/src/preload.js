/**
 * The only bridge between the product page and the desktop shell.
 *
 * `contextBridge` exposes exactly one object, `window.mytutorosDesktop`, with three members:
 *
 * - `openExternal(url)`: the product's shared/app/external-links.ts calls it and falls back to a
 *   copy dialog when it is absent.
 * - `marketplaceTokens`: three async functions (available, load, clear) about the marketplace
 *   session the main process holds. `load` answers the session's timing (when it lapses, whose it
 *   is), never a token; there is no way to write one. See marketplace-tokens.js.
 * - `marketplaceTransport`: `status()` (is the marketplace on for this build) and `send(request)`,
 *   the one way the page reaches the marketplace. The main process makes the HTTPS call and adds the
 *   bearer itself; the page chooses only `auth: "none" | "session" | "refresh"`, and gets back the
 *   parsed body or a typed error, never a token or a header. See marketplace-transport.js.
 *
 * Nothing else in the page can reach Electron.
 *
 * sandbox: true means this preload may only require `electron` and a few Node builtins, so the
 * protocol rule is repeated here rather than imported from external-links.js. The main process
 * applies the same rule again in its IPC handler: this copy is convenience, not the authority.
 */
const { contextBridge, ipcRenderer } = require("electron");

const CHANNEL = "mytutoros:open-external";
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const MAX_URL_LENGTH = 2048;

function isAllowedExternalUrl(value) {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text || text.length > MAX_URL_LENGTH) return false;
  try {
    return ALLOWED_PROTOCOLS.has(new URL(text).protocol);
  } catch {
    return false;
  }
}

// Repeated from marketplace-tokens.js and marketplace-transport.js (a sandboxed preload cannot require
// them); a test keeps them equal.
const TOKEN_CHANNELS = {
  available: "mytutoros:marketplace-tokens:available",
  load: "mytutoros:marketplace-tokens:load",
  clear: "mytutoros:marketplace-tokens:clear",
};
const MARKETPLACE_CHANNELS = {
  status: "mytutoros:marketplace:status",
  send: "mytutoros:marketplace:send",
};
const AUTH_MODES = new Set(["none", "session", "refresh"]);

// Convenience only: main applies every one of these rules again. Only the request's own fields
// leave the page: path, method, body, auth, and for a package operation the bytes with their
// claimed digest, an idempotency key and the binary-answer flag. Never a header, a host or a token.
function marketplaceRequest(value) {
  if (!value || typeof value !== "object" || typeof value.path !== "string" || !AUTH_MODES.has(value.auth)) return null;
  const request = {
    path: value.path,
    method: typeof value.method === "string" ? value.method : undefined,
    body: value.body,
    auth: value.auth,
  };
  if (value.binaryBody !== undefined) request.binaryBody = value.binaryBody;
  if (value.binarySha256 !== undefined) request.binarySha256 = value.binarySha256;
  if (value.idempotencyKey !== undefined) request.idempotencyKey = value.idempotencyKey;
  if (value.expectBinary !== undefined) request.expectBinary = value.expectBinary;
  return request;
}

const REFUSED = { ok: false, error: { status: 0, code: "invalid_request", message: "That is not a marketplace request.", retry_after: null } };

contextBridge.exposeInMainWorld("mytutorosDesktop", {
  openExternal(url) {
    if (!isAllowedExternalUrl(url)) return false;
    void ipcRenderer.invoke(CHANNEL, url);
    return true;
  },
  marketplaceTokens: {
    available: () => ipcRenderer.invoke(TOKEN_CHANNELS.available),
    load: () => ipcRenderer.invoke(TOKEN_CHANNELS.load),
    clear: () => ipcRenderer.invoke(TOKEN_CHANNELS.clear),
  },
  marketplaceTransport: {
    status: () => ipcRenderer.invoke(MARKETPLACE_CHANNELS.status),
    send: request => {
      const checked = marketplaceRequest(request);
      return checked ? ipcRenderer.invoke(MARKETPLACE_CHANNELS.send, checked) : Promise.resolve(REFUSED);
    },
  },
});
