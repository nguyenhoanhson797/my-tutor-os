"use client";

import { useCallback, useRef, useState } from "react";

import type { SettingsExtension } from "./settingsContext";

export function useSettingsExtensions() {
  // Extensions register their latest dirty/save on each render. Keep the
  // derived dirty state explicit instead of using an indirect version counter.
  const extensionsRef = useRef<Map<string, SettingsExtension>>(new Map());
  // Pending edits from settings pages that keep state outside the catalog,
  // kept here rather than in the pages themselves. A page unmounts on every
  // navigation inside Settings; holding its unsaved payload at the provider
  // is what makes leaving the page non-destructive.
  const pendingRef = useRef<Map<string, unknown>>(new Map());
  // A signature of the pending payloads rather than just their keys: the
  // toolbar has to notice the second edit to the same field, not only the
  // first, or "Draft saved" would keep showing after further typing.
  const [pendingSignature, setPendingSignature] = useState("{}");
  const syncPendingKeys = useCallback(() => {
    const entries = Array.from(pendingRef.current.entries()).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const next = JSON.stringify(Object.fromEntries(entries));
    setPendingSignature((current) => (current === next ? current : next));
  }, []);

  const registerExtension = useCallback(
    (key: string, ext: SettingsExtension | null) => {
      const map = extensionsRef.current;
      if (ext === null) {
        // Deregistration means "this page left the screen", never "discard
        // what was typed" — the pending payload deliberately outlives it.
        map.delete(key);
        return;
      }
      map.set(key, ext);
      if (ext.dirty) {
        if (ext.payload !== undefined) pendingRef.current.set(key, ext.payload);
      } else if (ext.payload != null) {
        // Clean *and* loaded means the user reverted, so the pending edit goes.
        // A null payload means the page is still fetching and has nothing to
        // say yet — dropping the pending edit there would delete it during the
        // very remount it is supposed to survive.
        pendingRef.current.delete(key);
      }
      syncPendingKeys();
    },
    [syncPendingKeys],
  );

  /** A payload this page left behind earlier in the session, if any. */
  const pendingExtensionPayload = useCallback(
    (key: string) => pendingRef.current.get(key),
    [],
  );

  const clearPending = useCallback((applied?: Map<string, unknown>) => {
    for (const [key, payload] of pendingRef.current) {
      if (!applied || (applied.has(key) && applied.get(key) === payload)) {
        pendingRef.current.delete(key);
      }
    }
    for (const [key, ext] of extensionsRef.current) {
      if (!applied || (applied.has(key) && applied.get(key) === ext.payload)) {
        extensionsRef.current.set(key, { ...ext, dirty: false });
      }
    }
    syncPendingKeys();
  }, [syncPendingKeys]);

  return {
    extensionsRef,
    pendingRef,
    pendingSignature,
    syncPendingKeys,
    registerExtension,
    pendingExtensionPayload,
    clearPending,
  };
}
