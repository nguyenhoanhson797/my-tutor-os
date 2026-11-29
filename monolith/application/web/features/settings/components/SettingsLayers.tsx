"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { browserStorage } from "@/shared/storage";

/**
 * The progressive-disclosure layer behind every settings page.
 *
 * The plan puts three layers on each page: Essentials always visible, Advanced
 * one click away, Expert behind Advanced. This is the one-click layer. Its open
 * state is remembered per page rather than per component instance, so returning
 * to a page you left expanded does not make you open it again, and opening it on
 * General does not expand it on another page.
 *
 * Children are not mounted while collapsed. That matters here: the General page
 * puts the legacy-service sections (conversation starters, network) inside this
 * layer, and mounting them eagerly would fire their `/api/settings` loads on a
 * product install that has no legacy service.
 */
export function SettingsAdvanced({
  pageKey,
  summary,
  children,
}: {
  /** Distinct per page, so each page remembers its own disclosure state. */
  pageKey: string;
  /** One line saying what is behind the toggle. Plain words, no count of fields. */
  summary?: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const storageKey = `mytutoros:settings-advanced-open:${pageKey}`;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is the external system this state mirrors
      if (browserStorage.readRaw("local", storageKey) === "1") setOpen(true);
    } catch {
      /* Storage can be disabled; the layer simply starts collapsed. */
    }
  }, [storageKey]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      browserStorage.writeRaw("local", storageKey, next ? "1" : "0");
    } catch {
      /* The in-memory state still applies for this visit. */
    }
  };

  const panelId = `settings-advanced-${pageKey}`;

  return (
    <div className="mt-10 border-t border-border/60 pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        className="flex w-full items-center justify-between gap-4 rounded-control px-1 py-3 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0">
          <span className="block text-size-base font-strong tracking-tight text-foreground">
            {t("Advanced")}
          </span>
          {summary && (
            <span className="mt-0.5 block text-size-compact text-muted-foreground">
              {summary}
            </span>
          )}
        </span>
        <ChevronDown
          size={17}
          strokeWidth={1.8}
          className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div id={panelId} className="pt-2">
          {children}
        </div>
      )}
    </div>
  );
}
