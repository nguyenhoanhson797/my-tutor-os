"use client";

import type { AppLanguage } from "@/i18n/languages";
import { TopBarNotifications } from "@/features/learner-home/notifications/TopBarNotifications";
import { AvatarMenu } from "./AvatarMenu";

export interface AccountClusterProps {
  userName: string;
  admin?: boolean;
  onSignOut: () => void;
  language?: AppLanguage;
  onLanguageChange?: (language: AppLanguage) => void;
}

/** Notifications and the account menu, shared by the top bar and the studio header. */
export function AccountCluster({
  userName,
  admin = false,
  onSignOut,
  language,
  onLanguageChange,
}: AccountClusterProps) {
  return (
    <div className="flex items-center gap-2.5">
      <TopBarNotifications />
      <AvatarMenu
        name={userName}
        admin={admin}
        onSignOut={onSignOut}
        language={language}
        onLanguageChange={onLanguageChange}
      />
    </div>
  );
}
