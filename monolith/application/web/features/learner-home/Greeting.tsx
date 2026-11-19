"use client";

import { CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, BrandLogo } from "@/shared/ui";

import { formatLongDate, greetingKey, hourInZone } from "./time";

export function Greeting({
  name,
  currentDays,
  zone,
}: {
  name?: string;
  currentDays?: number;
  zone?: string;
}) {
  const { t, i18n } = useTranslation();
  const now = new Date();
  const greeting = t(greetingKey(hourInZone(now, zone)));
  const heading = name ? `${greeting}, ${name}` : greeting;

  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-4">
        <BrandLogo variant="symbol" height={44} decorative className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <h1 className="text-heading-2 text-foreground">
            {heading}
          </h1>
          <p className="mt-1.5 text-sm leading-6 tracking-[-0.01em] text-muted-foreground">
            {typeof currentDays === "number" && currentDays > 0
              ? t("Keep going! You're making great progress on your learning journey.")
              : t("Ready to start learning? Pick a lesson when you're ready.")}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 pl-12 sm:pt-2 sm:pl-0">
        <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm text-muted-foreground">
          <CalendarDays size={17} aria-hidden="true" />
          <time dateTime={now.toISOString()}>{formatLongDate(now, zone, i18n.language)}</time>
        </span>
        {typeof currentDays === "number" && currentDays > 0 ? (
          <Badge tone="info">{t("Day {{count}}", { count: currentDays })}</Badge>
        ) : null}
      </div>
    </header>
  );
}
