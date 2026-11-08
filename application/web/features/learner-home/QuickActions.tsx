"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

/** A pill that grows with a long label: min height, not a fixed height, so wrapped text stays inside it. */
export const homeChipClass =
  "inline-flex min-h-control-sm max-w-full items-center rounded-full border border-border bg-card px-3 py-1.5 text-left text-sm font-label text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

/** Quick-action chips stay on one row; at narrow widths the row scrolls sideways, and every chip stays reachable by Tab. */
const rowChipClass = `${homeChipClass} shrink-0 whitespace-nowrap`;

/** Places the learner can reach from the home without asking the agent. New chat lives in the header row. */
export function QuickActions({ continueHref }: {
  /** The lesson to resume; the link is shown only when there is one. */
  continueHref?: string;
}) {
  const { t } = useTranslation();
  const links = [
    ...(continueHref ? [{ href: continueHref, label: t("Continue") }] : []),
    { href: "/learn/planner", label: t("Today's plan") },
    { href: "/learn/paths", label: t("Learning paths") },
    { href: "/learn/progress", label: t("Progress") },
    { href: "/discover", label: t("Discover") },
  ];

  return (
    // px-0.5 / py-0.5 keep the 2px focus ring inside the scroll area, so it is not clipped.
    // shrink-0: in the thread's column layout the row keeps its height; the thread gives way.
    <nav
      aria-label={t("Quick actions")}
      className="flex shrink-0 flex-nowrap gap-2 overflow-x-auto px-0.5 py-0.5"
    >
      {links.map(link => (
        <Link key={link.href} href={link.href} className={rowChipClass}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
