import { CalendarDays, Compass, PlayCircle, Route, TrendingUp, type LucideIcon } from "lucide-react";

/** One `/action` inside the composer. Commands are places, so they navigate. */
export interface SlashCommand {
  /** The word after the slash: `plan` runs from `/plan`. */
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
}

/**
 * The places the learner used to reach from a row of chips above the composer,
 * now offered inside the conversation as slash commands. The row is gone: the
 * composer hint is the only thing on screen until the learner types `/`.
 */
export function slashCommands(
  continueHref: string | undefined,
  t: (key: string) => string,
): SlashCommand[] {
  return [
    ...(continueHref
      ? [{ id: "continue", label: t("Continue"), href: continueHref, icon: PlayCircle }]
      : []),
    { id: "plan", label: t("Today's plan"), href: "/learn/planner", icon: CalendarDays },
    { id: "paths", label: t("Learning paths"), href: "/learn/paths", icon: Route },
    { id: "progress", label: t("Progress"), href: "/learn/progress", icon: TrendingUp },
    { id: "discover", label: t("Discover"), href: "/discover", icon: Compass },
  ];
}
