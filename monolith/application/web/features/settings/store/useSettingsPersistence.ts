"use client";

import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { TFunction } from "i18next";

import { apiFetch, apiUrl } from "@/lib/api";
import { invalidateLLMOptionsCache } from "@/lib/llm-options";
import {
  modelTestFingerprint,
  modelTestKey,
  reconcileProviderSave,
  type ModelTestState,
} from "@/lib/model-settings";
import { reconcileRegistrySave } from "@/lib/provider-registry";
import { applyExtensionPayload } from "@/lib/settings-extensions";
import { asJsonOrThrow } from "@/shared/api/client";
import type { SettingsExtension } from "./settingsContext";
import type { RegistryEdit } from "@/lib/provider-registry";
import type {
  Catalog,
  ServiceName,
} from "@/lib/model-catalog-types";
import { DEFAULT_THEME_ID } from "@/shared/design/generated/tokens";
import { getStoredTheme } from "@/shared/design/theme";

import {
  cloneCatalog,
  type StoredDraft,
  type SystemStatus,
  type UiSettings,
} from "./settingsStoreModel";

export function useSettingsPersistence({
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
  legacyAvailable,
  setLegacyAvailable,
  t,
}: {
  catalog: Catalog;
  draft: Catalog;
  catalogEditable: boolean | null;
  setCatalog: Dispatch<SetStateAction<Catalog>>;
  setDraft: Dispatch<SetStateAction<Catalog>>;
  setStoredDraft: Dispatch<SetStateAction<StoredDraft | null>>;
  setSavedSignature: Dispatch<SetStateAction<string | null>>;
  setDraftRevision: Dispatch<SetStateAction<number>>;
  setSaving: Dispatch<SetStateAction<boolean>>;
  setApplying: Dispatch<SetStateAction<boolean>>;
  setToast: Dispatch<SetStateAction<string>>;
  setStatus: Dispatch<SetStateAction<SystemStatus | null>>;
  setModelTests: Dispatch<SetStateAction<Record<string, ModelTestState>>>;
  setTheme: Dispatch<SetStateAction<UiSettings["theme"]>>;
  appliedThemeRef: MutableRefObject<UiSettings["theme"] | null>;
  pendingRef: MutableRefObject<Map<string, unknown>>;
  extensionsRef: MutableRefObject<Map<string, SettingsExtension>>;
  syncPendingKeys: () => void;
  envelopeSignature: string;
  clearPending: (applied?: Map<string, unknown>) => void;
  applyUi: (ui: UiSettings) => void;
  legacyAvailable: boolean | null;
  setLegacyAvailable: Dispatch<SetStateAction<boolean | null>>;
  t: TFunction;
}) {
  const draftEnvelope = useCallback(
    () => ({
      catalog: catalogEditable ? draft : null,
      extensions: Object.fromEntries(pendingRef.current.entries()),
    }),
    [catalogEditable, draft, pendingRef],
  );

  /**
   * Save Draft — write everything unsaved to the draft store and stop there.
   *
   * Nothing here reaches the files the runtime resolves against, which is the
   * entire difference from Apply. It covers the pages that keep state outside
   * the catalog too; previously this button only ever wrote the catalog and
   * reported success for edits it had not touched.
   */
  const saveDraft = useCallback(async () => {
    setSaving(true);
    const signature = envelopeSignature;
    try {
      const response = await apiFetch(apiUrl("/api/settings/draft"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draftEnvelope()),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as {
        draft: StoredDraft | null;
      };
      setStoredDraft(payload.draft ?? null);
      setSavedSignature(signature);
      setToast(t("Draft saved — not applied yet"));
      return true;
    } catch (err) {
      setToast(
        t("Could not save the draft: {{message}}", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return false;
    } finally {
      setSaving(false);
    }
  }, [draftEnvelope, envelopeSignature, setSavedSignature, setSaving, setStoredDraft, setToast, t]);

  /** Apply one model-service editor without promoting unrelated settings. */
  const applyService = useCallback(
    async (service: ServiceName): Promise<boolean> => {
      setApplying(true);
      try {
        const response = await apiFetch(apiUrl("/api/settings/apply/service"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service,
            config: draft.services[service],
          }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as {
          catalog: Catalog;
          draft: StoredDraft | null;
        };
        const appliedService = cloneCatalog(payload.catalog).services[service];
        setCatalog(payload.catalog);
        setDraft((current) => {
          const next = cloneCatalog(current);
          if (
            JSON.stringify(current.services[service]) ===
            JSON.stringify(draft.services[service])
          )
            next.services[service] = appliedService;
          return next;
        });
        setStoredDraft(payload.draft ?? null);
        // The remaining in-memory edits may or may not match an older stored
        // draft. Mark them unsaved rather than claiming more durability than
        // this service-scoped action provided.
        setSavedSignature(null);
        invalidateLLMOptionsCache();
        try {
          const statusResponse = await apiFetch(apiUrl("/api/system/status"));
          if (statusResponse.ok) {
            setStatus((await statusResponse.json()) as SystemStatus);
          }
        } catch {
          // The catalog is already live. A status refresh failure should not
          // turn a successful apply into a failure or keep the dialog open.
        }
        setToast(t("Applied"));
        return true;
      } catch (err) {
        setToast(
          t("Could not apply: {{message}}", {
            message: err instanceof Error ? err.message : String(err),
          }),
        );
        return false;
      } finally {
        setApplying(false);
      }
    },
    [draft.services, setApplying, setCatalog, setDraft, setSavedSignature, setStatus, setStoredDraft, setToast, t],
  );

  const saveRegistry = useCallback(
    async (edit: RegistryEdit): Promise<boolean> => {
      setApplying(true);
      try {
        const response = await apiFetch(
          apiUrl("/api/settings/apply/registry"),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(edit),
          },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            typeof payload.detail === "string"
              ? payload.detail
              : `HTTP ${response.status}`,
          );
        setCatalog(payload.catalog);
        setDraft((current) =>
          reconcileRegistrySave(current, draft, payload.catalog, edit),
        );
        const normalized = reconcileRegistrySave(
          draft,
          draft,
          payload.catalog,
          edit,
        );
        setModelTests((current) => {
          const next = { ...current };
          for (const [key, result] of Object.entries(next)) {
            const [service, profileId, modelId] = JSON.parse(key) as [
              ServiceName,
              string,
              string | null,
            ];
            if (
              result.fingerprint ===
              modelTestFingerprint(draft, service, profileId, modelId)
            )
              next[key] = {
                ...result,
                fingerprint: modelTestFingerprint(
                  normalized,
                  service,
                  profileId,
                  modelId,
                ),
              };
          }
          return next;
        });
        setStoredDraft(payload.draft ?? null);
        setSavedSignature(null);
        invalidateLLMOptionsCache();
        setToast(t("Applied"));
        return true;
      } catch (error) {
        setToast(
          t("Could not apply: {{message}}", {
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        return false;
      } finally {
        setApplying(false);
      }
    },
    [draft, setApplying, setCatalog, setDraft, setModelTests, setSavedSignature, setStoredDraft, setToast, t],
  );

  const saveProvider = useCallback(
    async (service: ServiceName, profileId: string): Promise<boolean> => {
      const profile = draft.services[service].profiles.find(
        (item) => item.id === profileId,
      );
      if (!profile) return false;
      const connection = draft.connections?.find(
        (item) => item.id === profile.connection_id,
      );
      const activate =
        draft.services[service].active_profile_id === profileId &&
        (service !== "task" ||
          !["inherit", "reference"].includes(
            draft.services.task.mode ?? "profiles",
          ));
      setApplying(true);
      try {
        const response = await apiFetch(
          apiUrl("/api/settings/apply/provider"),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              service,
              profile,
              connection,
              activate,
              active_model_id: draft.services[service].active_model_id,
            }),
          },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            typeof payload.detail === "string"
              ? payload.detail
              : `HTTP ${response.status}`,
          );
        const live = payload.catalog as Catalog;
        setCatalog(live);
        setDraft((current) =>
          reconcileProviderSave(current, draft, live, service, profileId),
        );
        // Saving masks credentials and normalizes fields. Keep tests valid for
        // that exact submission; subsequent user edits still invalidate them.
        const normalized = reconcileProviderSave(
          draft,
          draft,
          live,
          service,
          profileId,
        );
        setModelTests((current) => {
          const next = { ...current };
          const modelIds =
            service === "search"
              ? [undefined]
              : profile.models.map((model) => model.id);
          for (const modelId of modelIds) {
            const key = modelTestKey(service, profileId, modelId);
            const result = next[key];
            if (
              result?.fingerprint ===
              modelTestFingerprint(draft, service, profileId, modelId)
            )
              next[key] = {
                ...result,
                fingerprint: modelTestFingerprint(
                  normalized,
                  service,
                  profileId,
                  modelId,
                ),
              };
          }
          return next;
        });
        setStoredDraft(payload.draft ?? null);
        setSavedSignature(null);
        invalidateLLMOptionsCache();
        setToast(t("Provider saved"));
        return true;
      } catch (error) {
        setToast(
          t("Could not apply: {{message}}", {
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        return false;
      } finally {
        setApplying(false);
      }
    },
    [draft, setApplying, setCatalog, setDraft, setModelTests, setSavedSignature, setStoredDraft, setToast, t],
  );

  /** Apply — move everything into the live files and clear the draft. */
  const applyCatalog = useCallback(async () => {
    setApplying(true);
    // Save the payloads and callbacks represented by this Apply. Edits made
    // during a request remain a new draft, including on the same page.
    const applyingExtensions = Array.from(pendingRef.current, ([key, payload]) => {
      const ext = extensionsRef.current.get(key);
      return { key, payload, save: ext?.dirty ? ext.save : null };
    });
    try {
      if (catalogEditable) {
        for (const [service, bucket] of Object.entries(draft.services)) {
          for (const profile of bucket.profiles) {
            for (const model of profile.models) {
              const original = catalog.services[service as ServiceName].profiles
                .find((item) => item.id === profile.id)?.models.find((item) => item.id === model.id);
              if (JSON.stringify(original) !== JSON.stringify(model) && !model.model.trim()) {
                throw new Error(t("Enter a model ID before applying changes."));
              }
            }
          }
        }
      }

      // Park the current state server-side first so Apply promotes exactly
      // what is on screen, and so credentials typed into a draft never have
      // to round-trip through the browser as placeholders. A deployment without
      // the legacy settings service has no draft store (404), but its UI
      // preferences may still have an account home (/ui/preferences), so a
      // successful extension save is a real server save and the toast says so.
      let legacyMissing = legacyAvailable === false;
      let wroteServer = !legacyMissing;
      let wroteLocal = false;
      if (!legacyMissing) {
        const draftResponse = await apiFetch(apiUrl("/api/settings/draft"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draftEnvelope()),
        });
        if (draftResponse.status === 404 && !catalogEditable) {
          legacyMissing = true;
          wroteServer = false;
          setLegacyAvailable(false);
        } else {
          await asJsonOrThrow(draftResponse);
        }
      }

      // Pages still on screen save themselves — they refresh their own local
      // state and surface their own errors. Everything else pending is
      // written straight to the endpoint that owns it.
      for (const { key, payload, save } of applyingExtensions) {
        const mode = save ? await save() : await applyExtensionPayload(key, payload);
        if (mode === "local") wroteLocal = true;
        else wroteServer = true;
        // A ui save closure already applies the theme and mode; apply here
        // only when there is no closure (a restored draft payload).
        if (key === "ui" && !save) applyUi(payload as UiSettings);
      }

      if (catalogEditable) {
        const response = await apiFetch(apiUrl("/api/settings/apply"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });
        const payload = await asJsonOrThrow(response);
        if (!payload.catalog)
          throw new Error("Missing catalog in apply response");
        setCatalog(payload.catalog);
        setDraft(cloneCatalog(payload.catalog));
        invalidateLLMOptionsCache();
        try {
          const statusResponse = await apiFetch(apiUrl("/api/system/status"));
          if (statusResponse.ok)
            setStatus((await statusResponse.json()) as SystemStatus);
        } catch {
          /* Applying succeeded; diagnostics can be retried independently. */
        }
      } else if (!legacyMissing) {
        const response = await apiFetch(apiUrl("/api/settings/draft"), {
          method: "DELETE",
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      }
      clearPending(
        new Map(applyingExtensions.map(({ key, payload }) => [key, payload])),
      );
      setStoredDraft(null);
      setSavedSignature(null);
      setDraftRevision((value) => value + 1);
      // Never claim a server save that did not happen.
      const deviceOnly = wroteLocal || !wroteServer;
      setToast(deviceOnly ? t("Saved on this device") : t("Applied"));
    } catch (err) {
      setToast(
        t("Could not apply: {{message}}", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setApplying(false);
    }
  }, [catalog, draft, catalogEditable, legacyAvailable, setLegacyAvailable, clearPending, draftEnvelope, applyUi, extensionsRef, pendingRef, setApplying, setCatalog, setDraft, setDraftRevision, setSavedSignature, setStatus, setStoredDraft, setToast, t]);

  /** Stage a named preset over the current draft without applying anything. */
  const stagePreset = useCallback(
    async (presetId: string): Promise<boolean> => {
      setSaving(true);
      try {
        const response = await apiFetch(
          apiUrl(`/api/settings/presets/${presetId}/draft`),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(draftEnvelope()),
          },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as {
          draft: StoredDraft | null;
        };
        const stored = payload.draft;
        const pending = new Map(
          Object.entries(stored?.extensions ?? {}),
        );

        pendingRef.current.clear();
        for (const [key, value] of pending.entries()) {
          pendingRef.current.set(key, value);
        }
        syncPendingKeys();
        if (stored?.catalog) setDraft(cloneCatalog(stored.catalog));
        setStoredDraft(stored);
        // The server has the exact staged envelope; avoid the toolbar calling
        // it unsaved while the new draft signature is still propagating.
        setSavedSignature(
          JSON.stringify({
            catalog: catalogEditable ? (stored?.catalog ?? draft) : null,
            extensions: JSON.stringify(Object.fromEntries(pending.entries())),
          }),
        );
        setDraftRevision((value) => value + 1);
        setToast(t("Preset loaded as a draft — review before applying"));
        return true;
      } catch (err) {
        setToast(
          t("Could not load the preset: {{message}}", {
            message: err instanceof Error ? err.message : String(err),
          }),
        );
        return false;
      } finally {
        setSaving(false);
      }
    },
    [catalogEditable, draft, draftEnvelope, pendingRef, setDraft, setDraftRevision, setSavedSignature, setSaving, setStoredDraft, setToast, syncPendingKeys, t],
  );

  /** Throw the draft away and go back to what is actually live. */
  const discardDraft = useCallback(async () => {
    setApplying(true);
    try {
      // Without the legacy service there is no stored draft to delete.
      if (legacyAvailable !== false) {
        const response = await apiFetch(apiUrl("/api/settings/draft"), {
          method: "DELETE",
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      }
      clearPending();
      setStoredDraft(null);
      setSavedSignature(null);
      setDraft(cloneCatalog(catalog));
      // Back to the applied theme (the same rule as the load): the stored choice, else the last applied one.
      setTheme(getStoredTheme() ?? appliedThemeRef.current ?? DEFAULT_THEME_ID);
      setToast(t("Draft discarded"));
      // Pages holding their own copy of a discarded payload have to re-read.
      setDraftRevision((value) => value + 1);
    } catch (err) {
      setToast(
        t("Could not discard the draft: {{message}}", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setApplying(false);
    }
  }, [appliedThemeRef, catalog, clearPending, legacyAvailable, setApplying, setDraft, setDraftRevision, setSavedSignature, setStoredDraft, setTheme, setToast, t]);

  return {
    draftEnvelope,
    saveDraft,
    applyService,
    saveRegistry,
    saveProvider,
    applyCatalog,
    stagePreset,
    discardDraft,
  };
}
