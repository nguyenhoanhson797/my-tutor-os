"use client";

import { ArrowUpRight, Bookmark } from "lucide-react";
import { useTranslation } from "react-i18next";

import { courseEditHref, pathEditHref } from "@/shared/studio/links";
import { Button } from "@/shared/ui";

import type { ChatNavigation, ChatRemembered } from "./navigation";

/**
 * The buttons the agent offered this turn. Each opens its course or path in the editor; nothing
 * moves the page until the person presses one.
 */
export function NavigationButtons({ items }: { items: ChatNavigation[] }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map(item => {
        const href = item.kind === "path" ? pathEditHref(item.id) : courseEditHref(item.id);
        const label = item.title
          ? t("Open {{title}}", { title: item.title })
          : t(item.kind === "path" ? "Open path" : "Open course");
        return (
          <Button key={`${item.kind}:${item.id}`} size="sm" variant="secondary" href={href}>
            <ArrowUpRight size={14} aria-hidden className="mr-1" />
            {label}
          </Button>
        );
      })}
    </div>
  );
}

/** What the learner's memory kept from this turn, under the answer. */
export function RememberedNote({ facts }: { facts: ChatRemembered[] }) {
  const { t } = useTranslation();
  if (!facts.length) return null;
  return (
    <section
      aria-label={t("Saved to your memory")}
      className="min-w-0 space-y-1.5 rounded-card border border-border bg-card p-3 text-xs text-foreground"
    >
      <header className="flex items-center gap-1.5 font-medium text-muted-foreground">
        <Bookmark size={13} aria-hidden />
        <span>{t("Saved to your memory")}</span>
      </header>
      <ul className="list-disc space-y-0.5 pl-4">
        {facts.map((fact, index) => (
          <li key={`${index}:${fact.text}`} className="break-words">
            {fact.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
