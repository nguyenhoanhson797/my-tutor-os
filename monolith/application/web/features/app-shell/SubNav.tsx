"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Store } from "lucide-react";
import { useTranslation } from "react-i18next";

import { activeLinkKey, activeTabFor, type ShellNav } from "./nav";
import { sectionIcon } from "./navIcons";

// One element serves every width. Mobile (under md): items share the row, the icon sits above
// the label. Tablet (md): a tab row, icon beside the label. Large (lg): a left column.
const ITEM_BASE =
  "flex min-w-16 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-nav px-1 text-xs transition-colors focus-visible:outline focus-visible:outline-2 " +
  "md:h-control-sm md:min-w-0 md:flex-none md:flex-row md:gap-2 md:px-3 md:text-sm " +
  "lg:h-control lg:w-full lg:justify-start lg:gap-3";
const ITEM_ACTIVE = `${ITEM_BASE} bg-brand-soft font-strong text-brand-soft-foreground`;
const ITEM_IDLE = `${ITEM_BASE} font-label text-muted-foreground hover:bg-muted hover:text-foreground`;

/**
 * Whether the shell shows the section menu: any signed-in actor with more than one
 * destination (Learn's sections plus Marketplace), on every tab. Below `lg` this
 * row is the only navigation, so it must not depend on which tab is active.
 */
export function hasSubNav(nav: ShellNav): boolean {
  if (nav.anonymous) return false;
  return nav.learn.length + (marketplaceTab(nav) ? 1 : 0) > 1;
}

function marketplaceTab(nav: ShellNav) {
  return nav.tabs.find(tab => tab.key === "marketplace");
}

/**
 * Learn's sections followed by Marketplace, one `<nav>` for every width: a left
 * column from 1024px, a tab row on tablet, and an icon-above-label row on mobile.
 * The row scrolls sideways instead of wrapping. Authoring has no entry here: it is
 * an edit mode inside My Courses and My Paths.
 */
export function SubNav({ nav }: { nav: ShellNav }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const activeKey = activeLinkKey(pathname, nav.learn);
  const marketplace = marketplaceTab(nav);
  const marketplaceActive = activeTabFor(pathname) === "marketplace";
  const navRef = useRef<HTMLElement>(null);
  const [hasMore, setHasMore] = useState(false);

  // A scrollable row gives no hint on touch screens, so fade the end while
  // items are still out of view. The left column never scrolls sideways.
  useEffect(() => {
    const el = navRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => setHasMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div className="relative shrink-0 lg:flex lg:w-sidebar-width lg:min-h-0">
      <nav
        ref={navRef}
        aria-label={t("Section navigation")}
        className="flex h-subnav-height-mobile w-full items-stretch gap-1 overflow-x-auto border-b border-border bg-card px-3 py-1 md:h-subnav-height md:items-center md:px-page md:py-0 lg:h-auto lg:flex-col lg:items-stretch lg:overflow-y-auto lg:overflow-x-hidden lg:border-b-0 lg:border-r lg:px-3 lg:py-4"
      >
        {nav.learn.map(link => {
          const Icon = sectionIcon(link.key);
          return (
            <Link
              key={link.key}
              href={link.href}
              aria-current={link.key === activeKey ? "page" : undefined}
              className={link.key === activeKey ? ITEM_ACTIVE : ITEM_IDLE}
            >
              <Icon size={18} className="shrink-0" aria-hidden />
              <span>{t(link.label)}</span>
            </Link>
          );
        })}
        {marketplace ? (
          <Link
            href={marketplace.href}
            aria-current={marketplaceActive ? "page" : undefined}
            className={marketplaceActive ? ITEM_ACTIVE : ITEM_IDLE}
          >
            <Store size={18} className="shrink-0" aria-hidden />
            <span>{t("Marketplace")}</span>
          </Link>
        ) : null}
      </nav>
      {hasMore ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-card to-transparent lg:hidden"
        />
      ) : null}
    </div>
  );
}
