"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useSettingsTour } from "./useSettingsTour";
import { useSettingsExtensions } from "./useSettingsExtensions";
import { useModelDiagnostics } from "./useModelDiagnostics";
import { useCatalogMutations } from "./useCatalogMutations";
import { useSettingsPersistence } from "./useSettingsPersistence";
import { useSettingsLoader } from "./useSettingsLoader";
import { useUiPreferences } from "./useUiPreferences";
import { useDetectedContextWindow } from "./useDetectedContextWindow";
import { useTranslation } from "react-i18next";

import type { CodeBlockThemeId } from "@/features/settings/model/code-block-themes";
import {
  normalizeCodeBlockTheme,
  writeStoredCodeBlockShowLineNumbers,
  writeStoredCodeBlockTheme,
  writeStoredCodeBlockWrapLongLines,
  writeStoredLanguage,
  writeStoredResponseLanguage,
  type ResponseLanguage,
} from "@/context/app-shell-storage";
import { useAppShell } from "@/context/AppShellContext";
import { apiFetch, apiUrl } from "@/lib/api";
import { asJsonOrThrow } from "@/shared/api/client";
import { invalidateLLMOptionsCache } from "@/lib/llm-options";
import { setModelReasoningEffort } from "@/lib/reasoning-effort";
import { applyExtensionPayload } from "@/lib/settings-extensions";
import {
  getStoredColorMode,
  getStoredTheme,
  isProductMode,
  normalizeColorMode,
  normalizeTheme,
  readStoredColorMode,
  setColorMode as applyColorModePreference,
  setTheme as applyThemePreference,
  type ColorMode,
  type Theme,
} from "@/shared/design/theme";
import { DEFAULT_THEME_ID } from "@/shared/design/generated/tokens";
import {
  detachProfileConnection,
  modelTestKey,
  reconcileProviderSave,
  modelTestFingerprint,
  type ModelTestState,
} from "@/lib/model-settings";
import {
  reconcileRegistrySave,
  type RegistryEdit,
} from "@/lib/provider-registry";
import { browserStorage } from "@/shared/storage";
import type { AppLanguage } from "@/i18n/init";

import {
  CONNECTABLE_SERVICES,
  type ProviderRef,
  type Discovery,
  type ServiceName,
  type ModelCapabilities,
  type ModelCapabilityKey,
  type ApiFormat,
  type CatalogModel,
  type LlmContextWindowDetection,
  type CatalogProfile,
  type CatalogService,
  type CatalogConnection,
  type ConnectionTargetService,
  type ConnectionTarget,
  type Catalog,
  type ProviderOption,
  type CatalogTaskOverride,
  type TaskKindInfo,
} from "@/lib/model-catalog-types";

import {
  cloneCatalog,
  defaultCatalog,
  getActiveModel,
  getActiveProfile,
  nextModelName,
  prefillsDefaultModel,
  readStoredDiagnosticsResults,
  syncLoadedCodeBlockSettingsToAppShell,
  TOUR_STEPS,
  DIAGNOSTICS_RESULTS_KEY,
  type DiagnosticsResult,
  type DraftState,
  type EmbeddingCapabilities,
  type SettingsPayload,
  type StoredDraft,
  type SystemStatus,
  type UiSettings,
} from "./settingsStoreModel";

export * from "./settingsStoreModel";

export type { SettingsExtension, SettingsContextValue } from "./settingsContext";
import type { SettingsContextValue, SettingsExtension } from "./settingsContext";
const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error("useSettings must be used inside <SettingsProvider>");
  }
  return ctx;
}

// ─── Provider ──────────────────────────────────────────────────────────────

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  // Code-block appearance lives in AppShellContext (the single source of truth,
  // also consumed by RichCodeBlock). Read the values from there and delegate
  // writes to its setters; this provider only adds backend persistence on top.
  const {
    codeBlockTheme,
    codeBlockShowLineNumbers,
    codeBlockWrapLongLines,
  } = useAppShell();

  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [theme, setTheme] = useState<UiSettings["theme"]>(DEFAULT_THEME_ID);
  // The theme the browser applies: the last one loaded or applied. Discard returns the picker here.
  const appliedThemeRef = useRef<UiSettings["theme"] | null>(null);
  const [colorMode, setColorMode] = useState<UiSettings["color_mode"]>("light");
  const [language, setLanguage] = useState<UiSettings["language"]>("en");
  const [responseLanguage, setResponseLanguage] =
    useState<UiSettings["response_language"]>("en");
  const [catalog, setCatalog] = useState<Catalog>(defaultCatalog());
  const [draft, setDraft] = useState<Catalog>(defaultCatalog());
  const [catalogEditable, setCatalogEditable] = useState<boolean | null>(null);
  const [providers, setProviders] = useState<
    Record<ServiceName, ProviderOption[]>
  >({
    llm: [],
    task: [],
    embedding: [],
    search: [],
    tts: [],
    stt: [],
    imagegen: [],
    videogen: [],
  });
  const [connectionTargets, setConnectionTargets] = useState<
    ConnectionTarget[]
  >([]);
  const [taskKinds, setTaskKinds] = useState<TaskKindInfo[]>([]);
  const {
    mutateCatalog,
    embeddingDefaultDim,
    addProfile,
    removeActiveProfile,
    addModel,
    removeActiveModel,
    updateProfileField,
    updateModelField,
    updateModelBoolField,
    updateContextWindowField,
    updateReasoningEffort,
    updateModelCapability,
    connectionTarget,
    addConnection,
    updateConnectionField,
    removeConnection,
    unlinkProfile,
    linkConnectionToServices,
  } = useCatalogMutations({
    draft,
    setDraft,
    providers,
    language,
    connectionTargets,
  });
  const [storedDraft, setStoredDraft] = useState<StoredDraft | null>(null);
  // Signature of the envelope as last written to the draft store.
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const { tourStepIndex, startTour, advanceTour, goBackTour, skipTour } = useSettingsTour(router);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const {
    logs,
    modelTests,
    testRunning,
    diagnosticsResults,
    llmContextDetection,
    embeddingCapabilities,
    runDetailedTest,
    setModelTests,
    setEmbeddingCapabilities,
    setLlmContextDetection,
  } = useModelDiagnostics({ catalogEditable, draft, t });
  const {
    extensionsRef,
    pendingRef,
    pendingSignature,
    syncPendingKeys,
    registerExtension,
    pendingExtensionPayload,
    clearPending,
  } = useSettingsExtensions();


  const [settingsError, setSettingsError] = useState<string | null>(null);
  const { loadSettings } = useSettingsLoader({
    setSettingsError,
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
  });

  // Single load step. Kept separate from the mount effect so a "Retry" action
  // can re-run it without remounting the provider.


  // Load settings + status once on mount. Subsequent navigations between
  // settings sub-pages share this state via the layout-level provider.
  // Code-block switch hydration lives in AppShellContext (the single source),
  // so no separate post-mount re-read is needed here.
  //
  // Guarded because `loadSettings` closes over `t`, whose identity changes
  // once i18n resolves: without this the load ran a second time a moment
  // after mount and re-cloned `draft` from the server, silently discarding
  // anything edited in between. `reloadSettings` is the deliberate way to
  // re-read.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      loadSettings();
    }
  }, [loadSettings]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    try {
      browserStorage.writeRaw(
        "session",
        DIAGNOSTICS_RESULTS_KEY,
        JSON.stringify(diagnosticsResults),
      );
    } catch {
      // Session storage is an enhancement for cross-route feedback only.
    }
  }, [diagnosticsResults]);

  // Preferences are drafts too. Browser-wide appearance/language changes only
  // when Apply succeeds, so Discard has no global side effects to undo.
  const {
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
  } = useUiPreferences({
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
  });

  // ── Catalog mutators ────────────────────────────────────────────────────
  const { applyDetectedContextWindow } = useDetectedContextWindow({
    llmContextDetection,
    mutateCatalog,
    setToast,
    t,
  });

  // ── Derived ─────────────────────────────────────────────────────────────
  // What the current screen state would be persisted as. Compared against the
  // last thing actually written so the toolbar can tell "not saved anywhere"
  // apart from "saved as a draft, not applied".
  const envelopeSignature = useMemo(
    () =>
      JSON.stringify({
        catalog: catalogEditable ? draft : null,
        extensions: pendingSignature,
      }),
    [catalogEditable, draft, pendingSignature],
  );

  const {
    draftEnvelope,
    saveDraft,
    applyService,
    saveRegistry,
    saveProvider,
    applyCatalog,
    stagePreset,
    discardDraft,
  } = useSettingsPersistence({
    catalog,
    draft,
    catalogEditable,
    setCatalog,
    setDraft,
    setStoredDraft,
    setSavedSignature,
    setDraftRevision,
    setSaving,
    setApplying,
    setToast,
    setStatus,
    setModelTests,
    setTheme,
    appliedThemeRef,
    pendingRef,
    extensionsRef,
    syncPendingKeys,
    envelopeSignature,
    clearPending,
    applyUi,
    t,
  });

  // ── Save / Apply ────────────────────────────────────────────────────────
  /** The envelope the draft endpoint stores: catalog plus every pending page. */
  // ── Diagnostics ─────────────────────────────────────────────────────────
  // Reset capability snapshot when switching embedding profile/model so a
  // stale "Detected: Xd" hint doesn't bleed across profiles.
  useEffect(() => {
    setEmbeddingCapabilities(null);
  }, [
    draft.services.embedding.active_profile_id,
    draft.services.embedding.active_model_id,
    setEmbeddingCapabilities,
  ]);

  const llmActiveProfileId = draft.services.llm.active_profile_id;
  const llmActiveModelId = draft.services.llm.active_model_id;
  useEffect(() => {
    setLlmContextDetection((current) => {
      if (!current) return null;
      if (
        current.profileId === llmActiveProfileId &&
        current.modelId === llmActiveModelId
      ) {
        return current;
      }
      return null;
    });
  }, [llmActiveProfileId, llmActiveModelId, setLlmContextDetection]);




  const differsFromLive = useMemo(
    () =>
      pendingSignature !== "{}" ||
      (catalogEditable === true &&
        JSON.stringify(catalog) !== JSON.stringify(draft)),
    [catalog, catalogEditable, draft, pendingSignature],
  );


  const changedStoredDraft = storedDraft !== null && savedSignature !== null && envelopeSignature !== savedSignature;
  const draftState: DraftState = !differsFromLive && !changedStoredDraft
    ? "clean"
    : envelopeSignature === savedSignature
      ? "saved"
      : "unsaved";

  const hasUnsavedChanges = draftState === "unsaved";

  // Moving between settings pages keeps unsaved edits (they live on the
  // provider), but closing or reloading the tab cannot — that is the moment
  // the work would disappear, so warn there. Only for edits with nowhere to
  // fall back to: once saved as a draft the server already has them.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedChanges]);

  const settingsLoading = catalogEditable === null;

  const editedUi = useMemo(() => ({ ...liveUi, ...(JSON.parse(pendingSignature).ui as Partial<UiSettings> | undefined) }), [liveUi, pendingSignature]);
  const value = useMemo<SettingsContextValue>(
    () => ({
      catalog,
      draft,
      status,
      providers,
      catalogEditable,
      settingsLoading,
      settingsError,
      reloadSettings: loadSettings,
      hasUnsavedChanges,
      theme: editedUi.theme,
      colorMode: editedUi.color_mode,
      language: editedUi.language,
      responseLanguage: editedUi.response_language,
      codeBlockTheme: editedUi.code_block_theme,
      codeBlockShowLineNumbers: editedUi.code_block_show_line_numbers,
      codeBlockWrapLongLines: editedUi.code_block_wrap_long_lines,
      toast,
      setToast,
      updateTheme,
      updateColorMode,
      updateLanguage,
      updateResponseLanguage,
      updateCodeBlockTheme,
      updateCodeBlockShowLineNumbers,
      updateCodeBlockWrapLongLines,
      mutateCatalog,
      addProfile,
      removeActiveProfile,
      addModel,
      removeActiveModel,
      updateProfileField,
      updateModelField,
      updateModelBoolField,
      updateContextWindowField,
      updateReasoningEffort,
      updateModelCapability,
      connectionTargets,
      taskKinds,
      connectionTarget,
      addConnection,
      updateConnectionField,
      removeConnection,
      unlinkProfile,
      linkConnectionToServices,
      llmContextDetection,
      applyDetectedContextWindow,
      saving,
      applying,
      saveDraft,
      applyCatalog,
      saveProvider,
      saveRegistry,
      applyService,
      discardDraft,
      stagePreset,
      storedDraft,
      draftState,
      draftRevision,
      pendingExtensionPayload,
      registerExtension,
      logs,
      testRunning,
      modelTests,
      diagnosticsResults,
      embeddingCapabilities,
      runDetailedTest,
      embeddingDefaultDim,
      tourStepIndex,
      startTour,
      advanceTour,
      goBackTour,
      skipTour,
      activeSection,
      setActiveSection,
    }),
    [
      editedUi,
      activeSection,
      addModel,
      addProfile,
      applyDetectedContextWindow,
      applyCatalog,
      saveProvider,
      saveRegistry,
      applyService,
      applying,
      stagePreset,
      draftState,
      storedDraft,
      draftRevision,
      pendingExtensionPayload,
      discardDraft,
      catalog,
      catalogEditable,
      modelTests,
      diagnosticsResults,
      draft,
      embeddingCapabilities,
      embeddingDefaultDim,
      hasUnsavedChanges,
      llmContextDetection,
      logs,
      mutateCatalog,
      connectionTargets,
      taskKinds,
      connectionTarget,
      addConnection,
      updateConnectionField,
      removeConnection,
      unlinkProfile,
      linkConnectionToServices,
      providers,
      registerExtension,
      removeActiveModel,
      removeActiveProfile,
      runDetailedTest,
      saveDraft,
      saving,
      setActiveSection,
      settingsError,
      loadSettings,
      settingsLoading,
      skipTour,
      startTour,
      advanceTour,
      goBackTour,
      status,
      testRunning,
      toast,
      tourStepIndex,
      updateCodeBlockShowLineNumbers,
      updateCodeBlockTheme,
      updateCodeBlockWrapLongLines,
      updateContextWindowField,
      updateReasoningEffort,
      updateModelCapability,
      updateLanguage,
      updateResponseLanguage,
      updateModelBoolField,
      updateModelField,
      updateProfileField,
      updateTheme,
      updateColorMode,
    ],
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
}

