"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Layers } from "lucide-react";

import { platformFetch } from "@/shared/api/platform";

import { collectionPath } from "./links";
import type { CollectionView, PageResult } from "./types";

export interface CollectionStripProps {
  /** The section heading level; Discover uses 2, Search uses 2 under its page title. */
  headingId: string;
  className?: string;
}

/**
 * Operator-published collections (`GET /catalog/collections`), linked to their
 * pages. Nothing renders when the operator has published none, or when the read
 * fails: Discover and Search never spend page space on an empty shelf.
 */
export function CollectionStrip({ headingId, className }: CollectionStripProps) {
  const { t } = useTranslation();
  const [collections, setCollections] = useState<CollectionView[]>([]);

  useEffect(() => {
    let active = true;
    void platformFetch<PageResult<CollectionView>>("/catalog/collections?limit=6")
      .then(result => {
        if (active) setCollections(result.items);
      })
      .catch(() => {
        if (active) setCollections([]);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!collections.length) return null;

  return (
    <section aria-labelledby={headingId} className={className}>
      <h2 id={headingId} className="text-lg font-heading text-foreground">
        {t("Curated collections")}
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {collections.map(collection => (
          <li key={collection.id} className="min-w-0">
            <Link
              href={collectionPath(collection.slug)}
              className="inline-flex max-w-full items-center gap-2 rounded-control border border-border bg-card px-3 py-2 text-sm text-foreground shadow-control transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Layers size={15} aria-hidden="true" className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate font-label">{collection.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
