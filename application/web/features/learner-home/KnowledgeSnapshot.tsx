"use client";

import Link from "next/link";
import { Brain, Code2, Database, LineChart, PenTool } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, IconChip, ProgressBar, type ProgressTone } from "@/shared/ui";
import type { MasteryTopicView, PanelState } from "./types";
import { HomePanel, PanelEmpty, PanelError, PanelLoading } from "./panel";

function levelBadge(level: MasteryTopicView["level"]): { tone: "success" | "warning" | "info"; label: string } {
  if (level === "strong") return { tone: "success", label: "Strong" };
  if (level === "developing") return { tone: "warning", label: "Developing" };
  return { tone: "info", label: "New" };
}

function levelTone(level: MasteryTopicView["level"]): ProgressTone {
  if (level === "strong") return "success";
  if (level === "developing") return "warning";
  return "primary";
}

/** A stable topic glyph; purely illustrative, never a mastery signal. */
function topicIcon(topic: string) {
  const key = topic.toLowerCase();
  if (/(sql|data|database)/.test(key)) return <Database size={17} />;
  if (/(react|front|web|javascript|typescript)/.test(key)) return <Code2 size={17} />;
  if (/(design|ux|ui)/.test(key)) return <PenTool size={17} />;
  if (/(system|architecture|algorithm)/.test(key)) return <LineChart size={17} />;
  return <Brain size={17} />;
}

export function KnowledgeSnapshot({
  state,
  quiet = false,
  stretch = true,
}: {
  state: PanelState<MasteryTopicView[]>;
  /** The agentic home coalesces panel errors into one page banner. */
  quiet?: boolean;
  /** Fill the grid cell. The context rail takes content height instead. */
  stretch?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <HomePanel
      title={t("Knowledge snapshot")}
      icon={<Brain size={17} />}
      iconTone="neutral"
      className={stretch ? "h-full" : undefined}
      extra={
        <Link
          href="/learn/progress"
          className="text-size-compact font-label text-brand-text hover:underline"
        >
          {t("View details")}
        </Link>
      }
    >
      {state.status === "loading" ? <PanelLoading /> : null}
      {state.status === "error" && !quiet ? (
        <PanelError message={t("Your knowledge snapshot could not be loaded.")} />
      ) : null}
      {state.status === "ready" && state.data.length === 0 ? (
        <PanelEmpty
          message={t("No topic mastery yet. Complete a graded assessment to see topics here.")}
        />
      ) : null}
      {state.status === "ready" && state.data.length > 0 ? (
        <ul className="space-y-2">
          {state.data.slice(0, 4).map(topic => {
            const badge = levelBadge(topic.level);
            const score = topic.score === null ? 0 : Math.round(topic.score * 100);
            return (
              <li
                key={topic.topic}
                className="rounded-card border border-border bg-card px-3 py-2.5"
              >
                <div className="flex items-start gap-3">
                  <IconChip tone="info" size="sm">
                    {topicIcon(topic.topic)}
                  </IconChip>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-strong text-foreground">
                        {topic.topic}
                      </span>
                      <Badge tone={badge.tone}>{t(badge.label)}</Badge>
                    </div>
                    <ProgressBar
                      className="mt-1.5"
                      size="sm"
                      value={score}
                      tone={levelTone(topic.level)}
                      label={
                        topic.score === null
                          ? t("{{topic}}: not scored yet", { topic: topic.topic })
                          : t("{{topic}}: score {{score}}", {
                              topic: topic.topic,
                              score: Math.round(topic.score * 100),
                            })
                      }
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </HomePanel>
  );
}
