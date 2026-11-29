/**
 * The desktop shell is the only place where a new window is not a browser tab.
 *
 * Electron denies `window.open` and `<a target="_blank">` on purpose. The
 * desktop app is expected to mount a preload bridge at
 * `window.mytutorosDesktop.openExternal(url)`, which hands the address to the
 * operating system's browser. Until that bridge exists, the web app keeps the
 * click from becoming a dead link and shows the address with a copy action.
 */
export interface DesktopBridge {
  openExternal?: (url: string) => void;
}

declare global {
  interface Window {
    mytutorosDesktop?: DesktopBridge;
  }
}

/** True inside the Electron window; the UA still carries the product token. */
export function isDesktopApp(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /electron/i.test(navigator.userAgent)
  );
}

/**
 * Opens an http(s) or mailto URL outside the current page.
 *
 * Returns false when this window has no way to do it, so the caller can offer
 * the address instead of leaving the control doing nothing.
 */
export function openExternal(url: string): boolean {
  if (typeof window === "undefined") return false;
  const bridge = window.mytutorosDesktop;
  if (bridge?.openExternal) {
    bridge.openExternal(url);
    return true;
  }
  if (!isDesktopApp()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  }
  return false;
}
