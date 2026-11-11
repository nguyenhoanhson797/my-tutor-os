"use client";

import type { ReactNode } from "react";
import { Skeleton } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { Card, type IconChipTone } from "@/shared/ui";

import { InlineAlert } from "@/shared/ui";
/** Section glyphs are coloured line icons in the mockup, not tinted chips. */
const ICON_TONE: Record<IconChipTone, string> = {
  neutral: "text-muted-foreground",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  violet: "text-violet",
  rose: "text-rose",
  teal: "text-teal",
};

/** Shared card chrome for the learner home panels. */
export function HomePanel({
  title,
  icon,
  iconTone = "info",
  extra,
  children,
  className = "",
}: {
  title: string;
  icon?: ReactNode;
  iconTone?: IconChipTone;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={`p-5 ${className}`}>
      <div className="mb-3.5 flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-size-base font-heading text-foreground">
          {icon ? (
            <span aria-hidden="true" className={ICON_TONE[iconTone]}>
              {icon}
            </span>
          ) : null}
          <span className="min-w-0">{title}</span>
        </h2>
        {extra ? <span className="shrink-0">{extra}</span> : null}
      </div>
      {children}
    </Card>
  );
}

export function PanelLoading() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("Loading…")}>
      <Skeleton active title={false} paragraph={{ rows: 3 }} />
    </div>
  );
}

export function PanelError({ message }: { message: string }) {
  return (
    <InlineAlert appearance="plain" tone="danger" className="text-sm text-destructive">
      {message}
    </InlineAlert>
  );
}

export function PanelEmpty({ message }: { message: string }) {
  // A one-line state, not an illustration: empty panels should not outweigh
  // the panels that carry real work.
  return (
    <p className="rounded-control border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
      {message}
    </p>
  );
}
