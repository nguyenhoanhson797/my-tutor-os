"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { BookOpen, Store } from "lucide-react";

import type { AppLanguage } from "@/i18n/languages";
import { BrandLogo, filledEdge } from "@/shared/ui";
import { Button } from "@/shared/ui/antd";
import { AccountMenu } from "./AccountMenu";
import { LanguageSwitcher } from "./LanguageMenu";
import type { NavTabKey, ShellNav } from "./nav";
import { TopNavActivityButton } from "./TopNavActivityButton";
import { TopNavSearch } from "./TopNavSearch";

export interface TopNavProps {
  nav: ShellNav;
  userName: string;
  admin?: boolean;
  /** The desktop's built-in owner: the Account menu carries no sign-in machinery. */
  localOwner?: boolean;
  onSignOut: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
}

const TAB_ICONS = { learn: BookOpen, marketplace: Store } as const;

const TAB_BASE =
  "inline-flex h-control shrink-0 items-center gap-2 rounded-nav px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 sm:px-4";
const TAB_ACTIVE = `${TAB_BASE} bg-primary font-strong text-primary-foreground shadow-filled ${filledEdge}`;
const TAB_IDLE = `${TAB_BASE} font-label text-muted-foreground hover:bg-muted hover:text-foreground`;

/**
 * The product top bar: brand, global search and the Account menu. Signed-in
 * destinations live in the icon rail, so the bar keeps only the anonymous
 * visitor's Marketplace pill and sign-in actions. It is the same in every
 * theme; the theme only changes its shape, borders and colours. Below 640px
 * the labels collapse to icons.
 */
export function TopNav({
  nav,
  userName,
  admin = false,
  localOwner = false,
  onSignOut,
  onSwitchWorkspace,
  language,
  onLanguageChange,
}: TopNavProps) {
  const { t } = useTranslation();
  const labels: Record<Exclude<NavTabKey, "account">, string> = {
    learn: t("Learn"),
    marketplace: t("Marketplace"),
  };
  const home = nav.tabs[0]?.href ?? "/discover";

  return (
    <header className="flex h-[var(--layout-topbar-height)] shrink-0 items-center gap-2 border-b border-border bg-card px-3 sm:gap-3 sm:px-page">
      <Link href={home} className="mr-1 flex shrink-0 items-center sm:mr-3" aria-label={t("MyTutorOS")}>
        <span className="hidden md:block">
          <BrandLogo variant="full" height={34} decorative />
        </span>
        <span className="md:hidden">
          <BrandLogo variant="symbol" height={30} decorative />
        </span>
      </Link>

      {nav.anonymous ? (
        <nav aria-label={t("Product navigation")} className="flex min-w-0 items-center gap-1">
          {nav.tabs.map(tab => {
            const Icon = TAB_ICONS[tab.key];
            const active = nav.activeTab === tab.key;
            return (
              <Link
                key={tab.key}
                href={tab.href}
                aria-label={labels[tab.key]}
                aria-current={active ? "page" : undefined}
                className={active ? TAB_ACTIVE : TAB_IDLE}
              >
                <Icon size={16} aria-hidden />
                <span className="hidden sm:inline">{labels[tab.key]}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
        {nav.anonymous ? null : <TopNavActivityButton />}
        <TopNavSearch />
        {nav.anonymous ? (
          <>
            {language && onLanguageChange ? (
              <span className="hidden sm:inline-flex">
                <LanguageSwitcher label={t("Language")} language={language} onLanguageChange={onLanguageChange} />
              </span>
            ) : null}
            <Button type="text" href="/signin">
              {t("Sign in")}
            </Button>
            <Button type="primary" href="/signup" className="hidden sm:inline-flex">
              {t("Create account")}
            </Button>
          </>
        ) : (
          <AccountMenu
            name={userName}
            active={nav.activeTab === "account"}
            workspaces={nav.workspaces}
            operate={nav.operate}
            admin={admin}
            localOwner={localOwner}
            onSignOut={onSignOut}
            onSwitchWorkspace={onSwitchWorkspace}
            language={language}
            onLanguageChange={onLanguageChange}
          />
        )}
      </div>
    </header>
  );
}
