/**
 * The only bridge between the product page and the desktop shell.
 *
 * `contextBridge` exposes exactly one object with exactly one function:
 * `window.mytutorosDesktop.openExternal(url)`. The product's shared/app/external-links.ts calls it
 * and falls back to a copy dialog when it is absent; nothing else in the page can reach Electron.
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

contextBridge.exposeInMainWorld("mytutorosDesktop", {
  openExternal(url) {
    if (!isAllowedExternalUrl(url)) return false;
    void ipcRenderer.invoke(CHANNEL, url);
    return true;
  },
});
