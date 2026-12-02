"use client";

import { useTranslation } from "react-i18next";

import type { AppLanguage } from "@/i18n/languages";

import { IconRail } from "./IconRail";
import type { ShellNav } from "./nav";
import { hasSubNav, SubNav } from "./SubNav";
import { TopNav } from "./TopNav";

export interface AppShellProps {
  userName: string;
  /** Top-level destinations compiled from `ui/context` (or the anonymous public nav). */
  nav: ShellNav;
  /** Operator access entry in the account menu (compiled, never derived). */
  admin?: boolean;
  /** The desktop's built-in owner: the Account menu carries no sign-in machinery. */
  localOwner?: boolean;
  onSignOut: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
  /** Course-scoped studio panes own their body; the shell scrolls only. */
  fullBleed?: boolean;
  /**
   * The page owns its padding and may dock a rail to the window edge (the agent
   * home). The shell keeps the scroller but drops the centred content box, so a
   * right rail can reach the right edge instead of stopping inside a margin.
   */
  edgeToEdge?: boolean;
  /**
   * The page draws its own course header (the course studio), so the shell
   * leaves out Learn's section menu.
   */
  ownHeader?: boolean;
  /**
   * The page owns the whole window (the course studio): the global top bar is
   * not drawn, and its account and search actions live in the page's own menu.
   */
  chromeless?: boolean;
  children: React.ReactNode;
}

// Pages that fill the viewport (the agent home) subtract the chrome above `main`. Learn's
// section menu is a row under the top bar below 1024px and a left column from there, so it
// only counts towards the chrome height below `lg`.
const CHROME_WITH_SECTION_ROW =
  "[--layout-chrome-height:calc(var(--layout-topbar-height)+var(--layout-subnav-height-mobile))] md:[--layout-chrome-height:calc(var(--layout-topbar-height)+var(--layout-subnav-height))] lg:[--layout-chrome-height:var(--layout-topbar-height)]";
const CHROME_TOP_BAR_ONLY = "[--layout-chrome-height:var(--layout-topbar-height)]";
const CHROME_NONE = "[--layout-chrome-height:0px]";

/**
 * The one product shell: a top bar with search and Account, Learn's icon rail
 * (a section row below `lg`), and one scrolling main region. Pages own their
 * content grid, including an optional right rail, so the shell stays
 * layout-neutral.
 */
export function AppShell({
  userName,
  nav,
  admin = false,
  localOwner = false,
  onSignOut,
  onSwitchWorkspace,
  language,
  onLanguageChange,
  fullBleed = false,
  edgeToEdge = false,
  ownHeader = false,
  chromeless = false,
  children,
}: AppShellProps) {
  const { t } = useTranslation();
  const subNav = !ownHeader && hasSubNav(nav);
  // The icon rail is vertical, so it adds no chrome height; below lg the
  // section row still renders and counts towards the chrome.
  const iconRail = nav.learn.length > 0 && !ownHeader;

  return (
    <div
      className={`flex h-dvh flex-col overflow-hidden bg-canvas bg-page-pattern bg-pattern ${
        chromeless ? CHROME_NONE : subNav || iconRail ? CHROME_WITH_SECTION_ROW : CHROME_TOP_BAR_ONLY
      }`}
    >
      <a
        href="#platform-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30 focus:bg-card focus:p-2 focus:text-foreground"
      >
        {t("Skip to content")}
      </a>
      {chromeless ? null : (
        <TopNav
          nav={nav}
          userName={userName}
          admin={admin}
          localOwner={localOwner}
          onSignOut={onSignOut}
          onSwitchWorkspace={onSwitchWorkspace}
          language={language}
          onLanguageChange={onLanguageChange}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {iconRail ? (
          <>
            <IconRail nav={nav} />
            <div className="lg:hidden">{subNav ? <SubNav nav={nav} /> : null}</div>
          </>
        ) : subNav ? (
          <SubNav nav={nav} />
        ) : null}
        <main id="platform-main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {fullBleed ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden">{children}</div>
          ) : edgeToEdge ? (
            <div className="flex h-full min-h-0 flex-col">{children}</div>
          ) : (
            <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}
