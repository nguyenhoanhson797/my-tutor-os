"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Menu, Search } from "lucide-react";

import type { AppLanguage } from "@/i18n/languages";
import { SearchField } from "@/shared/ui";
import { Button } from "@/shared/ui/antd";
import { AccountCluster } from "./AccountCluster";
import { LanguageSwitcher } from "./LanguageMenu";

export interface TopBarProps {
  userName: string;
  /** Signed-out visitor: language switcher plus sign-in actions. */
  anonymous?: boolean;
  admin?: boolean;
  onSignOut: () => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
  onOpenMenu: () => void;
}

/** Learner top bar: search, notifications, account. */
export function TopBar({
  userName,
  anonymous = false,
  admin = false,
  onSignOut,
  language,
  onLanguageChange,
  onOpenMenu,
}: TopBarProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [query, setQuery] = useState("");

  function search(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    router.push(`/search?q=${encodeURIComponent(trimmed)}`);
  }

  return (
    <header className="flex h-[var(--layout-topbar-height)] shrink-0 items-center gap-3 border-b border-border bg-card px-4 lg:px-6">
      <button
        type="button"
        onClick={onOpenMenu}
        aria-label={t("Open navigation")}
        className="-ml-1 inline-flex h-9 w-9 items-center justify-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
      >
        <Menu size={20} aria-hidden />
      </button>

      <div className="hidden min-w-0 flex-1 sm:block">
        <SearchField
          label={t("Search courses, lessons, or topics")}
          value={query}
          onChange={setQuery}
          onSearch={search}
          placeholder={t("Search courses, lessons, or topics...")}
          className="max-w-[520px]"
        />
      </div>
      <button
        type="button"
        onClick={() => router.push("/search")}
        aria-label={t("Search")}
        className="inline-flex h-9 w-9 items-center justify-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden"
      >
        <Search size={18} aria-hidden />
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        {anonymous ? (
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
          <AccountCluster
            userName={userName}
            admin={admin}
            onSignOut={onSignOut}
            language={language}
            onLanguageChange={onLanguageChange}
          />
        )}
      </div>
    </header>
  );
}
