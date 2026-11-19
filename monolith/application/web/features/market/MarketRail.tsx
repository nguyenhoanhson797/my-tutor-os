"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/shared/ui/antd";
import {
  ChevronRight,
  Code2,
  Database,
  LineChart,
  Palette,
  Sparkles,
} from "lucide-react";

import { Card, IconChip, type IconChipTone } from "@/shared/ui";

import { CreateCTA } from "./CreateCTA";
import { buildTopCreators, buildTopicCollections } from "./market-model";
import type { ListingView } from "./types";

const TOPIC_TONES: IconChipTone[] = ["info", "teal", "violet", "warning", "success"];

function topicIcon(topic: string) {
  const key = topic.toLowerCase();
  if (/(sql|data|database)/.test(key)) return <Database size={16} />;
  if (/(code|program|web|react|javascript)/.test(key)) return <Code2 size={16} />;
  if (/(design|ux|ui|art)/.test(key)) return <Palette size={16} />;
  if (/(business|market|finance)/.test(key)) return <LineChart size={16} />;
  return <Sparkles size={16} />;
}

/**
 * Right rail from mockup 03. Every row is derived from the listings currently
 * on the page; counts say "in these results" instead of claiming catalog-wide
 * totals the API does not expose. A list with nothing to show is left out, so
 * the rail never carries "none in these results" placeholders.
 */
export function MarketRail({ items }: { items: ListingView[] }) {
  const { t } = useTranslation();
  const topics = buildTopicCollections(items);
  const creators = buildTopCreators(items);
  const hasTopics = topics.length > 0;
  const hasCreators = creators.length > 0;

  return (
    <aside className="min-w-0 space-y-5" aria-label={t("Marketplace highlights")}>
      {hasTopics || hasCreators ? (
        <Card className="p-5">
          {hasTopics ? (
            <section aria-labelledby="market-topics-heading">
              <h2 id="market-topics-heading" className="text-size-base font-heading text-foreground">
                {t("Browse topics")}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("Explore the catalog by topic")}
              </p>
              <ul className="mt-3 space-y-1">
                {topics.map((topic, index) => (
                  <li key={topic.topic}>
                    <Link
                      href={topic.href}
                      className="flex items-center gap-2.5 rounded-control px-1.5 py-2 transition-colors hover:bg-muted"
                    >
                      <IconChip tone={TOPIC_TONES[index % TOPIC_TONES.length]} size="sm" filled>
                        {topicIcon(topic.topic)}
                      </IconChip>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-strong text-foreground">
                          {topic.topic}
                        </span>
                        <span className="block text-size-micro text-muted-foreground">
                          {t("{{count}} in these results", { count: topic.count })}
                        </span>
                      </span>
                      <ChevronRight
                        size={15}
                        aria-hidden="true"
                        className="shrink-0 text-muted-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {hasTopics && hasCreators ? <div className="my-4 h-px bg-border" /> : null}

          {hasCreators ? (
            <section aria-labelledby="market-creators-heading">
              <h2 id="market-creators-heading" className="text-size-base font-heading text-foreground">
                {t("Top creators")}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("Creators publishing on MyTutorOS")}
              </p>
              <ul className="mt-3 space-y-2.5">
                {creators.map(creator => {
                  const row = (
                    <>
                      <Avatar
                        size={30}
                        src={creator.avatarUrl ?? undefined}
                        aria-hidden="true"
                        className="shrink-0 bg-accent text-xs font-strong text-brand-soft-foreground"
                      >
                        {creator.name.slice(0, 1).toUpperCase()}
                      </Avatar>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-label text-foreground">
                          {creator.name}
                        </span>
                        <span className="block text-size-micro text-muted-foreground">
                          {t("{{count}} in these results", { count: creator.count })}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <li key={creator.id ?? creator.name}>
                      {creator.href ? (
                        <Link
                          href={creator.href}
                          className="flex items-center gap-2.5 rounded-control px-1 py-1 transition-colors hover:bg-muted"
                        >
                          {row}
                        </Link>
                      ) : (
                        <span className="flex items-center gap-2.5 px-1 py-1">{row}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </Card>
      ) : null}

      <CreateCTA />
    </aside>
  );
}
