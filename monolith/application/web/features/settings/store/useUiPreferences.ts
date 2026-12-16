"use client";

import { useCallback, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { CodeBlockThemeId } from "@/features/settings/model/code-block-theme-options";
import {
  getStoredColorMode,
  normalizeColorMode,
  normalizeTheme,
  setColorMode as applyColorModePreference,
  setTheme as applyThemePreference,
} from "@/shared/design/theme";
import {
  writeStoredLanguage,
  writeStoredResponseLanguage,
} from "@/context/app-shell-storage";
import { applyExtensionPayload } from "@/lib/settings-extensions";
import {
  syncLoadedCodeBlockSettingsToAppShell,
  type UiSettings,
} from "./settingsStoreModel";
import type { SettingsExtension } from "./settingsContext";

export function useUiPreferences({
  theme,
  colorMode,
  language,
  responseLanguage,
  codeBlockTheme,
  codeBlockShowLineNumbers,
  codeBlockWrapLongLines,
  setTheme,
  setColorMode,
  setLanguage,
  setResponseLanguage,
  appliedThemeRef,
  pendingRef,
  registerExtension,
}: {
  theme: UiSettings["theme"];
  colorMode: UiSettings["color_mode"];
  language: UiSettings["language"];
  responseLanguage: UiSettings["response_language"];
  codeBlockTheme: string;
  codeBlockShowLineNumbers: boolean;
  codeBlockWrapLongLines: boolean;
  setTheme: Dispatch<SetStateAction<UiSettings["theme"]>>;
  setColorMode: Dispatch<SetStateAction<UiSettings["color_mode"]>>;
  setLanguage: Dispatch<SetStateAction<UiSettings["language"]>>;
  setResponseLanguage: Dispatch<SetStateAction<UiSettings["response_language"]>>;
  appliedThemeRef: MutableRefObject<UiSettings["theme"] | null>;
  pendingRef: MutableRefObject<Map<string, unknown>>;
  registerExtension: (key: string, ext: SettingsExtension | null) => void;
}) {
  const liveUi = useMemo<UiSettings>(() => ({
    theme, color_mode: colorMode, language, response_language: responseLanguage,
    code_block_theme: codeBlockTheme,
    code_block_show_line_numbers: codeBlockShowLineNumbers,
    code_block_wrap_long_lines: codeBlockWrapLongLines,
  }), [theme, colorMode, language, responseLanguage, codeBlockTheme, codeBlockShowLineNumbers, codeBlockWrapLongLines]);
  const applyUi = useCallback((ui: UiSettings) => {
    const nextTheme = normalizeTheme(ui.theme);
    // A restored draft saved before the mode existed has no color_mode. Keep
    // the mode the browser already shows instead of resetting it to light.
    const nextMode =
      ui.color_mode === undefined
        ? getStoredColorMode()
        : normalizeColorMode(ui.color_mode);
    setTheme(nextTheme);
    appliedThemeRef.current = nextTheme;
    setColorMode(nextMode);
    setLanguage(ui.language);
    setResponseLanguage(ui.response_language);
    // The theme goes first: the mode resolves against the theme it lands on.
    applyThemePreference(nextTheme);
    applyColorModePreference(nextMode);
    writeStoredLanguage(ui.language);
    writeStoredResponseLanguage(ui.response_language);
    syncLoadedCodeBlockSettingsToAppShell(ui);
  }, [appliedThemeRef, setColorMode, setLanguage, setResponseLanguage, setTheme]);
  const stageUi = useCallback(async (patch: Partial<UiSettings>) => {
    const next = { ...liveUi, ...(pendingRef.current.get("ui") as Partial<UiSettings> | undefined), ...patch };
    registerExtension("ui", {
      dirty: JSON.stringify(next) !== JSON.stringify(liveUi),
      payload: next,
      save: async () => {
        const mode = await applyExtensionPayload("ui", next);
        applyUi(next);
        return mode;
      },
    });
  }, [liveUi, pendingRef, registerExtension, applyUi]);
  const updateTheme = useCallback(async (theme: UiSettings["theme"]) => stageUi({ theme }), [stageUi]);
  const updateColorMode = useCallback(async (color_mode: UiSettings["color_mode"]) => stageUi({ color_mode }), [stageUi]);
  const updateLanguage = useCallback(async (language: UiSettings["language"]) => stageUi({ language }), [stageUi]);
  const updateResponseLanguage = useCallback(async (response_language: UiSettings["response_language"]) => stageUi({ response_language }), [stageUi]);
  const updateCodeBlockTheme = useCallback(async (code_block_theme: CodeBlockThemeId) => stageUi({ code_block_theme }), [stageUi]);
  const updateCodeBlockShowLineNumbers = useCallback(async (code_block_show_line_numbers: boolean) => stageUi({ code_block_show_line_numbers }), [stageUi]);
  const updateCodeBlockWrapLongLines = useCallback(async (code_block_wrap_long_lines: boolean) => stageUi({ code_block_wrap_long_lines }), [stageUi]);

  return {
    liveUi,
    applyUi,
    stageUi,
    updateTheme,
    updateColorMode,
    updateLanguage,
    updateResponseLanguage,
    updateCodeBlockTheme,
    updateCodeBlockShowLineNumbers,
    updateCodeBlockWrapLongLines,
  };
}
