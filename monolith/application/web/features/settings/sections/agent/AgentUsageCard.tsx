"use client";

import { Banknote, Coins, MessagesSquare } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ProgressBar, StatTile } from "@/shared/ui";
import {
  formatCount,
  formatUsd,
  usageRatio,
  type AgentLimits,
  type AgentUsageToday,
} from "@/lib/agent-settings";

export function AgentUsageCard({
  usage,
  limits,
}: {
  usage: AgentUsageToday | null;
  limits: AgentLimits;
}) {
  const { t } = useTranslation();
  if (!usage) {
    return (
      <p className="text-size-compact text-muted-foreground">
        {t("No usage recorded yet today.")}
      </p>
    );
  }
  const usdRatio = usageRatio(usage.usd, limits.daily_usd);
  const tokenRatio = usageRatio(usage.tokens, limits.daily_tokens);
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          icon={<Banknote aria-hidden className="h-4 w-4" />}
          value={formatUsd(usage.usd)}
          label={t("Spend today")}
        />
        <StatTile
          icon={<Coins aria-hidden className="h-4 w-4" />}
          iconTone="violet"
          value={formatCount(usage.tokens)}
          label={t("Tokens today")}
        />
        <StatTile
          icon={<MessagesSquare aria-hidden className="h-4 w-4" />}
          iconTone="teal"
          value={formatCount(usage.turns)}
          label={t("Turns today")}
        />
      </div>
      {usdRatio != null ? (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between text-size-micro text-muted-foreground">
            <span>{t("Daily spend cap")}</span>
            <span className="tabular-nums">
              {formatUsd(usage.usd)} / {formatUsd(limits.daily_usd)}
            </span>
          </div>
          <ProgressBar
            value={Math.round(usdRatio * 100)}
            tone={usdRatio >= 0.9 ? "warning" : "primary"}
            label={t("Daily spend used")}
          />
        </div>
      ) : null}
      {tokenRatio != null ? (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between text-size-micro text-muted-foreground">
            <span>{t("Daily token cap")}</span>
            <span className="tabular-nums">
              {formatCount(usage.tokens)} / {formatCount(limits.daily_tokens)}
            </span>
          </div>
          <ProgressBar
            value={Math.round(tokenRatio * 100)}
            tone={tokenRatio >= 0.9 ? "warning" : "violet"}
            label={t("Daily tokens used")}
          />
        </div>
      ) : null}
      <p className="text-size-micro text-muted-foreground">
        {t("Counted for {{date}}. Reset happens at midnight, local time.", { date: usage.date })}
      </p>
    </div>
  );
}
