"use client";

import { useTranslation } from "react-i18next";
import { Activity } from "lucide-react";

import { useOptionalAgentActivity } from "@/shared/agent-activity/AgentActivityProvider";

/**
 * The one shell entry point to the agent activity drawer: the signed-in top
 * bar, reachable from every shell view. Signed-out and public chrome mount
 * no provider, so the button renders nothing there instead of opening an
 * owner-only view without an owner. The drawer itself is lazy-loaded by the
 * provider, so this button costs no first-load bundle until it is pressed.
 */
export function TopNavActivityButton() {
  const { t } = useTranslation();
  const activity = useOptionalAgentActivity();
  if (!activity) return null;
  const open = activity.request !== null;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t("Activity")}
      onClick={() => activity.openActivity({ scope: "session", id: "" })}
      className="inline-flex h-control shrink-0 items-center gap-2 rounded-nav px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
    >
      <Activity size={16} aria-hidden />
      <span className="hidden sm:inline">{t("Activity")}</span>
    </button>
  );
}
