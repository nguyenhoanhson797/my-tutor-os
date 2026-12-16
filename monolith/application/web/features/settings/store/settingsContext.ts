import type { CodeBlockThemeId } from "@/features/settings/model/code-block-theme-options";
import type {
  Catalog,
  CatalogConnection,
  CatalogModel,
  CatalogProfile,
  ConnectionTarget,
  LlmContextWindowDetection,
  ModelCapabilityKey,
  ProviderOption,
  ServiceName,
  TaskKindInfo,
} from "@/lib/model-catalog-types";
import type { ModelTestState } from "@/lib/model-settings";
import type { RegistryEdit } from "@/lib/provider-registry";

import type {
  DiagnosticsResult,
  DraftState,
  EmbeddingCapabilities,
  StoredDraft,
  SystemStatus,
  UiSettings,
} from "./settingsStoreModel";

export interface SettingsExtension {
  dirty: boolean;
  /** Resolves "local" when the change was kept on this device, not sent to a server. */
  save: () => Promise<void | "server" | "local">;
  /**
   * The page's current editable state. Retained by the provider after the
   * page unmounts, so navigating away from a half-edited settings page no
   * longer throws the edit away, and stored in the draft so it survives a
   * reload. Pages that omit it keep the old (lossy) behaviour.
   */
  payload?: unknown;
}

export type SettingsContextValue = {
  // State
  catalog: Catalog;
  draft: Catalog;
  status: SystemStatus | null;
  providers: Record<ServiceName, ProviderOption[]>;
  catalogEditable: boolean | null;
  settingsLoading: boolean;
  settingsError: string | null;
  /**
   * Whether the legacy settings service (/api/settings) exists on this
   * deployment: null until the first load settles, false when it answered 404.
   */
  legacyAvailable: boolean | null;
  reloadSettings: () => Promise<void>;
  hasUnsavedChanges: boolean;
  theme: UiSettings["theme"];
  colorMode: UiSettings["color_mode"];
  language: UiSettings["language"];
  responseLanguage: UiSettings["response_language"];
  codeBlockTheme: UiSettings["code_block_theme"];
  codeBlockShowLineNumbers: UiSettings["code_block_show_line_numbers"];
  codeBlockWrapLongLines: UiSettings["code_block_wrap_long_lines"];
  toast: string;
  setToast: (value: string) => void;

  // UI prefs
  updateTheme: (next: UiSettings["theme"]) => Promise<void>;
  updateColorMode: (next: UiSettings["color_mode"]) => Promise<void>;
  updateLanguage: (next: UiSettings["language"]) => Promise<void>;
  updateResponseLanguage: (
    next: UiSettings["response_language"],
  ) => Promise<void>;
  updateCodeBlockTheme: (next: CodeBlockThemeId) => Promise<void>;
  updateCodeBlockShowLineNumbers: (next: boolean) => Promise<void>;
  updateCodeBlockWrapLongLines: (next: boolean) => Promise<void>;

  // Catalog mutation
  mutateCatalog: (mutator: (next: Catalog) => void) => void;
  addProfile: (service: ServiceName) => void;
  /** Omitting the id targets whatever is in use - the historical meaning. */
  removeActiveProfile: (service: ServiceName, profileId?: string) => void;
  addModel: (service: ServiceName, profileId?: string) => void;
  removeActiveModel: (
    service: ServiceName,
    profileId?: string,
    modelId?: string,
  ) => void;
  updateProfileField: (
    service: ServiceName,
    field: keyof CatalogProfile,
    value: string,
    profileId?: string,
  ) => void;
  updateModelField: (
    service: ServiceName,
    field: keyof CatalogModel,
    value: string,
    profileId?: string,
    modelId?: string,
  ) => void;
  updateModelBoolField: (
    service: ServiceName,
    field: keyof CatalogModel,
    value: boolean,
    profileId?: string,
    modelId?: string,
  ) => void;
  updateContextWindowField: (
    value: string,
    profileId?: string,
    modelId?: string,
  ) => void;
  updateReasoningEffort: (
    value: string,
    profileId?: string,
    modelId?: string,
  ) => void;
  /** `null` clears the override so the built-in tables decide again. */
  updateModelCapability: (
    service: ServiceName,
    key: ModelCapabilityKey,
    value: boolean | null,
    profileId?: string,
    modelId?: string,
  ) => void;

  // Connections + task models
  connectionTargets: ConnectionTarget[];
  /** The calls MyTutorOS makes on its own, in the order the backend lists them. */
  taskKinds: TaskKindInfo[];
  connectionTarget: (provider: string) => ConnectionTarget | null;
  addConnection: (input: {
    provider: string;
    name: string;
    api_key: string;
    base_url: string;
  }) => CatalogConnection;
  updateConnectionField: (
    id: string,
    field: keyof CatalogConnection,
    value: string,
  ) => void;
  removeConnection: (id: string) => void;
  unlinkProfile: (service: ServiceName, profileId: string) => void;
  linkConnectionToServices: (
    connection: Pick<
      CatalogConnection,
      "id" | "provider" | "name" | "api_key" | "base_url"
    >,
    requests: { service: ServiceName; model: string }[],
  ) => { created: ServiceName[]; activated: ServiceName[] };
  llmContextDetection: LlmContextWindowDetection | null;
  applyDetectedContextWindow: () => void;

  // Save / apply
  saving: boolean;
  applying: boolean;
  saveDraft: () => Promise<boolean>;
  applyCatalog: () => Promise<void>;
  /** Promote one model service without applying unrelated Settings drafts. */
  applyService: (service: ServiceName) => Promise<boolean>;
  saveRegistry: (edit: RegistryEdit) => Promise<boolean>;
  saveProvider: (service: ServiceName, profileId: string) => Promise<boolean>;
  discardDraft: () => Promise<void>;
  /** Stage a named Settings preset as a reviewable draft. */
  stagePreset: (presetId: string) => Promise<boolean>;
  /** A draft parked on the server, waiting to be applied. */
  storedDraft: StoredDraft | null;
  draftState: DraftState;
  /** Bumped when a draft is discarded so pages re-read from the server. */
  draftRevision: number;
  pendingExtensionPayload: (key: string) => unknown;

  // Sub-page extension hooks. Sub-routes (e.g. /settings#memory) that own
  // state outside the catalog register a "dirty + save" pair so the global
  // Apply button can flush them alongside the catalog. Re-register on every
  // render - the latest closure wins.
  registerExtension: (key: string, ext: SettingsExtension | null) => void;

  // Diagnostics
  modelTests: Record<string, ModelTestState>;
  logs: string;
  testRunning: ServiceName | null;
  diagnosticsResults: Partial<Record<ServiceName, DiagnosticsResult>>;
  embeddingCapabilities: EmbeddingCapabilities | null;
  runDetailedTest: (
    service: ServiceName,
    selection?: { profileId: string; modelId?: string },
  ) => Promise<void>;

  // Helpers
  embeddingDefaultDim: (binding?: string) => string;

  // Tour
  tourStepIndex: number;
  startTour: () => void;
  advanceTour: () => void;
  goBackTour: () => void;
  skipTour: () => void;

  // Which leaf is on screen inside a merged category page (models / chat /
  // agents). Null outside of one - the nav falls back to plain pathname
  // matching for every other route.
  activeSection: string | null;
  setActiveSection: (key: string | null) => void;
};
