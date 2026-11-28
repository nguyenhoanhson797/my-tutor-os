"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";

import { Button, Checkbox, CheckboxGroup, RadioGroup, SearchInput } from "@/shared/ui";

import {
  DURATION_BUCKETS,
  LEVELS,
  MIN_RATING_THRESHOLD,
  hasActiveFilters,
  type ListingKind,
  type MarketFilters,
} from "./filters";
import type { DurationBucket, Level } from "./types";

const LEVEL_LABELS: Record<Level, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const DURATION_LABELS: Record<DurationBucket, string> = {
  lt60: "Under 1 hour",
  "60to180": "1–3 hours",
  "180to360": "3–6 hours",
  gt360: "6+ hours",
};

export interface FilterSidebarProps {
  filters: MarketFilters;
  /** Topics present in the loaded catalog. There is no facets endpoint yet. */
  topics: string[];
  onChange: (patch: Partial<MarketFilters>) => void;
  onReset: () => void;
  /** Layout classes for the grid column this panel occupies on the page. */
  className?: string;
}

/**
 * Filter panel from mockup 03. Every control is the design system's own: the radio and checkbox
 * groups are native inputs, the topic search is a native search field, and the buttons come from the
 * kit — so this route never pulls `@/shared/ui/antd` (and antd's whole component bridge) into the
 * bundle. Each group is a `fieldset` with a `legend`, so the visible heading is also its accessible
 * name.
 */
export function FilterSidebar({ filters, topics, onChange, onReset, className = "" }: FilterSidebarProps) {
  const { t } = useTranslation();
  const [topicQuery, setTopicQuery] = useState("");
  const availableTopics = useMemo(() => {
    const all = [...new Set([...topics, ...filters.topics])].sort((left, right) => left.localeCompare(right));
    const needle = topicQuery.trim().toLowerCase();
    return needle ? all.filter(topic => topic.toLowerCase().includes(needle)) : all;
  }, [topics, filters.topics, topicQuery]);

  return (
    <aside
      aria-label={t("Filters")}
      className={`min-w-0 space-y-5 lg:sticky lg:top-6 lg:self-start ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-heading text-foreground">{t("Filters")}</h2>
        {hasActiveFilters(filters) ? (
          <Button type="text" size="sm" onClick={onReset} className="h-7 px-1 text-xs">
            {t("Clear filters")}
          </Button>
        ) : null}
      </div>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Type")}</legend>
        {/* The catalog takes one `kind` value (`catalog/router.py`), so this group is single-select. */}
        <RadioGroup<ListingKind | "">
          value={filters.kind ?? ""}
          onChange={value => onChange({ kind: value ? value : null })}
          options={[
            { label: t("All types"), value: "" },
            { label: t("Courses"), value: "course" },
            { label: t("Learning paths"), value: "path" },
          ]}
        />
      </fieldset>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Topic")}</legend>
        <SearchInput
          label={t("Search topics")}
          value={topicQuery}
          onChange={setTopicQuery}
        />
        {availableTopics.length ? (
          <CheckboxGroup<string>
            value={filters.topics}
            onChange={values => onChange({ topics: values })}
            options={availableTopics.map(topic => ({ label: topic, value: topic }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t("No topics available yet.")}</p>
        )}
      </fieldset>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Level")}</legend>
        <CheckboxGroup<Level>
          value={filters.levels}
          onChange={values => onChange({ levels: values })}
          options={LEVELS.map(value => ({ label: t(LEVEL_LABELS[value]), value }))}
        />
      </fieldset>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Duration")}</legend>
        {/* The catalog accepts one duration bucket (`duration=...`), so this group is single-select. */}
        <RadioGroup<DurationBucket | "">
          value={filters.duration ?? ""}
          onChange={value => onChange({ duration: value ? value : null })}
          options={[
            { label: t("Any duration"), value: "" },
            ...DURATION_BUCKETS.map(value => ({ label: t(DURATION_LABELS[value]), value })),
          ]}
        />
      </fieldset>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Price")}</legend>
        {/* Every catalog listing is free, so a checked, disabled checkbox would
            read as a broken filter rather than a fact. */}
        <p className="text-sm text-muted-foreground">{t("All courses are free")}</p>
      </fieldset>

      <fieldset className="min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-strong text-foreground">{t("Rating")}</legend>
        <Checkbox
          checked={filters.minRating !== null && filters.minRating >= MIN_RATING_THRESHOLD}
          onChange={checked => onChange({ minRating: checked ? MIN_RATING_THRESHOLD : null })}
        >
          <span className="inline-flex items-center gap-1">
            {Array.from({ length: 5 }).map((_, index) => (
              <Star
                key={index}
                size={13}
                aria-hidden="true"
                className={
                  filters.minRating !== null && filters.minRating >= MIN_RATING_THRESHOLD
                    ? "fill-[color:var(--color-star)] text-[color:var(--color-star)]"
                    : "text-muted-foreground/50"
                }
              />
            ))}
            <span className="ml-1">{t("4.5 and up")}</span>
          </span>
        </Checkbox>
      </fieldset>
    </aside>
  );
}
