"use client";

import { useTranslation } from "react-i18next";

import { ModelsWorkspace } from "@/features/settings/components/ModelsWorkspace";
import type { ModelPage } from "@/features/settings/model/modelWorkspaceTypes";
import { ProvidersWorkspace } from "@/features/settings/components/ProvidersWorkspace";
import { SettingsPageHeader } from "@/features/settings/components/shared";
import { TaskModelsWorkspace } from "@/features/settings/components/TaskModelsWorkspace";
import type { ServiceName } from "@/features/settings/store/SettingsStore";

import { VoicePlaybackPrefs } from "./VoicePlaybackPrefs";

export type ModelSettingsPageConfig =
  | { workspace: "providers"; title: string; description: string }
  | { workspace: "task"; title: string; description: string }
  | {
      workspace: "models";
      page: ModelPage;
      title: string;
      description: string;
      initialService?: ServiceName;
      voicePrefs?: boolean;
    };

/**
 * One page shell for every model service. The settings registry supplies the
 * config, so adding a service page no longer means another near-identical
 * 18-line wrapper file.
 */
export default function ModelSettingsPage(config: ModelSettingsPageConfig) {
  const { t } = useTranslation();

  return (
    <div>
      <SettingsPageHeader
        title={t(config.title)}
        description={t(config.description)}
      />
      {config.workspace === "providers" ? <ProvidersWorkspace /> : null}
      {config.workspace === "task" ? <TaskModelsWorkspace /> : null}
      {config.workspace === "models" ? (
        <>
          {config.voicePrefs ? <VoicePlaybackPrefs /> : null}
          <p className="mb-3 text-size-compact text-muted-foreground">
            {t(
              "This default is what course builds, search, embeddings and summaries use when no chat is open.",
            )}
          </p>
          <ModelsWorkspace
            page={config.page}
            initialService={config.initialService}
          />
        </>
      ) : null}
    </div>
  );
}
