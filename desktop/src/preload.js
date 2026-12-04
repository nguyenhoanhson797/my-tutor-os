/**
 * The only bridge between the product page and the desktop shell.
 *
 * `contextBridge` exposes exactly one object, `window.mytutorosDesktop`, with two members:
 *
 * - `openExternal(url)`: the product's shared/app/external-links.ts calls it and falls back to a
 *   copy dialog when it is absent.
 * - `marketplaceTokens`: four async functions (available, load, save, clear) over one opaque string,
 *   the page's marketplace sign-in. The main process seals it with DPAPI in its own file (see
 *   marketplace-tokens.js) and answers only the product's own origin. It cannot reach any other
 *   desktop secret.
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

// Repeated from marketplace-tokens.js (a sandboxed preload cannot require it); a test keeps them equal.
const TOKEN_CHANNELS = {
  available: "mytutoros:marketplace-tokens:available",
  load: "mytutoros:marketplace-tokens:load",
  save: "mytutoros:marketplace-tokens:save",
  clear: "mytutoros:marketplace-tokens:clear",
};

contextBridge.exposeInMainWorld("mytutorosDesktop", {
  openExternal(url) {
    if (!isAllowedExternalUrl(url)) return false;
    void ipcRenderer.invoke(CHANNEL, url);
    return true;
  },
  marketplaceTokens: {
    available: () => ipcRenderer.invoke(TOKEN_CHANNELS.available),
    load: () => ipcRenderer.invoke(TOKEN_CHANNELS.load),
    save: value => (typeof value === "string" ? ipcRenderer.invoke(TOKEN_CHANNELS.save, value) : Promise.resolve(false)),
    clear: () => ipcRenderer.invoke(TOKEN_CHANNELS.clear),
  },
});
