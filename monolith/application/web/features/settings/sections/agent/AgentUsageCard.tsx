"use client";

import { Banknote, Coins, MessagesSquare } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ProgressBar, StatTile } from "@/shared/ui";
import {
  effectiveDailyUsdCaps,
  formatCount,
  formatUsd,
  usageRatio,
  type AgentUsage,
} from "@/lib/agent-settings";

export function AgentUsageCard({ usage }: { usage: AgentUsage | null }) {
  const { t } = useTranslation();
  if (!usage) {
    return (
      <p className="text-size-compact text-muted-foreground">
        {t("No usage recorded yet today.")}
      </p>
    );
  }
  const cap = effectiveDailyUsdCaps(usage.caps);
  const ratio = usageRatio(usage.today.usd, cap);
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          icon={<Banknote aria-hidden className="h-4 w-4" />}
          value={formatUsd(usage.today.usd)}
          label={t("Spend today")}
        />
        <StatTile
          icon={<Coins aria-hidden className="h-4 w-4" />}
          iconTone="violet"
          value={formatCount(usage.today.tokens)}
          label={t("Tokens today")}
        />
        <StatTile
          icon={<MessagesSquare aria-hidden className="h-4 w-4" />}
          iconTone="teal"
          value={formatCount(usage.today.turns)}
          label={t("Turns today")}
        />
      </div>
      {ratio != null ? (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between text-size-micro text-muted-foreground">
            <span>{t("Daily spend cap")}</span>
            <span className="tabular-nums">
              {formatUsd(usage.today.usd)} / {formatUsd(cap)}
            </span>
          </div>
          <ProgressBar
            value={Math.round(ratio * 100)}
            tone={ratio >= 0.9 ? "warning" : "primary"}
            label={t("Daily spend used")}
          />
        </div>
      ) : null}
      <dl className="grid gap-2 text-size-compact sm:grid-cols-3">
        <div>
          <dt className="text-size-micro text-muted-foreground">{t("This month")}</dt>
          <dd className="font-label text-foreground">
            {formatUsd(usage.month.usd)} · {formatCount(usage.month.tokens)} {t("tokens")}
          </dd>
        </div>
        <div>
          <dt className="text-size-micro text-muted-foreground">{t("Paid by your key")}</dt>
          <dd className="font-label text-foreground">{formatUsd(usage.by_billing.byok)}</dd>
        </div>
        <div>
          <dt className="text-size-micro text-muted-foreground">{t("Paid by the platform")}</dt>
          <dd className="font-label text-foreground">{formatUsd(usage.by_billing.platform)}</dd>
        </div>
      </dl>
      <p className="text-size-micro text-muted-foreground">
        {t(
          "Caps are counted in UTC; today's window is labelled in {{timezone}} for reading only.",
          { timezone: usage.timezone },
        )}
      </p>
    </div>
  );
}
