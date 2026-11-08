"use client";

import { useTranslation } from "react-i18next";

import type { AppLanguage } from "@/i18n/languages";

import type { ShellNav } from "./nav";
import { hasSubNav, SubNav } from "./SubNav";
import { TopNav } from "./TopNav";

export interface AppShellProps {
  userName: string;
  /** Top-level destinations compiled from `ui/context` (or the anonymous public nav). */
  nav: ShellNav;
  /** Operator access entry in the account menu (compiled, never derived). */
  admin?: boolean;
  onSignOut: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
  /** Course-scoped studio panes own their body; the shell scrolls only. */
  fullBleed?: boolean;
  /**
   * The page draws its own course header (the course studio) directly under
   * the top bar, so the shell leaves out the section row.
   */
  ownHeader?: boolean;
  children: React.ReactNode;
}

/**
 * The one product shell: a top bar with Learn, Marketplace and Account, an
 * optional section row for Learn, and one scrolling main region. Pages own
 * their content grid, including an optional right rail, so the shell stays
 * layout-neutral.
 */
export function AppShell({
  userName,
  nav,
  admin = false,
  onSignOut,
  onSwitchWorkspace,
  language,
  onLanguageChange,
  fullBleed = false,
  ownHeader = false,
  children,
}: AppShellProps) {
  const { t } = useTranslation();
  const subNav = !ownHeader && hasSubNav(nav);

  return (
    <div
      className="flex h-dvh flex-col overflow-hidden bg-canvas bg-page-pattern bg-pattern"
      // Pages that fill the viewport (the agent home) subtract the chrome above `main`.
      style={{
        ["--layout-chrome-height" as string]: subNav
          ? "calc(var(--layout-topbar-height) + var(--layout-subnav-height))"
          : "var(--layout-topbar-height)",
      }}
    >
      <a
        href="#platform-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30 focus:bg-card focus:p-2 focus:text-foreground"
      >
        {t("Skip to content")}
      </a>
      <TopNav
        nav={nav}
        userName={userName}
        admin={admin}
        onSignOut={onSignOut}
        onSwitchWorkspace={onSwitchWorkspace}
        language={language}
        onLanguageChange={onLanguageChange}
      />
      {subNav ? <SubNav nav={nav} /> : null}
      <main id="platform-main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto">
        {fullBleed ? (
          <div className="flex h-full min-h-0 flex-col overflow-hidden">{children}</div>
        ) : (
          <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">{children}</div>
        )}
      </main>
    </div>
  );
}
