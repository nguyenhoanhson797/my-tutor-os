"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Plus, Store } from "lucide-react";

import { Tooltip } from "@/shared/ui";
import { activeLinkKey, activeTabFor, type ShellNav } from "./nav";
import { sectionIcon } from "./navIcons";

const ITEM_BASE =
  "flex h-control w-control items-center justify-center rounded-nav transition-colors focus-visible:outline focus-visible:outline-2";
const ITEM_ACTIVE = `${ITEM_BASE} bg-brand-soft text-brand-soft-foreground`;
const ITEM_IDLE = `${ITEM_BASE} text-muted-foreground hover:bg-muted hover:text-foreground`;

/**
 * The section rail: the same compiled Learn sections as the SubNav row, plus
 * Marketplace and (when the context grants authoring) a create entry, as
 * labelled icon controls. Large screens only — below `lg` the shell keeps the
 * SubNav row so every destination stays reachable on touch.
 */
export function IconRail({ nav }: { nav: ShellNav }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const activeKey = activeLinkKey(pathname, nav.learn);
  const activeTab = activeTabFor(pathname);
  const marketplace = nav.tabs.find(tab => tab.key === "marketplace");

  return (
    <nav
      aria-label={t("Section navigation")}
      className="hidden shrink-0 flex-col items-center gap-1 border-r border-border bg-card px-2 py-4 lg:flex"
    >
      {nav.learn.map(link => {
        const Icon = sectionIcon(link.key);
        const active = link.key === activeKey;
        return (
          <Tooltip key={link.key} label={t(link.label)}>
            <Link
              href={link.href}
              aria-label={t(link.label)}
              aria-current={active ? "page" : undefined}
              className={active ? ITEM_ACTIVE : ITEM_IDLE}
            >
              <Icon size={18} aria-hidden />
            </Link>
          </Tooltip>
        );
      })}
      {marketplace ? (
        <Tooltip label={t("Marketplace")}>
          <Link
            href={marketplace.href}
            aria-label={t("Marketplace")}
            aria-current={activeTab === "marketplace" ? "page" : undefined}
            className={activeTab === "marketplace" ? ITEM_ACTIVE : ITEM_IDLE}
          >
            <Store size={18} aria-hidden />
          </Link>
        </Tooltip>
      ) : null}
      {nav.canAuthor ? (
        <Tooltip label={t("Create course")}>
          <Link
            href="/learn/courses?new=1"
            aria-label={t("Create course")}
            className={ITEM_IDLE}
          >
            <Plus size={18} aria-hidden />
          </Link>
        </Tooltip>
      ) : null}
    </nav>
  );
}
