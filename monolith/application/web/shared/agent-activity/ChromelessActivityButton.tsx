"use client";

/**
 * The chromeless entry to the agent activity drawer (item 79 follow-up,
 * item 273): a bare icon button with no card or bar chrome of its own, for
 * surfaces whose own bar replaces the product top bar — the course studio
 * (`StudioShell`) and the lesson player (`LessonChrome`) — where the
 * top-bar `TopNavActivityButton` is never drawn.
 *
 * The caller names the request: a surface with a task context passes the
 * build pill's routing (`scope: "task"`, mode/preset `build`); a surface
 * without one passes the top bar's session-scoped open
 * (`scope: "session"`, id `""`). This component only renders the button
 * and calls `openActivity` — drawer, rows and filters stay in the provider.
 *
 * It renders nothing outside the provider (signed-out and public chrome
 * mount no drawer), exactly like the top-bar button, and the drawer chunk
 * stays lazy behind the provider's opener.
 */

import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Tooltip } from "@/shared/ui";

import {
  useOptionalAgentActivity,
  type OpenActivityRequest,
} from "./AgentActivityProvider";

export interface ChromelessActivityButtonProps {
  /** What the button opens; the caller owns the scope/mode/preset choice. */
  request: OpenActivityRequest;
  className?: string;
}

export function ChromelessActivityButton({ request, className }: ChromelessActivityButtonProps) {
  const { t } = useTranslation();
  const activity = useOptionalAgentActivity();
  if (!activity) return null;
  const open =
    activity.request?.scope === request.scope && activity.request?.id === request.id;
  const label = t("Open agent activity");
  return (
    <Tooltip label={label}>
      <Button
        type="text"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        icon={<Activity size={16} aria-hidden="true" />}
        className={className ?? "min-h-10 min-w-10"}
        onClick={() => activity.openActivity(request)}
      />
    </Tooltip>
  );
}
