"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { TFunction } from "i18next";

import type { Catalog, LlmContextWindowDetection } from "@/lib/model-catalog-types";
import { getActiveModel } from "./settingsStoreModel";

export function useDetectedContextWindow({
  llmContextDetection,
  mutateCatalog,
  setToast,
  t,
}: {
  llmContextDetection: LlmContextWindowDetection | null;
  mutateCatalog: (mutator: (next: Catalog) => void) => void;
  setToast: Dispatch<SetStateAction<string>>;
  t: TFunction;
}) {
  const applyDetectedContextWindow = useCallback(() => {
    if (!llmContextDetection || llmContextDetection.source === "default") return;
    mutateCatalog((next) => {
      const target = next.services.llm;
      if (
        target.active_profile_id !== llmContextDetection.profileId ||
        target.active_model_id !== llmContextDetection.modelId
      ) {
        return;
      }
      const model = getActiveModel(next, "llm");
      if (!model) return;
      model.context_window = String(llmContextDetection.contextWindow);
      model.context_window_source = llmContextDetection.source;
      if (llmContextDetection.detectedAt) {
        model.context_window_detected_at = llmContextDetection.detectedAt;
      } else {
        delete model.context_window_detected_at;
      }
    });
    setToast(t("Detected context window written to draft"));
  }, [llmContextDetection, mutateCatalog, setToast, t]);

  return { applyDetectedContextWindow };
}
