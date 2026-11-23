import { flattenModels } from "@/lib/provider-registry";
import type { ServiceName } from "@/features/settings/store/SettingsStore";

export type ModelPage = "llm" | "embedding" | "search" | "voice" | "multimodal";

export const PAGE_SERVICES: Record<ModelPage, ServiceName[]> = {
  llm: ["llm", "task"],
  embedding: ["embedding"],
  search: ["search"],
  voice: ["tts", "stt"],
  multimodal: ["imagegen", "videogen"],
};

export type ModelRow = ReturnType<typeof flattenModels>[number];
