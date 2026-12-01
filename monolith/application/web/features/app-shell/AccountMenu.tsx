"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar, Dropdown, type MenuProps } from "@/shared/ui/antd";
import { Bell, Check, ChevronDown, Settings, ShieldCheck, UserRound } from "lucide-react";

import type { AppLanguage } from "@/i18n/languages";
import { NotificationDrawer } from "@/features/learner-home/notifications/NotificationBell";
import { useNotifications } from "@/features/learner-home/notifications/TopBarNotifications";
import { filledEdge } from "@/shared/ui";
import type { NavLink, NavWorkspace } from "./nav";
import { languageFromMenuKey, languageSubmenu } from "./LanguageMenu";

export interface AccountMenuProps {
  name: string;
  /** True while an Account route is open, so the trigger reads as the current destination. */
  active?: boolean;
  workspaces?: NavWorkspace[];
  /** Operator entry; present only when the compiled context grants it. */
  operate?: NavLink | null;
  admin?: boolean;
  /**
   * The desktop's built-in owner: this person never signed in, so the menu
   * carries no sign-in machinery — no Sign out, no Switch workspace, no
   * Sharing & course packages (cloud). A real account keeps today's menu.
   */
  localOwner?: boolean;
  onSignOut: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  /** Present only where the browser-only language switcher is offered (product shell). */
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() ?? "")
    .join("");
}

const WORKSPACE_PREFIX = "workspace:";

/**
 * The third top-level destination. Everything about the signed-in person lives
 * here: notifications, settings, workspaces, language, the operator entry and
 * sign-out.
 */
export function AccountMenu({
  name,
  active = false,
  workspaces = [],
  operate = null,
  admin = false,
  localOwner = false,
  onSignOut,
  onSwitchWorkspace,
  language,
  onLanguageChange,
}: AccountMenuProps) {
  const { t } = useTranslation();
  const notifications = useNotifications();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const unread = notifications.count;

  const workspaceItems: NonNullable<MenuProps["items"]> =
    workspaces.length > 1
      ? workspaces.map(workspace => ({
          key: `${WORKSPACE_PREFIX}${workspace.tenantId}`,
          label: (
            <span className="flex items-center justify-between gap-3" aria-current={workspace.active ? "true" : undefined}>
              <span className="truncate">{workspace.name}</span>
              {workspace.active ? <Check aria-hidden size={14} /> : null}
            </span>
          ),
        }))
      : [];

  const items: MenuProps["items"] = [
    {
      type: "group",
      key: "you",
      label: <span>{name}</span>,
      children: [
        {
          key: "notifications",
          icon: <Bell size={16} aria-hidden />,
          label: (
            <span className="flex items-center justify-between gap-3">
              {t("Notifications")}
              {unread > 0 ? (
                <span className="rounded-full bg-destructive px-1.5 text-xs font-strong text-destructive-foreground">{unread}</span>
              ) : null}
            </span>
          ),
        },
        { key: "settings", icon: <Settings size={16} aria-hidden />, label: <Link href="/settings">{t("Settings")}</Link> },
        { key: "account", icon: <UserRound size={16} aria-hidden />, label: <Link href="/account">{t("Account and data")}</Link> },
      ],
    },
    ...(localOwner
      ? []
      : [
          { type: "divider" as const },
          {
            type: "group" as const,
            key: "workspaces",
            label: <span>{t("Workspace")}</span>,
            children: [
              ...workspaceItems,
              { key: "manage-workspaces", label: <Link href="/workspaces">{t("Switch workspace")}</Link> },
              {
                key: "sharing",
                label: <Link href="/organizations">{t("Sharing & course packages")}</Link>,
              },
            ],
          },
        ]),
    ...(onLanguageChange ? [{ type: "divider" as const }, languageSubmenu(t("Language"), language)] : []),
    ...(operate || admin
      ? [
          { type: "divider" as const },
          ...(operate
            ? [{ key: "operate", icon: <ShieldCheck size={16} aria-hidden />, label: <Link href={operate.href}>{t("Operate")}</Link> }]
            : []),
          ...(admin ? [{ key: "admin", label: <Link href="/platform-admin">{t("Admin")}</Link> }] : []),
        ]
      : []),
    ...(localOwner ? [] : [{ type: "divider" as const }, { key: "sign-out", label: t("Sign out") }]),
  ];

  return (
    <>
      <Dropdown
        trigger={["click"]}
        placement="bottomRight"
        menu={{
          items,
          triggerSubMenuAction: "click",
          onClick: ({ key }) => {
            if (key === "sign-out") onSignOut();
            else if (key === "notifications") {
              setDrawerOpen(true);
              notifications.refresh();
            } else if (key.startsWith(WORKSPACE_PREFIX)) onSwitchWorkspace?.(key.slice(WORKSPACE_PREFIX.length));
            else {
              const code = languageFromMenuKey(key);
              if (code && onLanguageChange) onLanguageChange(code);
            }
          },
        }}
      >
        <button
          type="button"
          aria-label={unread > 0 ? t("Account, {{count}} unread notifications", { count: unread }) : t("Account")}
          aria-current={active ? "page" : undefined}
          className={`relative inline-flex h-control shrink-0 items-center gap-2 rounded-nav pl-1.5 pr-1.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 sm:pl-2 sm:pr-3 ${
            active
              ? `bg-primary font-strong text-primary-foreground shadow-filled ${filledEdge}`
              : "font-label text-muted-foreground hover:bg-muted hover:text-foreground"
          }`}
        >
          <span className="relative inline-flex">
            <Avatar size={26} className="bg-ink text-xs font-strong text-[color:var(--color-ink-foreground)]">
              {initials(name)}
            </Avatar>
            {unread > 0 ? (
              <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-destructive" />
            ) : null}
          </span>
          <span className="hidden sm:inline">{t("Account")}</span>
          <ChevronDown size={14} aria-hidden className="hidden sm:inline" />
        </button>
      </Dropdown>
      <NotificationDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        items={notifications.items}
        loading={notifications.loading}
        busy={notifications.busy}
        error={notifications.error}
        onMarkAllRead={notifications.markAll}
      />
    </>
  );
}
