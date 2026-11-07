"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { AppLanguage } from "@/i18n/languages";
import { Drawer } from "@/shared/ui/antd";

import { AccountCluster } from "./AccountCluster";
import type { RailModel } from "./nav";
import { ShellChromeProvider, type ShellChrome } from "./ShellChrome";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export interface AppShellProps {
  userName: string;
  /** Rail rows compiled from `ui/context` (or the anonymous public rail). */
  rail: RailModel;
  /** Signed-out visitor: account chrome becomes sign-in actions. */
  anonymous?: boolean;
  /** Operator access entry in the account menu (compiled, never derived). */
  admin?: boolean;
  onSignOut: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
  /** Course-scoped studio panes own their body; the shell scrolls only. */
  fullBleed?: boolean;
  /**
   * The page draws its own header (the course studio) and reads the account
   * controls from `useShellChrome()`, so the shell skips its top bar.
   */
  ownHeader?: boolean;
  children: React.ReactNode;
}

/**
 * The one product shell (`.domain-ui-plan`): 240px rail with the compiled modes
 * and the active mode's sections, 64px top bar, one scrolling main region.
 * Pages own their content grid, including an optional right rail, so the shell
 * stays layout-neutral. Below lg the rail becomes a drawer.
 */
export function AppShell({
  userName,
  rail,
  anonymous = false,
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
  const [menuOpen, setMenuOpen] = useState(false);
  const chrome = useMemo<ShellChrome>(
    () => ({
      account: anonymous ? null : (
        <AccountCluster
          userName={userName}
          admin={admin}
          onSignOut={onSignOut}
          language={language}
          onLanguageChange={onLanguageChange}
        />
      ),
      openMenu: () => setMenuOpen(true),
    }),
    [anonymous, userName, admin, onSignOut, language, onLanguageChange],
  );

  return (
    <ShellChromeProvider value={chrome}>
      <div className="flex h-dvh overflow-hidden bg-[var(--color-canvas)] bg-page-pattern bg-pattern">
        <a
          href="#platform-main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-30 focus:bg-card focus:p-2 focus:text-foreground"
        >
          {t("Skip to content")}
        </a>
        <Sidebar rail={rail} onSwitchWorkspace={onSwitchWorkspace} />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {ownHeader ? null : (
            <TopBar
              userName={userName}
              anonymous={anonymous}
              admin={admin}
              onSignOut={onSignOut}
              language={language}
              onLanguageChange={onLanguageChange}
              onOpenMenu={() => setMenuOpen(true)}
            />
          )}
          <main id="platform-main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto">
            {fullBleed ? (
              <div className="flex h-full min-h-0 flex-col overflow-hidden">{children}</div>
            ) : (
              <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-6">{children}</div>
            )}
          </main>
        </div>

        <Drawer
          placement="left"
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          size={288}
          closable={false}
          styles={{ body: { padding: 0 } }}
        >
          <Sidebar
            rail={rail}
            onNavigate={() => setMenuOpen(false)}
            onSwitchWorkspace={onSwitchWorkspace}
            className="flex h-full w-full flex-col overflow-y-auto bg-brand-soft px-4 py-5"
          />
        </Drawer>
      </div>
    </ShellChromeProvider>
  );
}
