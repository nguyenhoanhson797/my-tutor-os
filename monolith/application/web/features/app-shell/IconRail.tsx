"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { PanelLeftClose, PanelLeftOpen, Plus, Store } from "lucide-react";

import {
  RAIL_EXPANDED_EVENT,
  readStoredRailExpanded,
  writeStoredRailExpanded,
} from "@/context/app-shell-storage";
import { Tooltip } from "@/shared/ui";
import { activeLinkKey, activeTabFor, type ShellNav } from "./nav";
import { sectionIcon } from "./navIcons";

const ITEM_BASE =
  "flex h-control items-center rounded-nav transition-colors focus-visible:outline focus-visible:outline-2";
const ITEM_ACTIVE = "bg-brand-soft text-brand-soft-foreground";
const ITEM_IDLE = "text-muted-foreground hover:bg-muted hover:text-foreground";

/** The rail width is a browser preference: re-read it on our own event and cross-tab. */
function subscribeRail(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(RAIL_EXPANDED_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(RAIL_EXPANDED_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

/**
 * The section rail: the same compiled Learn sections as the SubNav row, plus
 * Marketplace and (when the context grants authoring) a create entry. It is
 * icon-only by default and expands to icon + text; the choice is remembered, so
 * a learner who wants labels keeps them on the next visit. Large screens only —
 * below `lg` the shell keeps the SubNav row so every destination stays reachable
 * on touch.
 */
export function IconRail({ nav }: { nav: ShellNav }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const activeKey = activeLinkKey(pathname, nav.learn);
  const activeTab = activeTabFor(pathname);
  const marketplace = nav.tabs.find(tab => tab.key === "marketplace");
  // Icon-only on the server and first paint; the stored choice applies after hydration.
  const expanded = useSyncExternalStore(subscribeRail, readStoredRailExpanded, () => false);

  function toggle() {
    writeStoredRailExpanded(!expanded);
  }

  const itemClass = (active: boolean) =>
    `${ITEM_BASE} ${active ? ITEM_ACTIVE : ITEM_IDLE} ${
      expanded ? "w-full justify-start gap-2.5 px-2" : "w-control justify-center"
    }`;

  const itemLabel = (text: string) =>
    expanded ? <span className="min-w-0 truncate text-sm font-label">{text}</span> : null;

  return (
    <nav
      aria-label={t("Section navigation")}
      className={`hidden shrink-0 flex-col gap-1 border-r border-border bg-card px-2 py-4 lg:flex ${
        expanded ? "w-sidebar-width" : "items-center"
      }`}
    >
      <div id="app-shell-section-links" className="flex flex-col gap-1">
        {nav.learn.map(link => {
          const Icon = sectionIcon(link.key);
          const active = link.key === activeKey;
          return (
            <Tooltip
              key={link.key}
              label={t(link.label)}
              suppressed={expanded}
              className={expanded ? "w-full" : undefined}
            >
              <Link
                href={link.href}
                aria-label={t(link.label)}
                aria-current={active ? "page" : undefined}
                className={itemClass(active)}
              >
                <Icon size={18} aria-hidden />
                {itemLabel(t(link.label))}
              </Link>
            </Tooltip>
          );
        })}
        {marketplace ? (
          <Tooltip
            label={t("Marketplace")}
            suppressed={expanded}
            className={expanded ? "w-full" : undefined}
          >
            <Link
              href={marketplace.href}
              aria-label={t("Marketplace")}
              aria-current={activeTab === "marketplace" ? "page" : undefined}
              className={itemClass(activeTab === "marketplace")}
            >
              <Store size={18} aria-hidden />
              {itemLabel(t("Marketplace"))}
            </Link>
          </Tooltip>
        ) : null}
        {nav.canAuthor ? (
          <Tooltip
            label={t("Create course")}
            suppressed={expanded}
            className={expanded ? "w-full" : undefined}
          >
            <Link
              href="/learn/courses?new=1"
              aria-label={t("Create course")}
              className={itemClass(false)}
            >
              <Plus size={18} aria-hidden />
              {itemLabel(t("Create course"))}
            </Link>
          </Tooltip>
        ) : null}
      </div>

      {/* The toggle sits in the rail's spare bottom space, not in a row above the
          sections: the destinations keep the top of the rail. */}
      <Tooltip
        label={t(expanded ? "Collapse navigation" : "Expand navigation")}
        className={expanded ? "mt-auto w-full" : "mt-auto"}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          aria-controls="app-shell-section-links"
          aria-label={t(expanded ? "Collapse navigation" : "Expand navigation")}
          className={`flex h-control w-control items-center justify-center rounded-nav text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 ${
            expanded ? "ml-auto" : ""
          }`}
        >
          {expanded ? (
            <PanelLeftClose size={18} aria-hidden />
          ) : (
            <PanelLeftOpen size={18} aria-hidden />
          )}
        </button>
      </Tooltip>
    </nav>
  );
}
