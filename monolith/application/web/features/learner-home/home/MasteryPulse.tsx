"use client";

import { useTranslation } from "react-i18next";

import { Badge, type BadgeTone } from "@/shared/ui";

import type { MasteryTopicView, PanelState } from "../types";

function levelBadge(level: MasteryTopicView["level"]): { tone: BadgeTone; label: string } {
  if (level === "strong") return { tone: "success", label: "Strong" };
  if (level === "developing") return { tone: "warning", label: "Developing" };
  return { tone: "info", label: "New" };
}

/**
 * The mastery pulse (mockup S1): up to three compact tiles, each a topic and its
 * score band. It appears only once real mastery exists — never an invented row.
 */
export function MasteryPulse({ state }: { state: PanelState<MasteryTopicView[]> }) {
  const { t } = useTranslation();
  if (state.status !== "ready" || state.data.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {state.data.slice(0, 3).map(topic => {
        const badge = levelBadge(topic.level);
        const score = topic.score === null ? null : Math.round(topic.score * 100);
        return (
          <div
            key={topic.topic}
            className="min-w-36 flex-1 rounded-control border border-border bg-card px-3 py-2"
          >
            <p className="truncate text-sm font-strong text-foreground">{topic.topic}</p>
            <Badge tone={badge.tone} className="mt-1">
              {score !== null ? `${score} · ` : ""}
              {t(badge.label)}
            </Badge>
          </div>
        );
      })}
    </div>
  );
}