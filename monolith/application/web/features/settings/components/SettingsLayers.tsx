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
  keepMounted = false,
  children,
}: {
  /** Distinct per page, so each page remembers its own disclosure state. */
  pageKey: string;
  /** One line saying what is behind the toggle. Plain words, no count of fields. */
  summary?: string;
  /**
   * Keep the children mounted while collapsed and hide them instead of
   * unmounting. Off by default so this stays a load boundary; a page turns it
   * on when its advanced content is data the page already loaded and must not
   * vanish from the accessibility tree (§ AI & Models' Usage today).
   */
  keepMounted?: boolean;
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
      {open ? (
        <div id={panelId} className="pt-2">
          {children}
        </div>
      ) : keepMounted ? (
        // Collapsed: the content stays in the DOM but takes no space and is not
        // painted or exposed to assistive technology (`visibility: hidden`), so
        // a page whose advanced section was on screen before the kit (AI &
        // Models' usage) still mounts it and the toggle's aria-expanded alone
        // says whether it is open. Not the `hidden` attribute on purpose:
        // that is display:none, which drops the subtree from role queries.
        <div
          id={panelId}
          data-settings-layer-collapsed="advanced"
          className="invisible h-0 overflow-hidden"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
