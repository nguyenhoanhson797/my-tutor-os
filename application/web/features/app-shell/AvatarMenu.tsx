"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar, Dropdown, type MenuProps } from "@/shared/ui/antd";
import { ChevronDown } from "lucide-react";

import type { AppLanguage } from "@/i18n/languages";
import { languageFromMenuKey, languageMenuGroup } from "./LanguageMenu";

export interface AvatarMenuProps {
  name: string;
  admin?: boolean;
  onSignOut: () => void;
  /** Present only where the browser-only language switcher is offered (product shell). */
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function AvatarMenu({
  name,
  admin = false,
  onSignOut,
  language,
  onLanguageChange,
}: AvatarMenuProps) {
  const { t } = useTranslation();
  const languageItems: MenuProps["items"] = onLanguageChange
    ? [{ type: "divider" }, languageMenuGroup(t("Language"), language)]
    : [];
  const items: MenuProps["items"] = [
    { key: "workspace", label: <Link href="/workspaces">{t("Switch workspace")}</Link> },
    { key: "account", label: <Link href="/account">{t("Account")}</Link> },
    ...(admin ? [{ key: "admin", label: <Link href="/platform-admin">{t("Admin")}</Link> }] : []),
    ...languageItems,
    { type: "divider" },
    { key: "sign-out", label: t("Sign out") },
  ];

  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items,
        onClick: ({ key }) => {
          if (key === "sign-out") onSignOut();
          const code = languageFromMenuKey(key);
          if (code && onLanguageChange) onLanguageChange(code);
        },
      }}
    >
      <button
        type="button"
        aria-label={name}
        className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 focus-visible:outline focus-visible:outline-2 hover:bg-muted min-[900px]:pr-3"
      >
        <Avatar size={32} className="bg-ink font-semibold text-[color:var(--color-ink-foreground)]">{initials(name)}</Avatar>
        <span className="hidden text-sm font-semibold text-foreground min-[900px]:inline">{name}</span>
        <ChevronDown size={16} aria-hidden className="hidden text-muted-foreground min-[900px]:inline" />
      </button>
    </Dropdown>
  );
}
