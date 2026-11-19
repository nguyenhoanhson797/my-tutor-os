"use client";

import { useTranslation } from "react-i18next";

import { Dialog } from "@/shared/ui";

import { formatDateTime } from "./time";
import type { HomeConversationView } from "./types";

/** The learner's home threads, most recent activity first. Choosing one opens it. */
export function HomeHistory({
  open,
  items,
  activeId,
  onOpen,
  onClose,
}: {
  open: boolean;
  items: HomeConversationView[];
  activeId?: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();

  return (
    <Dialog open={open} title={t("History")} onClose={onClose} size="sm" closeLabel={t("Close")}>
      <ul className="flex flex-col gap-2">
        {items.map(item => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === activeId ? "true" : undefined}
              onClick={() => onOpen(item.id)}
              className="flex w-full min-w-0 flex-col gap-0.5 rounded-control border border-border bg-card px-3 py-2 text-left transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="block truncate text-sm font-label text-foreground">
                {item.title || t("Untitled chat")}
              </span>
              <span className="text-xs text-muted-foreground">
                {formatDateTime(item.last_message_at ?? item.created_at, undefined, i18n.language)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("Turns: {{count}}", { count: item.turns })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
