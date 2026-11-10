"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";

import { activeLinkKey, type NavLink, type ShellNav } from "./nav";

const ITEM_BASE =
  "inline-flex h-control-sm shrink-0 items-center rounded-nav px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2";
const ITEM_ACTIVE = `${ITEM_BASE} bg-brand-soft font-strong text-brand-soft-foreground`;
const ITEM_IDLE = `${ITEM_BASE} font-label text-muted-foreground hover:bg-muted hover:text-foreground`;

/** Whether the shell shows the second row: only Learn has one, and only with places to go. */
export function hasSubNav(nav: ShellNav): boolean {
  return nav.activeTab === "learn" && nav.learn.length + nav.teaching.length > 1;
}

function LinkRow({ links, activeKey }: { links: NavLink[]; activeKey: string | null }) {
  const { t } = useTranslation();
  return (
    <>
      {links.map(link => (
        <Link
          key={link.key}
          href={link.href}
          aria-current={link.key === activeKey ? "page" : undefined}
          className={link.key === activeKey ? ITEM_ACTIVE : ITEM_IDLE}
        >
          {t(link.label)}
        </Link>
      ))}
    </>
  );
}

/**
 * Learn's second row: what you are learning, then the Teaching group (the
 * courses and paths you author, opened in edit mode). Scrolls sideways on a
 * narrow screen instead of wrapping.
 */
export function SubNav({ nav }: { nav: ShellNav }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const activeKey = activeLinkKey(pathname, [...nav.learn, ...nav.teaching]);
  return (
    <nav
      aria-label={t("Section navigation")}
      className="flex h-[var(--layout-subnav-height)] shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-card px-3 sm:px-page"
    >
      <LinkRow links={nav.learn} activeKey={activeKey} />
      {nav.teaching.length > 0 ? (
        <>
          <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-border" />
          <span className="shrink-0 px-1 text-xs font-strong uppercase tracking-wide text-muted-foreground">
            {t("Teaching")}
          </span>
          <LinkRow links={nav.teaching} activeKey={activeKey} />
        </>
      ) : null}
    </nav>
  );
}
