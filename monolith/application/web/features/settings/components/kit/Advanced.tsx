"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SettingsAdvanced } from "@/features/settings/components/SettingsLayers";
import { browserStorage } from "@/shared/storage";

/**
 * The kit's collapsible layers. Essentials are always visible (the page
 * shell's children); `Advanced` is one click away; `Expert` sits behind
 * Advanced for the rare knob. `Advanced` delegates to the existing
 * `SettingsAdvanced` so its remembered-open behaviour and storage key are
 * unchanged; `Expert` follows the same pattern with its own key.
 */

export function Advanced({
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
   * Mount the children while collapsed and only hide them. Default is false:
   * the layer is a load boundary for pages whose Advanced content fires its
   * own requests. A page whose advanced content is read from data the page
   * already loaded (AI & Models' Usage today) passes true so nothing that was
   * on screen before the kit disappears from the accessibility tree.
   */
  keepMounted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SettingsAdvanced pageKey={pageKey} summary={summary} keepMounted={keepMounted}>
      {children}
    </SettingsAdvanced>
  );
}

/**
 * The third layer, behind Advanced. Children are not mounted while
 * collapsed, so an Expert section never fires its loads on first paint.
 */
export function Expert({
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
  const storageKey = `mytutoros:settings-expert-open:${pageKey}`;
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

  const panelId = `settings-expert-${pageKey}`;

  return (
    <div className="mt-6 border-t border-border/60 pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        className="flex w-full items-center justify-between gap-4 rounded-control px-1 py-3 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0">
          <span className="block text-size-base font-strong tracking-tight text-foreground">
            {t("Expert")}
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
