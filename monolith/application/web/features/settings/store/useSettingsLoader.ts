"use client";

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { TFunction } from "i18next";

import { apiFetch, apiUrl } from "@/lib/api";
import { DEFAULT_THEME_ID } from "@/shared/design/generated/tokens";
import {
  normalizeColorMode,
  normalizeTheme,
  getStoredTheme,
  readStoredColorMode,
  setColorMode as applyColorModePreference,
  setTheme as applyThemePreference,
} from "@/shared/design/theme";
import {
  isResponseLanguage,
  normalizeLanguage,
  readStoredLanguage,
  readStoredResponseLanguage,
  writeStoredLanguage,
  writeStoredResponseLanguage,
} from "@/context/app-shell-storage";
import { loadUiPreferences } from "@/lib/ui-preferences";
import type {
  Catalog,
  ConnectionTarget,
  ProviderOption,
  ServiceName,
  TaskKindInfo,
} from "@/lib/model-catalog-types";

import {
  cloneCatalog,
  syncLoadedCodeBlockSettingsToAppShell,
  type SettingsPayload,
  type StoredDraft,
  type SystemStatus,
  type UiSettings,
} from "./settingsStoreModel";

/** /api/settings answered 404: this deployment has no legacy settings service. */
class LegacySettingsMissing extends Error {}

export function useSettingsLoader({
  setSettingsError,
  setLegacyAvailable,
  setCatalog,
  setDraft,
  setCatalogEditable,
  appliedThemeRef,
  setTheme,
  setColorMode,
  setLanguage,
  setResponseLanguage,
  setProviders,
  setConnectionTargets,
  setTaskKinds,
  setStoredDraft,
  setSavedSignature,
  setDraftRevision,
  pendingRef,
  syncPendingKeys,
  setStatus,
  t,
}: {
  setSettingsError: Dispatch<SetStateAction<string | null>>;
  setLegacyAvailable: Dispatch<SetStateAction<boolean | null>>;
  setCatalog: Dispatch<SetStateAction<Catalog>>;
  setDraft: Dispatch<SetStateAction<Catalog>>;
  setCatalogEditable: Dispatch<SetStateAction<boolean | null>>;
  appliedThemeRef: MutableRefObject<UiSettings["theme"] | null>;
  setTheme: Dispatch<SetStateAction<UiSettings["theme"]>>;
  setColorMode: Dispatch<SetStateAction<UiSettings["color_mode"]>>;
  setLanguage: Dispatch<SetStateAction<UiSettings["language"]>>;
  setResponseLanguage: Dispatch<SetStateAction<UiSettings["response_language"]>>;
  setProviders: Dispatch<SetStateAction<Record<ServiceName, ProviderOption[]>>>;
  setConnectionTargets: Dispatch<SetStateAction<ConnectionTarget[]>>;
  setTaskKinds: Dispatch<SetStateAction<TaskKindInfo[]>>;
  setStoredDraft: Dispatch<SetStateAction<StoredDraft | null>>;
  setSavedSignature: Dispatch<SetStateAction<string | null>>;
  setDraftRevision: Dispatch<SetStateAction<number>>;
  pendingRef: MutableRefObject<Map<string, unknown>>;
  syncPendingKeys: () => void;
  setStatus: Dispatch<SetStateAction<SystemStatus | null>>;
  t: TFunction;
}) {
  const loadSettings = useCallback(async () => {
    setSettingsError(null);
    let settingsLoaded = false;
    let legacyMissing = false;
    let accountPreferences: ReturnType<typeof loadUiPreferences> | undefined;
    try {
      // Probe both services at once: the product backend has no legacy
      // /api/settings (404), and its real UI preferences live on
      // /ui/preferences. Firing the account read alongside the legacy probe
      // removes the serial 404 -> /ui/preferences round trip on first paint.
      const settingsRequest = apiFetch(apiUrl("/api/settings"));
      accountPreferences = loadUiPreferences();
      const settingsResponse = await settingsRequest;
      // Anything but a 404 means a settings service answered, even a failing one.
      setLegacyAvailable(settingsResponse.status !== 404);
      if (settingsResponse.status === 404) {
        // This deployment has no legacy settings service (the product backend does
        // not mount /api/settings). That is not a failure: the product pages load
        // their own endpoints, so the catch below resolves the loading gate without an error.
        throw new LegacySettingsMissing();
      }
      if (!settingsResponse.ok) {
        throw new Error(
          `Settings fetch failed: HTTP ${settingsResponse.status}`,
        );
      }
      const payload = (await settingsResponse.json()) as SettingsPayload;
      if (payload.catalog) {
        setCatalog(payload.catalog);
        setDraft(cloneCatalog(payload.catalog));
        setCatalogEditable(true);
      } else {
        setCatalogEditable(false);
      }
      // A saved UI theme is the account's choice. The legacy "snow" default means
      // nothing has been saved yet, so a fresh account keeps the browser's boot
      // choice and the backend's default light cannot clobber it.
      const hasSavedUi = payload.ui.theme != null && payload.ui.theme !== "snow";
      const loadedTheme = hasSavedUi
        ? normalizeTheme(payload.ui.theme)
        : getStoredTheme() ?? normalizeTheme(payload.ui.theme);
      appliedThemeRef.current = loadedTheme;
      setTheme(loadedTheme);
      const loadedMode = hasSavedUi
        ? normalizeColorMode(payload.ui.color_mode)
        : readStoredColorMode() ?? normalizeColorMode(payload.ui.color_mode);
      setColorMode(loadedMode);
      if (hasSavedUi) {
        // The account wins for a saved learner. Persist the value as the local
        // pre-paint cache and apply it to the document. Theme first: the mode
        // resolves against the theme it lands on.
        applyThemePreference(loadedTheme);
        applyColorModePreference(loadedMode);
      }
      setLanguage(payload.ui.language);
      const loadedResponseLanguage =
        payload.ui.response_language ?? payload.ui.language;
      setResponseLanguage(loadedResponseLanguage);
      // Reconcile the browser's copy with the server's. Without this the two
      // inherit differently and drift permanently: the server derives
      // `response_language` from `language` on every read, while the browser
      // inherits only when its own key is absent. Flipping the interface
      // language alone therefore left the server (and this page) showing 中文
      // while every turn still shipped the "en" the bootstrap had stamped —
      // the "I set Chinese and it answers in English" report.
      writeStoredLanguage(payload.ui.language);
      writeStoredResponseLanguage(loadedResponseLanguage);
      // Writes the backend-loaded values into app-shell storage and dispatches
      // the code-block settings event; AppShellContext (the single source) picks
      // them up, so no separate copy needs seeding here.
      syncLoadedCodeBlockSettingsToAppShell(payload.ui);
      if (payload.providers) setProviders(payload.providers);
      if (payload.connection_targets)
        setConnectionTargets(payload.connection_targets);
      if (payload.task_kinds) setTaskKinds(payload.task_kinds);

      // A draft parked in an earlier session takes over the editable copy —
      // otherwise "Save Draft" would look like it had done nothing at all.
      try {
        const draftResponse = await apiFetch(apiUrl("/api/settings/draft"));
        if (draftResponse.ok) {
          const stored = (await draftResponse.json()) as {
            draft: StoredDraft | null;
          };
          if (stored.draft) {
            setStoredDraft(stored.draft);
            if (stored.draft.catalog)
              setDraft(cloneCatalog(stored.draft.catalog));
            for (const [key, value] of Object.entries(
              stored.draft.extensions ?? {},
            )) {
              pendingRef.current.set(key, value);
            }
            syncPendingKeys();
            setSavedSignature(
              JSON.stringify({
                catalog: payload.catalog
                  ? (stored.draft.catalog ?? payload.catalog)
                  : null,
                extensions: JSON.stringify(
                  Object.fromEntries(
                    Array.from(pendingRef.current.entries()).sort(([a], [b]) =>
                      a < b ? -1 : a > b ? 1 : 0,
                    ),
                  ),
                ),
              }),
            );
            // Pages fetch their own state in parallel with this and may have
            // already read an empty pending map. Bumping the revision re-runs
            // their load effect now that the draft is actually here.
            setDraftRevision((value) => value + 1);
          }
        }
      } catch {
        // No draft is the normal case and a failed read must not block the
        // page; the live settings above are already in hand.
      }
      settingsLoaded = true;
    } catch (err) {
      if (err instanceof LegacySettingsMissing) {
        legacyMissing = true;
        setLegacyAvailable(false);
        // The product backend keeps these choices on the account
        // (/ui/preferences). Its read started alongside the legacy probe; a
        // deployment without the route answers null and the device values the
        // boot script applied stand, which is the documented fallback.
        const account = await (accountPreferences ?? loadUiPreferences());
        const storedTheme =
          account?.theme ? normalizeTheme(account.theme) : getStoredTheme() ?? DEFAULT_THEME_ID;
        appliedThemeRef.current = storedTheme;
        setTheme(storedTheme);
        const storedMode = account?.color_mode
          ? normalizeColorMode(account.color_mode)
          : readStoredColorMode() ?? "light";
        setColorMode(storedMode);
        if (account?.theme) {
          // The account wins over whatever this browser had. Paint it before
          // the next frame and keep it as the local pre-paint cache.
          applyThemePreference(storedTheme);
          applyColorModePreference(storedMode);
        }
        const storedLanguage = account?.language
          ? normalizeLanguage(account.language)
          : readStoredLanguage();
        setLanguage(storedLanguage);
        const storedResponseLanguage = isResponseLanguage(account?.response_language)
          ? account.response_language
          : readStoredResponseLanguage();
        setResponseLanguage(storedResponseLanguage);
        if (account) {
          writeStoredLanguage(storedLanguage);
          writeStoredResponseLanguage(storedResponseLanguage);
          if (
            account.code_block_theme &&
            typeof account.code_block_show_line_numbers === "boolean" &&
            typeof account.code_block_wrap_long_lines === "boolean"
          ) {
            syncLoadedCodeBlockSettingsToAppShell({
              code_block_theme: account.code_block_theme,
              code_block_show_line_numbers: account.code_block_show_line_numbers,
              code_block_wrap_long_lines: account.code_block_wrap_long_lines,
            });
          }
        }
      } else {
        // A network failure or 5xx is a broken service, not an absent one.
        setLegacyAvailable(true);
        console.error("Failed to load settings:", err);
        const message = err instanceof Error ? err.message : String(err);
        setSettingsError(message);
      }
      // Resolve the loading gate so the page can render the error UI instead
      // of staying in an infinite skeleton state.
      setCatalogEditable((current) => (current === null ? false : current));
    }
    // /api/system/status belongs to the same legacy service: without it there is
    // no status to read, and asking would only add a failing request.
    if (legacyMissing) return;
    try {
      const statusResponse = await apiFetch(apiUrl("/api/system/status"));
      if (statusResponse.ok) {
        setStatus((await statusResponse.json()) as SystemStatus);
      }
    } catch (err) {
      console.error("Failed to load system status:", err);
      // Only surface this when settings itself loaded; otherwise the
      // settings-fetch error already explains the disconnect.
      if (settingsLoaded) {
        setSettingsError(
          (current) =>
            current ??
            (err instanceof Error
              ? t("System status unavailable: {{message}}", {
                  message: err.message,
                })
              : t("System status unavailable.")),
        );
      }
    }
  }, [appliedThemeRef, pendingRef, setLegacyAvailable, setCatalog, setCatalogEditable, setColorMode, setConnectionTargets, setDraft, setDraftRevision, setLanguage, setProviders, setResponseLanguage, setSavedSignature, setSettingsError, setStatus, setStoredDraft, setTaskKinds, setTheme, syncPendingKeys, t]);

  return { loadSettings };
}
