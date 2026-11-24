"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/shared/ui";
import { useSettings } from "@/features/settings/store/SettingsStore";
import { useSettingsAccess } from "@/features/settings/navigation/SettingsAccessProvider";
import {
  resolveSettingsKey,
  settingsAnchorHref,
} from "@/features/settings/navigation/settings-nav";
import {
  settingsPageFamily,
  visibleSettingsPages,
} from "@/features/settings/navigation/settings-pages";

const loading = () => (
  <div
    className="min-h-48 animate-pulse rounded-card bg-muted/30"
    aria-busy="true"
  />
);
const General = dynamic(() => import("./SettingsOverview"), { loading });
const Usage = dynamic(() => import("@/features/settings/sections/UsageSettingsSection"), { loading });
const DataMigration = dynamic(() => import("@/features/settings/sections/DataMigrationSettingsSection"), { loading });
const Status = dynamic(() => import("./SettingsRuntimePage"), { loading });
const Appearance = dynamic(
  () => import("@/features/settings/sections/AppearanceSettingsSection"),
  {
    loading,
  },
);
const Network = dynamic(
  () => import("@/features/settings/sections/NetworkSettingsSection"),
  {
    loading,
  },
);
const Knowledge = dynamic(
  () => import("@/features/settings/sections/DocumentParsingSettingsSection"),
  { loading },
);
const Memory = dynamic(
  () => import("@/features/settings/sections/MemorySettingsSection"),
  {
    loading,
  },
);
const MemoryAccount = dynamic(
  () => import("@/features/settings/sections/MemoryAccountSection"),
  { loading },
);
const About = dynamic(
  () => import("@/features/settings/sections/AboutSettingsSection"),
  {
    loading,
  },
);
const Learner = dynamic(
  () => import("@/features/settings/sections/LearnerProfileSettingsSection"),
  { loading },
);
const Guardian = dynamic(
  () => import("@/features/settings/sections/GuardianSettingsSection"),
  {
    loading,
  },
);
const ModelSettings = dynamic(
  () => import("@/features/settings/sections/models/ModelSettingsPage"),
  { loading },
);

const MODEL_PAGES: Record<
  string,
  import("@/features/settings/sections/models/ModelSettingsPage").ModelSettingsPageConfig
> = {
  connections: {
    workspace: "providers",
    title: "Providers",
    description:
      "Manage provider names, URLs, and credentials. Configure models on their own pages.",
  },
  llm: {
    workspace: "models",
    page: "llm",
    title: "Language models",
    description:
      "Manage language models and their context, capabilities, and connection tests.",
  },
  "task-models": {
    workspace: "task",
    title: "Task models",
    description:
      "The model behind the calls MyTutorOS makes on its own — titles, suggestions, lookups. Set one for all of them, or give a task its own.",
  },
  embedding: {
    workspace: "models",
    page: "embedding",
    title: "Embedding models",
    description: "Manage embedding models for retrieval and knowledge bases.",
  },
  search: {
    workspace: "models",
    page: "search",
    title: "Search",
    description: "Configure and test search engines using saved providers.",
  },
  tts: {
    workspace: "models",
    page: "voice",
    initialService: "tts",
    voicePrefs: true,
    title: "settings.serviceConfig.voiceServices",
    description:
      "Manage speech synthesis and transcription models using saved providers.",
  },
  stt: {
    workspace: "models",
    page: "voice",
    initialService: "stt",
    title: "settings.serviceConfig.voiceServices",
    description:
      "Manage speech synthesis and transcription models using saved providers.",
  },
  imagegen: {
    workspace: "models",
    page: "multimodal",
    initialService: "imagegen",
    title: "Multimodal generation",
    description:
      "Manage image and video generation models using saved providers.",
  },
  videogen: {
    workspace: "models",
    page: "multimodal",
    initialService: "videogen",
    title: "Multimodal generation",
    description:
      "Manage image and video generation models using saved providers.",
  },
  voice: {
    workspace: "models",
    page: "voice",
    voicePrefs: true,
    title: "settings.serviceConfig.voiceServices",
    description:
      "Manage speech synthesis and transcription models using saved providers.",
  },
  multimodal: {
    workspace: "models",
    page: "multimodal",
    title: "Multimodal generation",
    description:
      "Manage image and video generation models using saved providers.",
  },
};

const VideoLearning = dynamic(
  () => import("@/features/settings/sections/VideoLearningSettingsSection"),
  { loading },
);
const Tools = dynamic(
  () => import("@/features/settings/sections/ToolsSettingsSection"),
  {
    loading,
  },
);
const Capabilities = dynamic(
  () => import("@/features/settings/sections/CapabilitiesSettingsSection"),
  { loading },
);
const Starters = dynamic(
  () => import("@/features/settings/sections/StartersSettingsSection"),
  {
    loading,
  },
);
const Attachments = dynamic(
  () => import("@/features/settings/sections/AttachmentsSettingsSection"),
  { loading },
);
const AgentSettings = dynamic(
  () => import("@/features/settings/sections/AgentSettingsSection"),
  { loading },
);
const Agent = dynamic(
  () =>
    import("./SubagentSettingsEditor").then(
      (module) => module.SubagentSettingsEditor,
    ),
  { loading },
);

const PAGES: Record<string, React.ComponentType> = {
  "data-migration": DataMigration,
  general: General,
  status: Status,
  usage: Usage,
  appearance: Appearance,
  network: Network,
  knowledge: Knowledge,
  memory: Memory,
  about: About,
  "learner-profile": Learner,
  guardian: Guardian,
  "video-learning": VideoLearning,
  tools: Tools,
  capabilities: Capabilities,
  starters: Starters,
  attachments: Attachments,
  agent: AgentSettings,
};
const AGENTS = {
  "agent-claude-code": "claude_code",
  "agent-codex": "codex",
  "agent-grok": "grok",
  "agent-antigravity": "antigravity",
  "agent-kimi": "kimi",
  "agent-opencode": "opencode",
  "agent-mimo": "mimo",
  "agent-hermes": "hermes",
  "agent-hermes-remote": "hermes_remote",
  "agent-openclaw": "openclaw",
} as const;

export default function SettingsPageContent({ section }: { section: string }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const access = useSettingsAccess();
  const { settingsLoading, saving, applying, legacyAvailable } = useSettings();
  const key = resolveSettingsKey(section);
  const pages = visibleSettingsPages(access);
  const page = pages.find((item) => item.key === key);
  const family = settingsPageFamily(key).flatMap((member) =>
    pages.filter((item) => item.key === member),
  );
  const zh = i18n.language?.toLowerCase().startsWith("zh");
  useEffect(() => {
    if (key !== section)
      router.replace(settingsAnchorHref(key) + window.location.search, {
        scroll: false,
      });
  }, [key, section, router]);
  if (!access.resolved) return loading();
  if (settingsLoading) return loading();
  if (!page) {
    // Learner-only and guardian-only pages are hidden by account type, so say who
    // the page is for and where to go instead of a bare "unavailable".
    const general = (
      <Link
        href="/settings/general"
        className="text-size-compact underline underline-offset-4"
      >
        {t("Go to General")}
      </Link>
    );
    if (key === "learner-profile")
      return (
        <EmptyState
          title={t("This page is for learner accounts.")}
          action={general}
        />
      );
    if (key === "guardian")
      return (
        <EmptyState
          title={t("This page is for guardian accounts.")}
          action={general}
        />
      );
    return (
      <EmptyState
        title={t("This settings page is unavailable.")}
        action={
          <Link
            href="/settings/general"
            className="text-size-compact underline underline-offset-4"
          >
            {t("Back to settings")}
          </Link>
        }
      />
    );
  }
  const modelConfig = MODEL_PAGES[key];
  const Component =
    key === "memory" && legacyAvailable === false ? MemoryAccount : PAGES[key];
  const kind = AGENTS[key as keyof typeof AGENTS];
  return (
    <fieldset disabled={saving || applying} aria-busy={saving || applying} className="min-w-0" data-settings-page={key}>
      {family.length > 1 && (
        <nav
          aria-label={t("Related settings")}
          className="mb-8 flex flex-wrap gap-1 border-b border-border/60 pb-3"
        >
          {family.map((item) => (
            <Link
              key={item.key}
              href={settingsAnchorHref(item.key)}
              scroll={false}
              aria-current={item.key === key ? "page" : undefined}
              className={`rounded-control px-3 py-2 text-size-compact outline-none focus-visible:ring-2 focus-visible:ring-ring ${item.key === key ? "bg-accent font-label" : "text-muted-foreground hover:bg-accent/50"}`}
            >
              {zh ? item.label.zh : item.label.en}
            </Link>
          ))}
        </nav>
      )}
      {modelConfig ? (
        <ModelSettings key={key} {...modelConfig} />
      ) : Component ? (
        <Component key={key} />
      ) : kind ? (
        <Agent key={key} kind={kind} />
      ) : null}
    </fieldset>
  );
}
